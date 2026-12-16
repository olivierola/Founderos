// Le harnais en service dans ce processus : l'hôte, le magasin, le pont, le
// cycle de vie des runs. C'est le seul moteur d'agents ; null tant qu'il n'est
// pas démarré (HARNESS_AGENTS=0) : les runs répondent alors 503.

import type { SupabaseClient } from "@supabase/supabase-js";
import { logLlmUsage } from "../edge/_shared/llm-tracking.ts";
import { assertCredits, assertQuota } from "../edge/_shared/metering.ts";
import { chooseTurnModel, loadAgentProfile, modelForRoute } from "./agent-profile.ts";
import { newAgentState, plainState, sessionEngine, type AgentSupport, type KitLoader } from "./agent-session.ts";
import { documentCollections, rpcSearchIndex, supabaseRpc } from "./toolkit/grep.ts";
import { toolCallScope, type Kit } from "./toolkit/mcp.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { guardToolCall, guardToolResult, loadAgentGuardrails } from "./guard.ts";
import { evalStubFor } from "../edge/_shared/eval-stubs.ts";
import { afterTool, beforeTool, researchFor } from "./research.ts";
import { createLifecycle } from "./lifecycle.ts";
import { createController } from "./controller.ts";
import type { Harness } from "./host.ts";
import { supabaseStore, type HarnessStore, type UsageRow } from "./store.ts";
import { quiet, quietAs } from "./quiet.ts";
import { createPrefixTracker } from "./cache.ts";
import { callLedger, uncertainResult } from "./ledger.ts";
import { outputStore } from "./outputs.ts";
import { DIRECT_SENDERS, emailApprovalRequest, isExternalSource, taint, taintOf, wrapUntrusted } from "./provenance.ts";
import { judgePlan } from "./guard.ts";
import { checkToolPins } from "./pins.ts";

export interface HarnessRuntime {
  harness: Harness;
  store: HarnessStore;
  bridge: Bridge;
  serviceKey: string;
  /** L'utilisateur d'un jeton, ou null. */
  verifyUser: (token: string) => Promise<string | null>;
  /** Crédits et quota avant d'engager la dépense (lève une erreur de quota). */
  checkCredits: (workspaceId: string) => Promise<void>;
  /** Les agents FounderOS (prompt, modèles, outillage) : absent, un agent simple. */
  agents?: AgentSupport;
  /** Le lancement d'un run (runs.ts, startAgentRun) ; remplaçable dans les tests de la route. */
  startRun?: (input: import("./runs.ts").AgentRunInput) => Promise<import("./chat.ts").ChatTurn>;
}

/**
 * Les agents FounderOS : leur profil (prompt, connexion, paliers), leur
 * outillage par lots, et ce qu'il faut à un tour pour choisir son modèle.
 */
export function agentSupport(admin: SupabaseClient, opts: {
  /** L'outillage FounderOS par lots (toolkit/) ; faux : le noyau seul. */
  kit?: boolean | KitLoader;
  log?: (msg: string) => void;
} = {}): { support: AgentSupport } {
  const kit: KitLoader | undefined = typeof opts.kit === "function" ? opts.kit : opts.kit ? loadKit : undefined;
  return {
    support: {
      state: newAgentState(),
      load: (agentId) => loadAgentProfile(admin, agentId),
      choose: (profile, text, o) => chooseTurnModel(admin, profile, text, o),
      kit,
      log: opts.log,
    },
  };
}

/**
 * L'outillage d'un agent : ses handlers, ses schémas (cachés compris) et ses
 * skills. Les schémas viennent d'un jeu monté sans run ; chaque APPEL, lui,
 * s'exécute dans le jeu de SON run (run, conversation, personne qui pilote le
 * tour), retrouvé par la session d'où part l'appel : les approbations, les
 * messages en ligne et la timeline des outils visent le bon run.
 */
export async function loadKit(agentId: string): Promise<Kit> {
  const { prepareAgentToolset } = await import("../agents/toolset.ts");
  const { awaitInlineApproval, hasExternalEffect } = await import("../edge/_shared/internal-agent-tools.ts");
  const t = await prepareAgentToolset(agentId, { runId: null });
  type Toolset = Awaited<ReturnType<typeof prepareAgentToolset>>;
  const services = () => harnessRuntime()?.agents?.state.services;
  // Les sorties trop longues pour le transcrit : gardées en entier hors du fil,
  // relues avec read_tool_output (l'ancienne table a disparu avec 0314).
  const keepOutputs = (set: Toolset, runId: string | null) => {
    set.ctx.persistToolOutput = async (tool, _args, full) => {
      const store = services()?.outputs;
      return store ? store.save({ tool, text: full, runId }) : null;
    };
    return set;
  };
  keepOutputs(t, null);
  // Les outils MCP épinglés : une description ou un schéma qui change entre deux
  // chargements est signalé (incident de gouvernance), l'outil reste servi.
  const dataDir = harnessRuntime()?.harness.dataDir;
  if (dataDir) {
    void checkToolPins(dataDir, agentId, t.allDefs as never, async (changed) => {
      const { recordRunIncident } = await import("../edge/_shared/governance-incidents.ts");
      await recordRunIncident(t.ctx.admin as never, t.agent, `mcp-pin:${agentId}:${changed.map((c) => c.name).sort().join(",").slice(0, 120)}`, {
        title: `Outils MCP modifiés : ${changed.map((c) => c.name).slice(0, 5).join(", ")}`,
        description: `La description ou le schéma de ${changed.length} outil(s) a changé depuis le dernier chargement de l'agent ${t.agent.name} : ${changed.map((c) => `${c.name} (${c.what})`).join(" ; ")}. Vérifie que le serveur n'a pas été modifié à ton insu (empoisonnement d'outil).`,
        category: "other", severity: "medium",
      });
    }).catch(quiet("harness/runtime"));
  }
  const perRun = new Map<string, Promise<Toolset>>();
  // Les garde-fous de l'agent (espace, équipe, pools), relus au plus toutes les minutes.
  let guards: { at: number; rows: Promise<Awaited<ReturnType<typeof loadAgentGuardrails>>> } | null = null;
  const guardrails = () => {
    if (!guards || Date.now() - guards.at > 60_000) guards = { at: Date.now(), rows: loadAgentGuardrails(t.ctx.admin as never, t.agent) };
    return guards.rows;
  };
  const toolsetFor = (run: { runId: string; conversationId: string | null; actingUserId?: string | null }): Promise<Toolset> => {
    let p = perRun.get(run.runId);
    if (!p) {
      p = prepareAgentToolset(agentId, { runId: run.runId, conversationId: run.conversationId, actingUserId: run.actingUserId ?? null })
        .then((set) => keepOutputs(set, run.runId));
      p.catch(() => perRun.delete(run.runId));
      perRun.set(run.runId, p);
      // Les runs finis ne reviennent pas : on garde les plus récents.
      while (perRun.size > 32) perRun.delete(perRun.keys().next().value as string);
    }
    return p;
  };
  return {
    agentName: t.agent.name,
    isOrchestrator: !!t.agent.is_orchestrator,
    skills: t.skills,
    // L'index de recherche (0308), à la portée de l'agent : son espace, son projet, ses lignes privées.
    search: rpcSearchIndex(supabaseRpc(t.ctx.admin as never), {
      workspaceId: t.agent.workspace_id, projectId: t.agent.project_id ?? null, agentId: t.agent.id,
      // Les collections que search_knowledge lui ouvre (ses pools en mode pools) : rien de plus.
      collections: documentCollections(t.rows),
    }),
    legacy: {
      defs: t.allDefs.map((d) => ({ name: d.name, description: d.description, parameters: d.parameters })),
      run: async (name, args, signal) => {
        const scope = toolCallScope.getStore();
        const run = scope ? harnessRuntime()?.bridge.binding(scope.sessionID) ?? null : null;
        const set = run && run.agentId === agentId ? await toolsetFor(run) : t;
        // La mémoire des recherches du run : doublon refusé, sujet récent servi depuis la mémoire.
        const research = run ? researchFor(run, t.ctx.admin as never) : null;
        const short = research ? await beforeTool(research, name, args).catch(quietAs("harness/runtime", null)) : null;
        if (short != null) return short;
        // Les garde-fous avant l'appel (il ne part pas) et sur son résultat.
        const rows = await guardrails().catch(quietAs("harness/runtime", []));
        const runId = run?.runId ?? null;
        const refused = rows.length ? await guardToolCall(t.ctx.admin as never, t.agent, runId, rows, name, args) : null;
        if (refused) return refused;

        // Après une lecture non fiable (web, MCP, application) : plus aucune
        // écriture dehors sans validation humaine liée à ses arguments exacts.
        // HARNESS_TAINT_GATE=0 coupe cette règle (le balisage reste).
        const sources = process.env.HARNESS_TAINT_GATE === "0" ? [] : taintOf(runId);
        if (sources.length) {
          set.ctx.autopilot = false;
          if (set.ctx.autonomy !== "observer") set.ctx.autonomy = "propose";
          if (DIRECT_SENDERS.has(name)) {
            const { request, summary } = emailApprovalRequest(args, { workspaceId: set.ctx.workspaceId, projectId: set.ctx.projectId }, sources);
            return awaitInlineApproval(set.ctx, request, summary);
          }
        }

        // Une action qui agit dehors ne part jamais deux fois, même après un redémarrage.
        const ledger = services()?.ledger;
        const effectful = !!(run && scope?.callId && ledger && hasExternalEffect(name) && judgePlan(name, "").call);
        if (effectful) {
          const verdict = await ledger!.begin(scope!.sessionID, scope!.callId!, name).catch(quietAs("harness/runtime", { state: "new" as const }));
          if (verdict.state === "done") return verdict.result;
          if (verdict.state === "uncertain") {
            await harnessRuntime()?.store.insertEvent(run!.runId, agentId, "status", {
              message: `Action ${name} lancée avant un redémarrage, issue inconnue : elle n'est pas rejouée, l'agent doit vérifier.`,
            }).catch(quiet("harness/runtime"));
            return uncertainResult(verdict.tool);
          }
        }
        // Une éval remplace certains outils par des réponses écrites d'avance (npm run eval) :
        // à la place de l'exécution seulement, les portes du harnais s'appliquent.
        const stubbed = evalStubFor(agentId, name, args);
        const out = stubbed != null ? String(stubbed) : String(await set.executor(name, args, { signal }));
        if (effectful) await ledger!.end(scope!.sessionID, scope!.callId!, out).catch(quiet("harness/runtime"));
        const checked = rows.length ? await guardToolResult(t.ctx.admin as never, t.agent, runId, rows, name, out) : out;
        const researched = research ? await afterTool(research, name, args, checked).catch(() => checked) : checked;
        // Ce qui vient de l'extérieur arrive balisé, et le run est marqué.
        if (runId && isExternalSource(name) && !checked.startsWith("ERROR")) {
          taint(runId, name);
          return wrapUntrusted(name, researched);
        }
        return researched;
      },
    },
  };
}

let current: HarnessRuntime | null = null;

export const harnessRuntime = (): HarnessRuntime | null => current;

/** La consommation du harnais, au même compteur que l'ancien moteur. */
export function usageToLlm(row: UsageRow): Promise<void> {
  return logLlmUsage({
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    provider: row.provider || "claude-sdk",
    model: row.model || "unknown",
    task: row.source === "step" ? "content_generation" : "summary",
    feature: "internal-agent-chat",
    usage: { prompt_tokens: row.promptTokens, completion_tokens: row.completionTokens, cached_tokens: row.cachedTokens },
    metadata: {
      run_id: row.runId, agent_id: row.agentId, harness: "claude-sdk", source: row.source,
      cached_tokens: row.cachedTokens, ...(row.cacheWriteTokens ? { cache_write_tokens: row.cacheWriteTokens } : {}), ...(row.costUsd > 0 ? { billed_usd: Number(row.costUsd.toFixed(6)) } : {}),
    },
  });
}

/** Branche le magasin et le pont sur un hôte démarré. */
export function startRuntime(harness: Harness, admin: SupabaseClient, serviceKey: string, agents?: AgentSupport): HarnessRuntime {
  // La consommation nomme la connexion qui a servi le tour : le connecteur de
  // l'agent ou son serveur, sinon le fournisseur de la plateforme (servedBy).
  const servedFor = (row: UsageRow): string => {
    const conn = agents?.state.controls.get(row.agentId)?.profile().connection;
    if (!conn || conn.source === "platform" || !conn.baseURL) return row.provider;
    const host = (() => { try { return new URL(conn.baseURL).host; } catch { return conn.baseURL; } })();
    return `${conn.source}:${host}`;
  };
  const store = supabaseStore(admin, (row) => usageToLlm({ ...row, provider: servedFor(row) }));
  const state = agents?.state ?? plainState;
  let bridge: Bridge;
  const { engine, deliver } = sessionEngine(harness, agents, () => bridge);
  // Le contrôleur de boucle après chaque étape (controller.ts).
  const controller = createController({
    steer: (sessionId, text) => deliver(sessionId, text),
    interrupt: (sessionId) => bridge.interrupt(sessionId, "arrêté par le contrôleur de boucle"),
    // Le palier lourd de l'agent pour la suite de la session.
    escalate: async (run) => {
      const profile = agents?.state.controls.get(run.agentId)?.profile();
      if (!profile) return null;
      const heavy = modelForRoute(profile, "heavy");
      if (agents!.state.turnModels.get(run.sessionId) === heavy) return null;
      agents!.state.turnModels.set(run.sessionId, heavy);
      return heavy;
    },
  });
  // La fin des runs (contrat, livrables, salle, mission, workflow…) : lifecycle.ts.
  const lifecycle = createLifecycle({
    prompt: (sessionId, text) => deliver(sessionId, text),
    abortReason: controller.abortReason,
    forget: controller.forget,
  });
  // Les services des sessions (agent-session.ts) : sorties conservées,
  // registre des appels, mesure du cache.
  const tracker = createPrefixTracker();
  bridge = startBridge(engine, store, {
    settle: lifecycle.settle, question: lifecycle.question, overBudget: lifecycle.overBudget,
    afterStep: controller.afterStep,
    cacheStats: (sessionId) => tracker.stats(sessionId),
  });
  {
    const band = new Map<string, number>();
    Object.assign(state.services, {
      outputs: outputStore(harness.dataDir),
      ledger: callLedger(harness.dataDir),
      tracker,
      runOf: (sessionId: string) => bridge.binding(sessionId),
      onCacheBreak: (sessionId: string, info: { reuse: number; brokenAt: string }) => {
        const run = bridge.binding(sessionId);
        if (!run) return;
        void store.insertEvent(run.runId, run.agentId, "log", {
          message: `Cache de préfixe cassé (${info.brokenAt}) : ${Math.round(info.reuse * 100)} % de la requête précédente réutilisable.`,
          cache: { reuse: Number(info.reuse.toFixed(3)), broken_at: info.brokenAt },
        }).catch(quiet("harness/runtime"));
      },
      onContext: (sessionId: string, usage: import("./context-manager.ts").ContextUsage, purge: { purgedNow: number; gain: number }) => {
        const run = bridge.binding(sessionId);
        if (!run) return;
        if (purge.purgedNow) {
          void store.insertEvent(run.runId, run.agentId, "status", {
            message: `Contexte allégé : ${purge.purgedNow} ancien(s) résultat(s) d'outil retiré(s) (≈ ${Math.round(purge.gain / 1000)} k tokens), relisibles avec read_tool_output.`,
          }).catch(quiet("harness/runtime"));
        }
        // Le poids du contexte, tracé à chaque quart de la fenêtre franchi.
        const quarter = Math.min(4, Math.floor((usage.total / 128_000) * 4));
        if (quarter > (band.get(run.runId) ?? 0)) {
          band.set(run.runId, quarter);
          while (band.size > 512) band.delete(band.keys().next().value as string);
          void store.insertEvent(run.runId, run.agentId, "log", {
            message: `Contexte : ≈ ${Math.round(usage.total / 1000)} k tokens (système ${Math.round(usage.system / 1000)} k, outils ${Math.round(usage.tools / 1000)} k, historique ${Math.round(usage.history / 1000)} k, résultats ${Math.round(usage.toolResults / 1000)} k).`,
            context: usage,
          }).catch(quiet("harness/runtime"));
        }
      },
    });
  }
  current = {
    harness, store, bridge, serviceKey, agents,
    verifyUser: async (token) => {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },
    // Le même seuil que l'ancien moteur : 60 crédits ≈ deux tours d'agent.
    checkCredits: async (workspaceId) => {
      await assertCredits(workspaceId, { minimum: 60 });
      await assertQuota(workspaceId, "concurrent_runs", 1, { fresh: true });
    },
  };
  return current;
}

export async function stopRuntime(): Promise<void> {
  const rt = current;
  current = null;
  await rt?.bridge.stop().catch(quiet("harness/runtime"));
}
