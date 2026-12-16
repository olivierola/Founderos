// Le pont : les messages du Claude Agent SDK et la consommation relevée par la
// passerelle deviennent les lignes que le front lit déjà (docs/harness-claude-sdk).
//
//   appel d'outil (tool_use)        → internal_agent_run_events (tool_call), au format de RunTimeline
//   résultat d'outil (tool_result)  → tool_result, et la piste du contrat
//   liste de tâches (todowrite)     → internal_agent_runs.todos + événement « todos »
//   question à la personne          → run « awaiting_input » (le cycle de vie l'affiche) ;
//                                     le tour s'arrête, la réponse reprend la session
//   texte en cours d'écriture       → internal_agent_runs.live_output (au plus toutes les 700 ms)
//   chaque requête au modèle        → internal_agent_runs + llm_usage ; plafond de dépense ;
//                                     contrôleur de boucle après chaque étape
//   fin d'un tour (result)          → le cycle de vie (lifecycle.ts) : contrat, livrables,
//                                     réponse, salle, mission, workflow ; ou, sans lui,
//                                     le run terminé et la réponse dans la conversation
//   nouvelle tentative, compaction  → événements « status »
//
// Un run est attaché à SA session (bind). Les écritures d'une même session
// passent dans l'ordre (une file par session). Les runs encore en cours au
// démarrage sont réattachés et leur session reprise (engine.resume). Les
// appels d'un spécialiste (sous-agent) vont dans le run de la session qui l'a
// lancé, marqués `subagent`.

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { SessionFeed } from "./agent-session.ts";
import { bareToolName } from "./context-manager.ts";
import type { GatewayUsage } from "./llm-gateway.ts";
import type { BoundRun, HarnessStore } from "./store.ts";
import type { KitQuestion } from "./toolkit/mcp.ts";
import { quiet, quietAs } from "./quiet.ts";
import { legacyNameFor } from "./toolkit/catalogue.ts";

/** Un appel d'outil du run, pour le contrat (preuves) et la timeline. */
export interface TrailEntry {
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  result: string;
}

/** Ce qu'une exécution a donné, remis au cycle de vie. */
export interface RunOutcome {
  status: "succeeded" | "failed" | "cancelled";
  /** La réponse finale de l'agent (succès), ou le message d'erreur. */
  text: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  toolCalls: number;
  model: { id: string; provider: string };
  trail: TrailEntry[];
}

/** Une question que l'agent pose (outil question) : un formulaire d'un champ. */
export interface RunQuestion {
  /** L'identifiant de l'appel de l'outil question. */
  formId: string;
  sessionId: string;
  title: string;
  fields: Array<{ key: string; title?: string; description?: string; options?: string[]; multiple?: boolean }>;
}

/** Ce que le pont demande au moteur. */
export interface BridgeEngine {
  /** Arrête le tour en cours de la session (elle reste ouverte). */
  interrupt(sessionId: string): Promise<void>;
  /** Ferme la session (fin du run, question en attente). */
  close(sessionId: string, force?: boolean): void;
  /** Les tours encore attendus dans la session (messages poussés pendant un tour). */
  pendingTurns(sessionId: string): number;
  /** Reprend la session d'un run laissé en cours par un arrêt ; faux : impossible. */
  resume?(run: BoundRun): Promise<boolean>;
}

interface SessionState {
  run: BoundRun;
  queue: Promise<void>;
  toolNames: Map<string, string>;
  toolArgs: Map<string, Record<string, unknown>>;
  /** Les textes du dernier message de l'agent principal (la réponse). */
  lastText: { id: string; parts: string[] } | null;
  live: string;
  liveTimer: ReturnType<typeof setTimeout> | null;
  liveAt: number;
  model: { id: string; provider: string };
  cost: number;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  tokensCacheWrite: number;
  toolCalls: number;
  trail: TrailEntry[];
  steps: number;
  ended: boolean;
  /** Une question attend la personne : la fin du tour ne clôt pas le run. */
  awaiting: boolean;
  /** L'appel de l'outil question : son résultat arrête le tour. */
  questionCall: string | null;
  /** Un arrêt demandé (annulation, plafond, contrôleur) : la fin du tour est une annulation. */
  stopReason: string | null;
  /** La fin d'un tour suivie d'un autre attendu : réglée si rien ne vient. */
  grace: { timer: ReturnType<typeof setTimeout>; result: SDKMessage } | null;
}

export interface Bridge {
  /** Attache un run à sa session : ses événements vont désormais à ce run. */
  bind(run: BoundRun): void;
  /** Résolu quand le run de cette session est terminé (tests, arrêt). */
  settled(sessionId: string): Promise<void>;
  /** Le run d'une session ; null hors run. */
  binding(sessionId: string): BoundRun | null;
  /** Ce que les sessions remettent au pont (agent-session.ts). */
  feed: SessionFeed;
  /** Arrête le tour en cours d'un run ; sa fin sera une annulation (motif donné). */
  interrupt(sessionId: string, reason: string): Promise<void>;
  stop(): Promise<void>;
}

export interface BridgeOptions {
  liveIntervalMs?: number;
  /** Intervalle de vérification des runs annulés depuis le front. */
  cancelPollMs?: number;
  /** Le délai d'attente d'un tour suivant annoncé (message poussé pendant le tour). */
  graceMs?: number;
  log?: (message: string) => void;
  /**
   * La fin d'une exécution, confiée au cycle de vie des runs. « continue » : il
   * a relancé la session (contrat non tenu, livrable manquant) et le run reste
   * attaché ; « done » : le run est clos. Absent : le pont clôt lui-même le run
   * et écrit la réponse dans la conversation.
   */
  settle?: (run: BoundRun, outcome: RunOutcome) => Promise<"done" | "continue">;
  /** L'agent pose une question. */
  question?: (run: BoundRun, q: RunQuestion) => Promise<void>;
  /** Après chaque étape du run : le contrôleur de boucle (controller.ts). */
  afterStep?: (run: BoundRun, info: { trail: TrailEntry[]; steps: number; costUsd: number }) => Promise<void>;
  /** Après chaque étape : un motif pour arrêter le run (plafond de dépense atteint). */
  overBudget?: (run: BoundRun, totals: { costUsd: number; tokensIn: number; tokensOut: number }) => Promise<string | null>;
  /** La mesure du préfixe réutilisé d'une session (cache.ts), pour le bilan de fin de run. */
  cacheStats?: (sessionId: string) => { compared: number; reuseSum: number; breaks: number } | null;
}

/**
 * L'outil réel derrière un outil regroupé : `apps` (action=call, app=send_email)
 * → send_email et ses paramètres ; `web` (action=search) → web_search. La
 * timeline le montre aux humains, et les évals le reconnaissent.
 */
function realCall(tool: string, args: Record<string, unknown>): { as?: string; as_args?: unknown } {
  if (tool === "apps" && args.action !== "call") return {};
  const as = legacyNameFor(tool, args);
  if (!as || as === tool) return {};
  const inner = tool === "apps" && args.params && typeof args.params === "object" ? args.params : undefined;
  return { as, ...(inner ? { as_args: compactArgs(inner) } : {}) };
}

/** Les arguments longs raccourcis pour la timeline (comme l'ancien moteur). */
function compactArgs(a: unknown): unknown {
  if (!a || typeof a !== "object") return a;
  return Object.fromEntries(Object.entries(a as Record<string, unknown>).map(([k, v]) => [
    k, typeof v === "string" && v.length > 700 ? `${v.slice(0, 700)}… (+${v.length - 700} chars)` : v,
  ]));
}

/** Le texte d'un résultat d'outil (chaîne ou blocs texte). */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c && typeof c === "object" && (c as { type?: string }).type === "text" ? String((c as { text?: string }).text ?? "") : "")).filter(Boolean).join("\n");
}

/** La liste de tâches (todowrite) au format de internal_agent_runs.todos. */
export function todosFromTodowrite(input: unknown): Array<{ id: string; title: string; status: string }> | null {
  const list = (input as { todos?: unknown } | null)?.todos;
  if (!Array.isArray(list)) return null;
  const status = (s: unknown) => {
    switch (String(s ?? "")) {
      case "in_progress": return "active";
      case "completed": return "done";
      case "cancelled": return "blocked";
      default: return "pending";
    }
  };
  return list.map((t, i) => {
    const o = (t ?? {}) as Record<string, unknown>;
    return { id: String(o.id ?? `step-${i + 1}`), title: String(o.content ?? o.title ?? "").slice(0, 140), status: status(o.status) };
  });
}

type Blocks = Array<Record<string, any>>;
const blocksOf = (content: unknown): Blocks =>
  Array.isArray(content) ? content as Blocks : typeof content === "string" ? [{ type: "text", text: content }] : [];

export function startBridge(engine: BridgeEngine, store: HarnessStore, options: BridgeOptions = {}): Bridge {
  const liveInterval = options.liveIntervalMs ?? 700;
  const graceMs = options.graceMs ?? 3000;
  const log = options.log ?? ((m: string) => console.warn(`[harness] ${m}`));
  const sessions = new Map<string, SessionState>();
  const waiters = new Map<string, Array<() => void>>();
  let stopped = false;

  const finish = (sessionId: string) => {
    sessions.delete(sessionId);
    for (const w of waiters.get(sessionId) ?? []) w();
    waiters.delete(sessionId);
  };

  const enqueue = (s: SessionState, work: () => Promise<void>) => {
    s.queue = s.queue.then(work).catch((e) => log(`pont : ${e instanceof Error ? e.message : String(e)}`));
  };

  const flushLive = (s: SessionState) => {
    s.liveTimer = null;
    s.liveAt = Date.now();
    const text = s.live;
    enqueue(s, () => store.updateRun(s.run.runId, { live_output: text.slice(-8000) || null, live_output_at: new Date().toISOString() }));
  };

  const clearTimers = (s: SessionState) => {
    if (s.liveTimer) { clearTimeout(s.liveTimer); s.liveTimer = null; }
    if (s.grace) { clearTimeout(s.grace.timer); s.grace = null; }
  };

  const bind = (run: BoundRun) => {
    const prev = sessions.get(run.sessionId);
    // Le même run qui reprend (réponse à sa question) : ses totaux restent.
    if (prev && prev.run.runId === run.runId) {
      Object.assign(prev, { run, ended: false, awaiting: false, questionCall: null, stopReason: null });
      return;
    }
    if (prev) clearTimers(prev);
    sessions.set(run.sessionId, {
      run, queue: Promise.resolve(), toolNames: new Map(), toolArgs: new Map(), lastText: null,
      live: "", liveTimer: null, liveAt: 0, model: { id: "", provider: "" },
      cost: 0, tokensIn: 0, tokensOut: 0, tokensCached: 0, tokensCacheWrite: 0, toolCalls: 0, trail: [], steps: 0,
      ended: false, awaiting: false, questionCall: null, stopReason: null, grace: null,
    });
  };

  const outcomeOf = (s: SessionState, status: RunOutcome["status"], text: string): RunOutcome => ({
    status, text, tokensIn: s.tokensIn, tokensOut: s.tokensOut, costUsd: Number(s.cost.toFixed(6)),
    toolCalls: s.toolCalls, model: s.model, trail: s.trail,
  });

  /** Fin d'exécution : le cycle de vie décide ; sans lui, le comportement de base. */
  const settleRun = (s: SessionState, outcome: RunOutcome) => {
    const sessionId = s.run.sessionId;
    s.ended = true;
    clearTimers(s);
    s.live = "";
    enqueue(s, async () => {
      // Le texte en direct d'une étape déjà écrit (les deltas arrivent après la
      // consommation de la requête) : effacé, la réponse finale prend le relais.
      await store.updateRun(s.run.runId, { live_output: null }).catch(quiet("harness/bridge"));
      // Le bilan du cache : la part de l'entrée lue en cache (ce que facture le
      // fournisseur) et la part du préfixe repris d'un appel à l'autre.
      if (s.tokensIn > 0) {
        const prefix = options.cacheStats?.(sessionId) ?? null;
        const ratio = s.tokensCached / s.tokensIn;
        await store.insertEvent(s.run.runId, s.run.agentId, "log", {
          message: `Cache : ${Math.round(ratio * 100)} % des tokens d'entrée lus en cache${prefix?.compared ? `, ${Math.round((prefix.reuseSum / prefix.compared) * 100)} % du préfixe repris d'un appel à l'autre${prefix.breaks ? `, ${prefix.breaks} casse(s)` : ""}` : ""}.`,
          cache: {
            input_tokens: s.tokensIn, cached_tokens: s.tokensCached, cache_write_tokens: s.tokensCacheWrite, ratio: Number(ratio.toFixed(3)),
            ...(prefix?.compared ? { prefix_reuse: Number((prefix.reuseSum / prefix.compared).toFixed(3)), breaks: prefix.breaks } : {}),
          },
        }).catch(quiet("harness/bridge"));
      }
      if (options.settle) {
        let next: "done" | "continue" = "done";
        try {
          next = await options.settle(s.run, outcome);
        } catch (e) {
          log(`cycle de vie du run ${s.run.runId} : ${e instanceof Error ? e.message : String(e)}`);
          await store.updateRun(s.run.runId, {
            status: "failed", finished_at: new Date().toISOString(), live_output: null,
            error_message: `fin de run impossible : ${e instanceof Error ? e.message : String(e)}`.slice(0, 500),
          }).catch(quiet("harness/bridge"));
        }
        if (next === "continue") {
          // Relancé dans la même session : un nouveau tour du même run.
          s.ended = false;
          s.stopReason = null;
          s.lastText = null;
          return;
        }
        finish(sessionId);
        engine.close(sessionId);
        return;
      }
      // Sans cycle de vie (tests du pont) : le run clos, la réponse écrite.
      if (outcome.status === "succeeded") {
        if (s.run.conversationId) {
          await store.insertAssistantMessage({
            conversationId: s.run.conversationId, agentId: s.run.agentId, runId: s.run.runId, content: outcome.text,
            tokensIn: outcome.tokensIn, tokensOut: outcome.tokensOut, costUsd: outcome.costUsd,
          });
          await store.touchConversation(s.run.conversationId);
        }
        await store.updateRun(s.run.runId, {
          status: "succeeded", finished_at: new Date().toISOString(), final_output: outcome.text.slice(0, 2000),
          live_output: null, action_count: s.toolCalls, steps: s.toolCalls,
        });
      } else if (outcome.status === "failed") {
        await store.insertEvent(s.run.runId, s.run.agentId, "error", { error: outcome.text });
        if (s.run.conversationId) {
          await store.insertAssistantMessage({
            conversationId: s.run.conversationId, agentId: s.run.agentId, runId: s.run.runId, content: `⚠️ Le run a échoué : ${outcome.text}`,
            tokensIn: outcome.tokensIn, tokensOut: outcome.tokensOut, costUsd: outcome.costUsd,
          });
          await store.touchConversation(s.run.conversationId);
        }
        await store.updateRun(s.run.runId, { status: "failed", finished_at: new Date().toISOString(), error_message: outcome.text, live_output: null });
      } else {
        await store.updateRun(s.run.runId, { status: "cancelled", finished_at: new Date().toISOString(), live_output: null });
      }
      finish(sessionId);
      engine.close(sessionId);
    });
  };

  /** La fin d'un tour (message result) en issue du run. */
  const settleFromResult = (s: SessionState, m: Record<string, any>) => {
    if (s.stopReason) return settleRun(s, outcomeOf(s, "cancelled", s.stopReason));
    const finalText = () => (s.lastText?.parts ?? []).join("\n\n").trim();
    if (m.subtype === "success" && !m.is_error) {
      const text = finalText() || String(m.result ?? "").trim() || "Terminé, voir le détail des étapes ci-dessus.";
      return settleRun(s, outcomeOf(s, "succeeded", text));
    }
    const why = m.subtype === "error_max_turns"
      ? `nombre maximal d'étapes atteint (${m.num_turns ?? "?"})`
      : String(m.result ?? "").trim() || (Array.isArray(m.errors) ? m.errors.join(" ; ") : "") || "échec de l'exécution";
    settleRun(s, outcomeOf(s, "failed", why.slice(0, 500)));
  };

  const onResult = (sessionId: string, s: SessionState, m: Record<string, any>) => {
    // La question attend la personne : la session se ferme, le run reste en attente.
    if (s.awaiting) {
      clearTimers(s);
      engine.close(sessionId);
      return;
    }
    // Un message est arrivé pendant le tour : le tour suivant le traite, le run continue.
    const more = !s.stopReason && ((Number(m.queued_turn_count) || 0) > 0 || engine.pendingTurns(sessionId) > 0);
    if (more) {
      if (s.grace) clearTimeout(s.grace.timer);
      s.grace = { timer: setTimeout(() => { s.grace = null; if (!s.ended) settleFromResult(s, m); }, graceMs), result: m as SDKMessage };
      return;
    }
    settleFromResult(s, m);
  };

  const onAssistant = (s: SessionState, m: Record<string, any>) => {
    const { runId, agentId } = s.run;
    const sub = !!m.parent_tool_use_id;
    const id = String(m.message?.id ?? m.uuid ?? "");
    for (const b of blocksOf(m.message?.content)) {
      if (b?.type === "text" && !sub) {
        const t = String(b.text ?? "");
        if (!t.trim()) continue;
        if (s.lastText?.id !== id) s.lastText = { id, parts: [] };
        s.lastText.parts.push(t);
      } else if (b?.type === "tool_use") {
        s.toolCalls++;
        const tool = bareToolName(String(b.name ?? "outil"));
        const args = (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown>;
        s.toolNames.set(String(b.id), tool);
        s.toolArgs.set(String(b.id), args);
        while (s.toolNames.size > 512) { const k = s.toolNames.keys().next().value as string; s.toolNames.delete(k); s.toolArgs.delete(k); }
        enqueue(s, () => store.insertEvent(runId, agentId, "tool_call", { tool, args: compactArgs(args), ...realCall(tool, args), ...(sub ? { subagent: true } : {}) }));
        if (tool === "todowrite" && !sub) {
          const todos = todosFromTodowrite(args);
          if (todos) {
            enqueue(s, async () => {
              await store.updateRun(runId, { todos });
              await store.insertEvent(runId, agentId, "todos", { todos });
            });
          }
        }
      }
    }
  };

  const onToolResults = (sessionId: string, s: SessionState, m: Record<string, any>) => {
    const { runId, agentId } = s.run;
    const sub = !!m.parent_tool_use_id;
    for (const b of blocksOf(m.message?.content)) {
      if (b?.type !== "tool_result") continue;
      const callId = String(b.tool_use_id ?? "");
      const tool = s.toolNames.get(callId) ?? "outil";
      const text = contentText(b.content);
      const preview = b.is_error ? (text.startsWith("ERROR") ? text : `ERROR: ${text || "échec"}`) : text;
      // Un outil de l'ancien jeu rend « ERROR: … » au lieu de lever : pour la
      // timeline comme pour le contrat, c'est un échec.
      const ok = !b.is_error && !preview.startsWith("ERROR");
      const args = s.toolArgs.get(callId) ?? {};
      s.trail.push({ name: tool, args, ok, result: preview.slice(0, 2000) });
      if (s.trail.length > 400) s.trail.splice(0, s.trail.length - 400);
      const real = realCall(tool, args);
      enqueue(s, () => store.insertEvent(runId, agentId, "tool_result", { tool, ...(real.as ? { as: real.as } : {}), preview: preview.slice(0, 1000), ok, ...(sub ? { subagent: true } : {}) }));
      // La question est posée : le tour s'arrête là, la réponse le reprendra.
      if (s.questionCall && callId === s.questionCall && s.awaiting) void engine.interrupt(sessionId).catch(quiet("harness/bridge"));
    }
  };

  const message = (sessionId: string, raw: SDKMessage) => {
    const s = sessions.get(sessionId);
    if (!s || s.ended) return;
    const m = raw as unknown as Record<string, any>;
    // Un tour suivant commence : la fin du précédent n'était pas celle du run.
    if (s.grace && m.type !== "result") { clearTimeout(s.grace.timer); s.grace = null; }
    const { runId, agentId } = s.run;
    switch (m.type) {
      case "stream_event": {
        if (m.parent_tool_use_id) return;
        const ev = m.event ?? {};
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
          s.live += String(ev.delta.text ?? "");
          if (!s.liveTimer) s.liveTimer = setTimeout(() => flushLive(s), Math.max(0, liveInterval - (Date.now() - s.liveAt)));
        }
        return;
      }
      case "assistant":
        onAssistant(s, m);
        return;
      case "user":
        onToolResults(sessionId, s, m);
        return;
      case "system":
        if (m.subtype === "compact_boundary") {
          enqueue(s, () => store.insertEvent(runId, agentId, "status", { message: "Contexte compacté : résumé de l'historique ancien." }));
        } else if (m.subtype === "api_retry") {
          enqueue(s, () => store.insertEvent(runId, agentId, "status", {
            message: `Nouvelle tentative (${m.attempt}/${m.max_retries})${m.error_status ? ` après une erreur ${m.error_status}` : ""}.`,
          }));
        }
        return;
      case "result":
        onResult(sessionId, s, m);
        return;
      default:
        return;
    }
  };

  /** Une requête au modèle : la consommation, l'étape, le plafond. */
  const usage = (sessionId: string, u: GatewayUsage) => {
    const s = sessions.get(sessionId);
    if (!s) return;
    const model = { id: u.model, provider: u.provider };
    if (u.main) s.model = model;
    else if (!s.model.id && !u.light) s.model = model;
    const output = u.output;
    s.cost += u.costUsd; s.tokensIn += u.input; s.tokensOut += output; s.tokensCached += u.cached; s.tokensCacheWrite += u.cacheWrite;
    const source = u.light ? "generate" : "step";
    if (u.main) {
      // Une étape de l'agent : le texte en direct repart de zéro.
      if (s.liveTimer) { clearTimeout(s.liveTimer); s.liveTimer = null; }
      s.live = "";
      s.steps++;
    }
    enqueue(s, async () => {
      await store.logUsage({
        workspaceId: s.run.workspaceId, projectId: s.run.projectId, runId: s.run.runId, agentId: s.run.agentId,
        model: model.id, provider: model.provider, promptTokens: u.input, completionTokens: output,
        cachedTokens: u.cached, cacheWriteTokens: u.cacheWrite, costUsd: u.costUsd, source,
      });
      await store.updateRun(s.run.runId, {
        cost_usd: Number(s.cost.toFixed(6)), tokens_in: s.tokensIn, tokens_out: s.tokensOut, action_count: s.toolCalls,
        ...(u.main ? { live_output: null } : {}),
      });
      // Le plafond de dépense du run et les crédits de l'espace : au-delà, on
      // arrête. Un spécialiste dépense sur le budget du run qui l'a lancé.
      if (options.overBudget && !u.light && !s.ended && !s.stopReason) {
        const reason = await options.overBudget(s.run, { costUsd: s.cost, tokensIn: s.tokensIn, tokensOut: s.tokensOut }).catch(quietAs("harness/bridge", null));
        if (reason) {
          await store.insertEvent(s.run.runId, s.run.agentId, "error", { error: reason });
          s.stopReason = reason;
          await engine.interrupt(sessionId).catch(quiet("harness/bridge"));
        }
      }
    });
    if (u.main && options.afterStep) {
      const info = { trail: s.trail, steps: s.steps, costUsd: s.cost };
      enqueue(s, () => (s.ended || s.stopReason ? Promise.resolve() : options.afterStep!(s.run, info)));
    }
  };

  const question = (sessionId: string, q: KitQuestion) => {
    const s = sessions.get(sessionId);
    if (!s || s.ended || !options.question) return;
    s.awaiting = true;
    s.questionCall = q.callId || null;
    const rq: RunQuestion = {
      formId: q.callId || `q-${Date.now().toString(36)}`, sessionId, title: q.question,
      fields: [{ key: "answer", ...(q.options.length ? { options: q.options } : {}), ...(q.multiple ? { multiple: true } : {}) }],
    };
    enqueue(s, () => options.question!(s.run, rq));
  };

  const error = (sessionId: string, status: number, msg: string) => {
    const s = sessions.get(sessionId);
    if (!s || s.ended) return;
    enqueue(s, () => store.insertEvent(s.run.runId, s.run.agentId, "status", {
      message: `Erreur du fournisseur${status ? ` (${status})` : ""} : ${msg.slice(0, 200)}`,
    }));
  };

  /** Fin du sous-processus. Sans fin de tour avant elle, le run s'arrête là. */
  const exit = (sessionId: string, err?: unknown) => {
    const s = sessions.get(sessionId);
    if (!s || stopped || s.ended || s.awaiting) return;
    if (s.grace) { const pending = s.grace.result; clearTimers(s); settleFromResult(s, pending as unknown as Record<string, any>); return; }
    if (s.stopReason) { settleRun(s, outcomeOf(s, "cancelled", s.stopReason)); return; }
    const why = err ? (err instanceof Error ? err.message : String(err)) : "la session s'est arrêtée sans réponse";
    settleRun(s, outcomeOf(s, "failed", `Moteur d'agents : ${why}`.slice(0, 500)));
  };

  const interrupt = async (sessionId: string, reason: string) => {
    const s = sessions.get(sessionId);
    if (!s) { await engine.interrupt(sessionId).catch(quiet("harness/bridge")); return; }
    if (s.ended) return;
    // Une question en attente : plus de session ouverte, le run s'arrête ici.
    if (s.awaiting) { s.awaiting = false; settleRun(s, outcomeOf(s, "cancelled", reason)); return; }
    s.stopReason ??= reason;
    await engine.interrupt(sessionId).catch(quiet("harness/bridge"));
    // Une session qui ne répond plus (en attente d'une place, bloquée) : fermée, le run annulé.
    const t = setTimeout(() => {
      if (s.ended || sessions.get(sessionId) !== s) return;
      engine.close(sessionId, true);
      settleRun(s, outcomeOf(s, "cancelled", s.stopReason ?? reason));
    }, 15_000);
    t.unref?.();
  };

  // Les runs annulés depuis le front (statut « cancelled » en base) : on
  // arrête leur tour ; le SDK arrête les outils proprement.
  const cancelTimer = setInterval(() => {
    const ids = [...sessions.values()].filter((s) => !s.ended).map((s) => s.run.runId);
    if (!ids.length) return;
    store.cancelledAmong(ids).then(async (cancelled) => {
      for (const s of [...sessions.values()].filter((x) => cancelled.includes(x.run.runId))) {
        await interrupt(s.run.sessionId, "annulé");
      }
    }).catch(quiet("harness/bridge"));
  }, options.cancelPollMs ?? 2000);
  // Une minuterie de surveillance ne doit pas, seule, garder le processus en vie.
  cancelTimer.unref?.();

  // Les runs en cours avant un redémarrage : réattachés, leur session reprise.
  void store.runningRuns().then(async (runs) => {
    for (const r of runs) {
      if (sessions.has(r.sessionId)) continue;
      bind(r);
      const ok = engine.resume ? await engine.resume(r).catch((e) => { log(`reprise du run ${r.runId} : ${e instanceof Error ? e.message : String(e)}`); return false; }) : false;
      const s = sessions.get(r.sessionId);
      if (!ok && s && !s.ended) settleRun(s, outcomeOf(s, "failed", "Le service a redémarré et la session de ce run n'a pas pu être reprise."));
    }
  }).catch(quiet("harness/bridge"));

  return {
    bind,
    binding: (sessionId) => sessions.get(sessionId)?.run ?? null,
    feed: { message, usage, question, error, exit },
    interrupt,
    settled: (sessionId) => {
      if (!sessions.has(sessionId)) return Promise.resolve();
      return new Promise((resolve) => waiters.set(sessionId, [...(waiters.get(sessionId) ?? []), resolve]));
    },
    stop: async () => {
      stopped = true;
      clearInterval(cancelTimer);
      for (const s of sessions.values()) clearTimers(s);
      await Promise.all([...sessions.values()].map((s) => s.queue));
    },
  };
}
