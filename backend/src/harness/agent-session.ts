// Un agent FounderOS sur le Claude Agent SDK (docs/harness-claude-sdk) : ce
// que faisait son plugin OpenCode, construit pour chaque session.
//
//   - le profil (prompt système, connexion, paliers) relu au début de chaque
//     tour (refresh) : un prompt ou des modèles changés dans l'application
//     s'appliquent sans redémarrer ;
//   - l'outillage par lots (toolkit/mcp.ts) : un serveur MCP par session, les
//     spécialistes en sous-agents ;
//   - la liaison de la session à la passerelle (llm-gateway.ts) : le modèle du
//     tour et ses replis, le palier léger des appels de fond, les outils
//     visibles et leurs vrais schémas, la purge, le contexte épinglé, la clé de
//     cache, l'effort de raisonnement, la mesure du préfixe ;
//   - les messages du SDK et la consommation de chaque requête, remis au pont.

import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { BUILTIN_CAPABILITIES, modelForRoute, platformConnection, type AgentProfile } from "./agent-profile.ts";
import { agentCacheKey, type PrefixTracker } from "./cache.ts";
import { newPurgeState, type ContextUsage, type PurgeState } from "./context-manager.ts";
import { AgentSession, MODEL_WINDOW, isSdkSessionId, sessionExists } from "./engine.ts";
import type { Bridge, BridgeEngine } from "./bridge.ts";
import type { BoundRun } from "./store.ts";
import type { GatewayBinding, GatewayUsage } from "./llm-gateway.ts";
import type { Harness } from "./host.ts";
import type { CallLedger } from "./ledger.ts";
import type { OutputStore } from "./outputs.ts";
import {
  KIT_SERVER, NATIVE_FILES, agentToolDescription, kitSession, mcpName, prepareKit, sessionPinned, sessionToolServer,
  specialistAgents, toolSchemas, visibleTools,
  type CallInfo, type Kit, type KitQuestion, type KitSessions, type PreparedKit,
} from "./toolkit/mcp.ts";

/**
 * Les services du harnais que les sessions utilisent (posés par runtime.ts une
 * fois l'hôte démarré ; absents en test, les sessions s'en passent).
 */
export interface HarnessServices {
  /** Les sorties complètes (résultats coupés ou purgés), relues par read_tool_output. */
  outputs?: OutputStore;
  /** Le registre des appels qui agissent dehors (idempotence après redémarrage). */
  ledger?: CallLedger;
  /** La mesure du préfixe réutilisé, par session. */
  tracker?: PrefixTracker;
  /** Le run d'une session. */
  runOf?: (sessionId: string) => { runId: string; agentId: string } | null;
  /** Une casse de cache : le préfixe précédent n'est pas repris. */
  onCacheBreak?: (sessionId: string, info: { reuse: number; brokenAt: string }) => void;
  /** Le poids du contexte d'une requête, et la purge qui vient d'avoir lieu. */
  onContext?: (sessionId: string, usage: ContextUsage, purge: { purgedNow: number; gain: number }) => void;
}

/** Le profil d'un agent tel que le dernier tour l'a lu. */
export interface AgentControl {
  profile(): AgentProfile;
  /** Relit le profil (prompt, modèles). */
  refresh(): Promise<AgentProfile>;
}

/** L'état partagé entre les tours (chat.ts), les sessions et le runtime. */
export interface AgentState {
  /** Le modèle du travail de l'agent, par session, jusqu'au tour suivant (escalade comprise). */
  turnModels: Map<string, string>;
  /** Le dernier profil lu, par agent. */
  controls: Map<string, AgentControl>;
  /** Le lot ouvert et le contexte de chaque session (toolkit/). */
  kitSessions: KitSessions;
  /** L'outillage préparé, par agent. */
  kits: Map<string, PreparedKit>;
  /** Ce qui a été purgé du contexte, par session : identique d'une requête à l'autre. */
  purges: Map<string, PurgeState>;
  /** Les services du harnais (runtime.ts). */
  services: HarnessServices;
}

export const newAgentState = (): AgentState => ({
  turnModels: new Map(), controls: new Map(), kitSessions: new Map(), kits: new Map(), purges: new Map(), services: {},
});

/** L'état des tours sans agent FounderOS (plainAgent). */
export const plainState = newAgentState();

/** L'outillage FounderOS d'un agent (ses outils regroupés par lot), ou null. */
export type KitLoader = (agentId: string) => Promise<Kit | null>;

/** Les agents FounderOS du harnais : leur profil, leur outillage, le choix du modèle d'un tour. */
export interface AgentSupport {
  state: AgentState;
  load: (agentId: string) => Promise<AgentProfile>;
  choose: (
    profile: AgentProfile, text: string, opts: { composer?: string | null; contextChars?: number },
  ) => Promise<{ model: string; tier: string; need: string | null }>;
  /** L'outillage par lots ; absent : le noyau seul (fichiers, tâches, question). */
  kit?: KitLoader;
  /** Des outils natifs de Claude Code en plus des fichiers (agent embarqué : Bash, dans son conteneur). */
  extraTools?: string[];
  log?: (msg: string) => void;
}

/** Ce que le pont reçoit d'une session. */
export interface SessionFeed {
  message(sessionId: string, m: SDKMessage): void;
  usage(sessionId: string, u: GatewayUsage): void;
  question(sessionId: string, q: KitQuestion): Promise<void> | void;
  /** Une erreur du fournisseur (Claude Code relance, puis abandonne). */
  error(sessionId: string, status: number, message: string): void;
  /** Fin du sous-processus : normale (err absent) ou erreur. */
  exit(sessionId: string, err?: unknown): void;
}

/** Un agent prêt pour une session : son profil à jour, son outillage, son prompt. */
export interface LoadedAgent {
  agentId: string;
  profile: AgentProfile;
  prepared: PreparedKit;
  system: string;
}

/** Combien de temps un outillage préparé sert avant d'être relu (outils, skills, MCP changés). */
const KIT_TTL_MS = 5 * 60_000;
const kitAge = new WeakMap<PreparedKit, number>();

/** Un outillage vide : le noyau seul (tests, outillage indisponible, tours sans agent). */
export function emptyKit(agentName: string): Kit {
  return { agentName, isOrchestrator: false, skills: [], legacy: { defs: [], run: async (name) => `ERROR: outil ${name} indisponible.` } };
}

/** Le prompt de l'agent : ses capacités remplacées par le mode d'emploi de son outillage. */
export const systemFor = (profile: AgentProfile, prepared: PreparedKit) =>
  profile.system.includes(BUILTIN_CAPABILITIES)
    ? profile.system.replace(BUILTIN_CAPABILITIES, prepared.guidance)
    : `${profile.system}\n\n## Tes outils\n${prepared.guidance}`;

/** Le profil à jour de l'agent et son outillage (relu au plus toutes les 5 minutes). */
export async function loadAgent(support: AgentSupport, agentId: string): Promise<LoadedAgent> {
  const { state } = support;
  const profile = await support.load(agentId);
  let current = profile;
  state.controls.set(agentId, {
    profile: () => current,
    refresh: async () => (current = await support.load(agentId)),
  });
  let prepared = state.kits.get(agentId);
  if (!prepared || Date.now() - (kitAge.get(prepared) ?? 0) > KIT_TTL_MS) {
    const kit = support.kit ? await support.kit(agentId).catch((e) => {
      support.log?.(`outillage de l'agent ${agentId} indisponible : ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }) : null;
    prepared = prepareKit(kit ?? emptyKit(profile.agent?.name ?? "agent"));
    kitAge.set(prepared, Date.now());
    state.kits.set(agentId, prepared);
    if (prepared.uncovered.length) support.log?.(`outils de l'ancien moteur non servis (${agentId}) : ${prepared.uncovered.join(", ")}`);
  }
  return { agentId, profile, prepared, system: systemFor(profile, prepared) };
}

/** Un tour sans agent FounderOS (tests du pont) : la connexion de la plateforme, le noyau seul. */
export async function plainAgent(model?: string | null): Promise<LoadedAgent> {
  const { connection, routes } = await platformConnection();
  const profile: AgentProfile = {
    agent: { id: "plain", name: "Agent" } as AgentProfile["agent"],
    system: "Tu es un agent FounderOS. Réponds en français, avec précision.",
    connection,
    routes: model ? { ...routes, standard: model } : routes,
  };
  const prepared = prepareKit(emptyKit("Agent"));
  return { agentId: "plain", profile, prepared, system: systemFor(profile, prepared) };
}

/** Le modèle avec ses replis (« a,b,c », OpenRouter) quand c'est la tête d'une route. */
export function withFallbacks(profile: AgentProfile, model: string): string {
  if (!profile.connection.openrouter) return model;
  for (const value of Object.values(profile.routes)) {
    const list = String(value).split(",").map((s) => s.trim()).filter(Boolean);
    if (list[0] === model && list.length > 1) return list.slice(0, 3).join(",");
  }
  return model;
}

export interface OpenSessionOptions {
  sessionId: string;
  /** Reprendre une session écrite sur disque (tour suivant, réponse, redémarrage). */
  resume: boolean;
  /** Pas de personne pour répondre : l'outil question est refusé. */
  unattended?: boolean;
  /** Le premier message (sinon : push ensuite). */
  firstMessage?: string;
  /** Des outils natifs en plus des fichiers (AgentSupport.extraTools). */
  extraTools?: string[];
  feed: SessionFeed;
}

/**
 * La session d'un agent, ouverte (ou celle déjà ouverte sous cet identifiant).
 * Elle est rangée dans harness.sessions jusqu'à la fin de son sous-processus.
 */
export async function openAgentSession(
  harness: Harness, state: AgentState, agent: LoadedAgent, opts: OpenSessionOptions,
): Promise<AgentSession> {
  const { sessionId } = opts;
  const prev = harness.sessions.get(sessionId);
  if (prev && !prev.isClosed) {
    if (opts.firstMessage) prev.push(opts.firstMessage);
    return prev;
  }
  // La session précédente finit d'écrire sur disque : on la reprend après.
  if (prev) await prev.done.catch(() => {});

  const { agentId, prepared } = agent;
  const services = state.services;
  const profileNow = () => state.controls.get(agentId)?.profile() ?? agent.profile;
  const calls = new Map<string, CallInfo>();
  const kitS = kitSession(state.kitSessions, sessionId);
  let purge = state.purges.get(sessionId);
  if (!purge) {
    state.purges.set(sessionId, (purge = newPurgeState()));
    while (state.purges.size > 256) state.purges.delete(state.purges.keys().next().value as string);
  }
  const schemas = toolSchemas(prepared);
  const agentDesc = agentToolDescription(prepared.specialists);
  const cacheKey = agentCacheKey(agentId, agent.system);
  const turnModel = () => state.turnModels.get(sessionId) ?? modelForRoute(profileNow(), "standard");

  const binding: GatewayBinding = {
    connection: () => profileNow().connection,
    model: () => withFallbacks(profileNow(), turnModel()),
    lightModel: () => withFallbacks(profileNow(), modelForRoute(profileNow(), "light")),
    mainMarker: mcpName("open_lot"),
    visibleTools: () => visibleTools(prepared, kitS),
    toolSchemas: () => schemas,
    agentToolDescription: () => agentDesc,
    volatile: () => sessionPinned(kitS),
    purge: {
      state: purge, window: MODEL_WINDOW,
      save: async (callId, name, text) => {
        const outputs = services.outputs;
        if (!outputs) return null;
        return outputs.save({ tool: name, text, runId: services.runOf?.(sessionId)?.runId ?? null, key: `${sessionId}:${callId}` });
      },
    },
    cacheKey: () => cacheKey,
    // L'effort de raisonnement par palier : le léger pense peu, le lourd à
    // fond ; le moyen garde le réglage du modèle.
    reasoningEffort: () => {
      const p = profileNow();
      const model = turnModel();
      const standard = modelForRoute(p, "standard");
      if (model === standard) return null;
      if (model === modelForRoute(p, "heavy")) return "high";
      if (model === modelForRoute(p, "light")) return "low";
      return null;
    },
    onRequest: (body) => {
      const a = services.tracker?.observe(sessionId, body);
      if (a?.broken && a.reuse !== null && a.brokenAt) services.onCacheBreak?.(sessionId, { reuse: a.reuse, brokenAt: a.brokenAt });
    },
    onContext: (usage, p) => services.onContext?.(sessionId, usage, p),
    onUsage: (u) => opts.feed.usage(sessionId, u),
    onError: (status, message) => opts.feed.error(sessionId, status, message),
  };

  const server = sessionToolServer(prepared, {
    sessionId, sessions: state.kitSessions, calls, outputs: services.outputs, unattended: opts.unattended,
    onQuestion: (q) => opts.feed.question(sessionId, q),
  });
  const cwd = await harness.agentDir(agentId);
  const session = new AgentSession(harness.engine, {
    sessionId, resume: opts.resume, cwd,
    systemPrompt: agent.system,
    tools: [...NATIVE_FILES, ...(prepared.specialists.length ? ["Agent"] : []), ...(opts.extraTools ?? [])],
    ...(prepared.specialists.length ? { agents: specialistAgents(prepared) } : {}),
    mcpServers: { [KIT_SERVER]: server },
    binding, calls,
    ...(agent.profile.steps ? { maxTurns: agent.profile.steps } : {}),
    onMessage: (m) => opts.feed.message(sessionId, m),
    onExit: (err, requested) => {
      if (harness.sessions.get(sessionId) === session) harness.sessions.delete(sessionId);
      // Une session fermée par l'hôte ne dit rien au pont (le run suivant peut
      // déjà être attaché à cet identifiant) ; un arrêt imprévu clôt le run.
      if (!requested) opts.feed.exit(sessionId, err);
    },
  }, opts.firstMessage);
  harness.sessions.set(sessionId, session);
  return session;
}

/** Le message qui reprend un run coupé par un redémarrage. */
export const RESTART_TEXT = "[Le service a redémarré pendant ton travail. Reprends là où tu en étais, sans refaire ce qui est déjà fait. Une action lancée juste avant l'arrêt a pu aboutir : vérifie avant de la relancer.]";

/**
 * Ce que le pont et le cycle de vie demandent aux sessions : un message à une
 * session (ouverte, ou reprise depuis le disque), l'arrêt d'un tour, la
 * fermeture, la reprise d'un run après un redémarrage.
 */
export function sessionEngine(harness: Harness, support: AgentSupport | undefined, bridge: () => Bridge): {
  engine: BridgeEngine;
  deliver: (sessionId: string, text: string) => Promise<void>;
} {
  const state = support?.state ?? plainState;
  const sessionOf = (id: string) => harness.sessions.get(id);
  const deliver = async (sessionId: string, text: string): Promise<void> => {
    const open = sessionOf(sessionId);
    if (open && !open.isClosed) { open.push(text); return; }
    const run = bridge().binding(sessionId);
    if (!run) throw new Error(`aucun run sur la session ${sessionId}`);
    const agent = support ? await loadAgent(support, run.agentId) : await plainAgent();
    await openAgentSession(harness, state, agent, {
      sessionId, resume: await sessionExists(harness.engine.configDir, sessionId), firstMessage: text,
      unattended: (run.kind ?? "chat") !== "chat", feed: bridge().feed, extraTools: support?.extraTools,
    });
  };
  return {
    deliver,
    engine: {
      interrupt: async (id) => { await sessionOf(id)?.interrupt(); },
      close: (id, force) => { sessionOf(id)?.close(force); },
      pendingTurns: (id) => sessionOf(id)?.pendingTurns ?? 0,
      // Un run laissé en cours par un arrêt : sa session reprend où elle en était.
      resume: async (run: BoundRun) => {
        if (!isSdkSessionId(run.sessionId) || !(await sessionExists(harness.engine.configDir, run.sessionId))) return false;
        await deliver(run.sessionId, RESTART_TEXT);
        return true;
      },
    },
  };
}
