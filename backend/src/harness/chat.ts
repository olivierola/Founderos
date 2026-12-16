// Les tours d'un agent sur le Claude Agent SDK : le pendant de runChat et de
// runMission de l'ancien moteur, avec le même contrat pour le front.
//
// Un tour de chat (startChatTurn) :
//   - Le message de la personne est déjà enregistré dans internal_agent_messages ;
//     on le lit, on ne le reçoit pas.
//   - Réponse : { ok, run_id, queued } : le front suit le run (timeline) et
//     attend le message de l'agent, comme avant.
//   - Un message envoyé pendant un tour en cours n'ouvre pas de second run : il
//     entre dans la session, et l'agent le traite juste après ce qu'il fait ;
//     la réponse est { ok, run_id, injected }.
//   - Si l'agent attend une réponse à SA question (outil question), le message
//     est cette réponse : la session reprend dans le même run.
//
// Une conversation garde UNE session du SDK (son identifiant dans
// opencode_session_id, nom historique de la colonne), reprise à chaque tour.
// La première fois, ou quand la session n'existe plus (ancienne session
// OpenCode, disque effacé), elle est amorcée avec les derniers échanges.
//
// Un tour hors conversation (startTaskRun : mission, salle, workflow, message
// d'un collègue) a sa propre session, le run déjà créé par l'appelant au besoin.
//
// Le contexte du run (<run_context>) et le bilan de l'agent ouvrent le message
// du run : le prompt système reste identique d'un tour à l'autre (cache).

import { randomUUID } from "node:crypto";
import {
  loadAgent, openAgentSession, plainAgent, plainState,
  type AgentState, type AgentSupport, type LoadedAgent,
} from "./agent-session.ts";
import type { Bridge } from "./bridge.ts";
import { isSdkSessionId, sessionExists } from "./engine.ts";
import type { Harness } from "./host.ts";
import type { BoundRun, HarnessAgent, HarnessStore, RunKind } from "./store.ts";

export type { AgentSupport } from "./agent-session.ts";

export interface ChatDeps {
  harness: Harness;
  store: HarnessStore;
  bridge: Bridge;
  /** Les agents FounderOS ; absent : un agent simple sur la connexion de la plateforme (tests du pont). */
  agents?: AgentSupport;
}

export interface ChatTurn {
  ok: true;
  run_id: string;
  queued?: true;
  injected?: true;
  answered?: true;
}

/** Ce qu'un appelant ajoute à un tour : le contexte du run, son état métier, la personne qui le pilote. */
export interface TurnExtras {
  /** Le bloc <run_context> du run (mémoire, skills, mode…), en tête du message qui ouvre le run. */
  runContext?: string;
  /** L'état métier du run (run_meta). */
  meta?: Record<string, unknown>;
  actingUserId?: string | null;
}

/** « fournisseur/modèle » → ses deux parties ; null pour un alias (« @heavy ») ou une valeur vide. */
export function parseModelRef(value: string | null | undefined): { providerID: string; id: string } | null {
  const v = String(value ?? "").trim();
  if (!v || v.startsWith("@")) return null;
  const i = v.indexOf("/");
  if (i <= 0 || i === v.length - 1) return null;
  return { providerID: v.slice(0, i), id: v.slice(i + 1) };
}

/** Les échanges d'avant, en contexte du premier message d'une nouvelle session. */
export function seedText(earlier: Array<{ role: string; content: string }>, text: string): string {
  const lines = earlier
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim())
    .map((m) => `${m.role === "user" ? "Utilisateur" : "Toi"} : ${m.content.trim().slice(0, 1500)}`);
  if (!lines.length) return text;
  return [
    "[Contexte : les derniers échanges de cette conversation, avant que tu ne la reprennes. Ne les rejoue pas, sers-t'en pour répondre au nouveau message.]",
    ...lines,
    "",
    "[Nouveau message]",
    text,
  ].join("\n");
}

/** La réponse d'une personne à un formulaire : le premier champ reçoit le texte (ou l'option choisie). */
export function formAnswer(fields: Array<{ key: string; options?: string[]; multiple?: boolean }>, text: string): Record<string, string | string[]> {
  const f = fields[0];
  if (!f) return {};
  const t = text.trim();
  if (f.options?.length) {
    const hit = f.options.find((o) => o.toLowerCase() === t.toLowerCase());
    if (f.multiple) return { [f.key]: [hit ?? t] };
    return { [f.key]: hit ?? t };
  }
  return { [f.key]: t };
}

/** Le message qui ouvre un run : son contexte, le bilan de l'agent, puis la demande. */
export function withRunContext(text: string, runContext?: string | null, runNotes?: string | null): string {
  const head = [runContext ?? "", runNotes ?? ""].filter((x) => x.trim()).join("\n\n");
  return head ? `${head}\n\n${text}` : text;
}

/** L'état et l'agent d'un tour : l'agent FounderOS à jour, ou l'agent simple. */
async function agentOf(deps: ChatDeps, agentId: string, composer?: string | null): Promise<{ agent: LoadedAgent; state: AgentState }> {
  if (deps.agents) return { agent: await loadAgent(deps.agents, agentId), state: deps.agents.state };
  const model = composer && !composer.startsWith("@") ? composer : null;
  return { agent: await plainAgent(model), state: plainState };
}

/** Le modèle de ce tour (palier, critère, AgentPilot, ou le choix du composer), posé sur la session. */
async function chooseModel(deps: ChatDeps, agent: LoadedAgent, state: AgentState, sessionId: string, text: string, composer: string | null | undefined, contextChars: number) {
  if (!deps.agents) return null;
  const choice = await deps.agents.choose(agent.profile, text, { composer, contextChars });
  state.turnModels.set(sessionId, choice.model);
  while (state.turnModels.size > 1024) state.turnModels.delete(state.turnModels.keys().next().value as string);
  return choice;
}

const engineLine = (c: { model: string; tier: string; need: string | null } | null, kind?: string) =>
  `Claude Agent SDK${kind ? ` · ${kind}` : ""}${c ? ` · modèle ${c.model} · palier ${c.tier}${c.need ? ` · critère ${c.need}` : ""}` : ""}.`;

/** Une session reprenable : écrite sur disque par le SDK. */
const resumable = async (harness: Harness, id: string | null | undefined): Promise<boolean> =>
  !!id && isSdkSessionId(id) && (harness.sessions.has(id) || await sessionExists(harness.engine.configDir, id));

export async function startChatTurn(
  deps: ChatDeps,
  input: { agent: HarnessAgent; conversationId: string; model?: string | null; runId?: string | null } & TurnExtras,
): Promise<ChatTurn> {
  const { harness, store, bridge } = deps;
  const history = await store.recentMessages(input.conversationId, 13);
  const lastUserIndex = history.map((m) => m.role).lastIndexOf("user");
  const text = lastUserIndex >= 0 ? history[lastUserIndex].content : "";
  if (!text.trim()) throw new Error("aucun message de l'utilisateur dans cette conversation");

  // L'agent attendait la réponse à SA question : ce message l'est, le même run reprend.
  const waiting = await store.pendingQuestion?.(input.conversationId);
  if (waiting && await resumable(harness, waiting.sessionId)) {
    const answer = Object.values(formAnswer(waiting.fields, text))[0] ?? text;
    const run: BoundRun = bridge.binding(waiting.sessionId)?.runId === waiting.runId
      ? bridge.binding(waiting.sessionId)!
      : {
        runId: waiting.runId, sessionId: waiting.sessionId, agentId: input.agent.id, workspaceId: input.agent.workspace_id,
        projectId: input.agent.project_id, conversationId: input.conversationId, actingUserId: input.actingUserId ?? null, kind: "chat",
      };
    await store.updateRun(waiting.runId, { status: "running", pending_question: null, finished_at: null });
    await store.insertEvent(waiting.runId, input.agent.id, "status", { message: "Réponse reçue : je reprends." });
    bridge.bind({ ...run, actingUserId: input.actingUserId ?? run.actingUserId ?? null });
    const { agent, state } = await agentOf(deps, input.agent.id);
    await openAgentSession(harness, state, agent, {
      sessionId: waiting.sessionId, resume: !harness.sessions.has(waiting.sessionId), feed: bridge.feed, extraTools: deps.agents?.extraTools,
      firstMessage: `Réponse de la personne à ta question : ${Array.isArray(answer) ? answer.join(", ") : answer}`,
    });
    return { ok: true, run_id: waiting.runId, answered: true };
  }
  // Une question d'avant la bascule (session OpenCode) : elle ne se reprend pas, le message ouvre un tour neuf.
  if (waiting) await store.updateRun(waiting.runId, { status: "cancelled", pending_question: null, finished_at: new Date().toISOString() });

  // Un tour est déjà en cours : le message le pilote, sans second run.
  const active = await store.activeRun(input.conversationId);
  if (active && isSdkSessionId(active.sessionId)) {
    const open = harness.sessions.get(active.sessionId);
    if (open && !open.isClosed) open.push(text);
    else {
      const { agent, state } = await agentOf(deps, input.agent.id);
      await openAgentSession(harness, state, agent, {
        sessionId: active.sessionId, resume: await resumable(harness, active.sessionId), firstMessage: text, feed: bridge.feed, extraTools: deps.agents?.extraTools,
      });
    }
    return { ok: true, run_id: active.runId, injected: true };
  }

  const conv = await store.conversation(input.conversationId, input.agent.id);
  if (!conv) throw new Error("conversation introuvable pour cet agent");

  const { agent, state } = await agentOf(deps, input.agent.id, input.model);
  const resume = await resumable(harness, conv.sessionId);
  const sessionId = resume ? conv.sessionId! : randomUUID();
  let prompt = text;
  if (!resume) {
    await store.setConversationSession(input.conversationId, sessionId);
    prompt = seedText(history.slice(0, Math.max(0, lastUserIndex)), text);
  }
  const choice = await chooseModel(deps, agent, state, sessionId, text, input.model, history.reduce((n, m) => n + m.content.length, 0));

  const meta = { kind: "chat" as RunKind, ...(input.meta ?? {}), ...(input.runContext ? { run_context: input.runContext } : {}) };
  const runId = await store.createRun({ agent: input.agent, conversationId: input.conversationId, sessionId, via: "chat", meta, runId: input.runId ?? null });
  await store.insertEvent(runId, input.agent.id, "status", { message: engineLine(choice) });
  // Attaché AVANT le message : aucun événement du tour ne peut passer à côté.
  bridge.bind({
    runId, sessionId, agentId: input.agent.id, workspaceId: input.agent.workspace_id,
    projectId: input.agent.project_id, conversationId: input.conversationId,
    actingUserId: input.actingUserId ?? null, kind: "chat", meta,
  });
  await openAgentSession(harness, state, agent, {
    sessionId, resume, feed: bridge.feed, extraTools: deps.agents?.extraTools,
    firstMessage: withRunContext(prompt, input.runContext, agent.profile.runNotes),
  });
  return { ok: true, run_id: runId, queued: true };
}

/**
 * Un tour hors conversation : mission, salle, workflow, message d'un collègue.
 * Une session neuve par run ; sans personne pour répondre (`unattended`),
 * l'outil question est refusé à l'agent.
 */
export async function startTaskRun(
  deps: ChatDeps,
  input: {
    agent: HarnessAgent;
    kind: Exclude<RunKind, "chat">;
    /** Le run déjà créé par l'appelant (mission en file, salle, workflow) ; sinon un run neuf. */
    runId?: string | null;
    /** La consigne du tour (brief de mission, message de la salle, étape du workflow…). */
    text: string;
    model?: string | null;
    unattended?: boolean;
    via?: string;
  } & TurnExtras,
): Promise<ChatTurn> {
  const { harness, store, bridge } = deps;
  const { agent, state } = await agentOf(deps, input.agent.id, input.model);
  const sessionId = randomUUID();
  const choice = await chooseModel(deps, agent, state, sessionId, input.text, input.model, input.text.length);

  const meta = { kind: input.kind, ...(input.meta ?? {}), ...(input.runContext ? { run_context: input.runContext } : {}) };
  const runId = await store.createRun({
    agent: input.agent, conversationId: null, sessionId, via: input.via ?? input.kind, runId: input.runId ?? null, meta,
  });
  await store.insertEvent(runId, input.agent.id, "status", { message: engineLine(choice, input.kind) });
  bridge.bind({
    runId, sessionId, agentId: input.agent.id, workspaceId: input.agent.workspace_id,
    projectId: input.agent.project_id, conversationId: null, actingUserId: input.actingUserId ?? null,
    kind: input.kind, meta,
  });
  await openAgentSession(harness, state, agent, {
    sessionId, resume: false, unattended: input.unattended, feed: bridge.feed, extraTools: deps.agents?.extraTools,
    firstMessage: withRunContext(input.text, input.runContext, agent.profile.runNotes),
  });
  return { ok: true, run_id: runId, queued: true };
}
