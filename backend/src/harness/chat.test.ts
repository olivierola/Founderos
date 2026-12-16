// Les tours d'un agent sur le Claude Agent SDK, de bout en bout : le vrai
// sous-processus Claude Code, la passerelle des modèles et une fausse
// connexion compatible OpenAI ; projetés dans les tables que lit le front
// (run, timeline, message de l'agent, coûts), et l'aiguillage d'internal-agent-run.

import "../test-env.ts";

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import { sessionEngine } from "./agent-session.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { parseModelRef, seedText, startChatTurn, withRunContext } from "./chat.ts";
import { createHarness, type Harness } from "./host.ts";
import { harnessRouter } from "./route.ts";
import type { HarnessRuntime } from "./runtime.ts";
import type { HarnessAgent } from "./store.ts";
import { fakeSupport, memoryStore, startFakeLlm, systemOf, toolNames, until, type FakeLlm } from "./testing.ts";
import type { Kit } from "./toolkit/mcp.ts";

const AGENT: HarnessAgent = { id: "agent-1", name: "Ops", workspace_id: "ws", project_id: "pj", harness: "claude-sdk" };

let llm: FakeLlm;
let dir: string;
let host: Harness;
let gate: (() => void) | null = null;
const bridges: Bridge[] = [];
const calls: Array<{ name: string; args: Record<string, unknown> }> = [];

/** Un outillage d'une recherche web : « attente » attend un feu vert du test (un tour qui reste en cours). */
const kit: Kit = {
  agentName: "Ops", isOrchestrator: false, skills: [],
  legacy: {
    defs: [{ name: "web_search", description: "Search the web.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }],
    run: async (name, args) => {
      calls.push({ name, args });
      if (args.query === "attente") {
        await new Promise<void>((r) => { gate = r; });
        return "signal reçu";
      }
      return `Résultat : le responsable d'${String(args.query)} est Léa Martin.`;
    },
  },
};

before(async () => {
  llm = await startFakeLlm();
  dir = await mkdtemp(path.join(os.tmpdir(), "founderos-chat-"));
  host = await createHarness({ dataDir: dir });
});
after(async () => {
  for (const b of bridges) await b.stop();
  await host?.close();
  await llm?.close();
  await rm(dir, { recursive: true, force: true }).catch(() => {});
});
beforeEach(() => { llm.requests.length = 0; llm.script = []; llm.responder = undefined; gate = null; calls.length = 0; });

const fixture = (convId: string, messages: Array<{ role: string; content: string }>, opts: { questions?: boolean } = {}) => {
  const mem = memoryStore({
    agents: [AGENT],
    conversations: [{ id: convId, agentId: AGENT.id }],
    messages: messages.map((m) => ({ conversationId: convId, ...m })),
    access: [{ agentId: AGENT.id, userId: "user-ok" }],
  });
  const agents = fakeSupport(llm.baseUrl, { name: "Ops", kit });
  let bridge!: Bridge;
  const { engine } = sessionEngine(host, agents, () => bridge);
  bridge = startBridge(engine, mem.store, {
    liveIntervalMs: 10, cancelPollMs: 100, graceMs: 1500,
    ...(opts.questions ? {
      question: async (run, q) => {
        await mem.store.updateRun(run.runId, { status: "awaiting_input", pending_question: { question: q.title, form_id: q.formId, session_id: q.sessionId, fields: q.fields } });
      },
    } : {}),
  });
  bridges.push(bridge);
  const sessionOf = () => mem.conversations.find((c) => c.id === convId)!.sessionId!;
  return { mem, bridge, sessionOf, deps: { harness: host, store: mem.store, bridge, agents } };
};

describe("utilitaires du tour de chat", () => {
  it("un modèle « fournisseur/modèle » se découpe ; un alias, non", () => {
    assert.deepEqual(parseModelRef("openrouter/anthropic/claude-opus-5.5"), { providerID: "openrouter", id: "anthropic/claude-opus-5.5" });
    assert.equal(parseModelRef("@heavy"), null);
    assert.equal(parseModelRef("gpt-5"), null);
  });

  it("l'historique d'avant amorce une nouvelle session, sans le système", () => {
    const out = seedText([{ role: "user", content: "Bonjour" }, { role: "assistant", content: "Salut" }, { role: "system", content: "secret" }], "Et Acme ?");
    assert.match(out, /Utilisateur : Bonjour\nToi : Salut/);
    assert.doesNotMatch(out, /secret/);
    assert.match(out, /\[Nouveau message\]\nEt Acme \?$/);
    assert.equal(seedText([], "Seul"), "Seul");
  });

  it("le contexte du run et le bilan ouvrent le message du run", () => {
    assert.equal(withRunContext("Tâche", "<run_context>x</run_context>", "## Bilan\nok"), "<run_context>x</run_context>\n\n## Bilan\nok\n\nTâche");
    assert.equal(withRunContext("Tâche", "", null), "Tâche");
  });
});

describe("un tour de chat sur le Claude Agent SDK, projeté pour le front", () => {
  it("run, timeline, message de l'agent, coûts et session de la conversation", async () => {
    const f = fixture("conv-1", [
      { role: "user", content: "On parlait d'Acme hier." },
      { role: "assistant", content: "Oui, le devis est prêt." },
      { role: "user", content: "Qui gère Acme ?" },
    ]);
    llm.script = [
      { tools: [{ id: "c0", name: "open_lot", args: { lot: "web" } }] },
      { tools: [{ id: "c1", name: "web", args: { action: "search", query: "Acme" } }] },
      { text: "Léa Martin gère Acme." },
    ];
    const out = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-1", runContext: "<run_context mode=\"chat\">\nmode chat\n</run_context>" });
    assert.equal(out.queued, true);
    await f.bridge.settled(f.sessionOf());

    const run = f.mem.runs.find((r) => r.id === out.run_id)!;
    assert.equal(run.status, "succeeded", String(run.error_message ?? ""));
    assert.equal(run.final_output, "Léa Martin gère Acme.");
    assert.equal(run.live_output, null);
    // La timeline, au format de RunTimeline : noms courts, l'outil réel derrière l'outil regroupé.
    const timeline = f.mem.events.filter((e) => e.runId === out.run_id && (e.kind === "tool_call" || e.kind === "tool_result")).map((e) => `${e.kind}:${e.payload.tool ?? ""}`);
    assert.deepEqual(timeline, ["tool_call:open_lot", "tool_result:open_lot", "tool_call:web", "tool_result:web"]);
    assert.equal(f.mem.events.find((e) => e.kind === "tool_call" && e.payload.tool === "web")?.payload.as, "web_search");
    assert.match(String(f.mem.events.find((e) => e.kind === "tool_result" && e.payload.tool === "web")?.payload.preview), /Léa Martin/);
    assert.deepEqual(calls, [{ name: "web_search", args: { query: "Acme" } }]);
    assert.match(String(f.mem.events.find((e) => e.kind === "status")?.payload.message), /^Claude Agent SDK · modèle m-std/);
    // Le message de l'agent arrive dans la conversation.
    assert.equal(f.mem.messages.at(-1)?.role, "assistant");
    assert.equal(f.mem.messages.at(-1)?.content, "Léa Martin gère Acme.");
    // La consommation : une ligne par requête du modèle, au compteur du run.
    assert.ok(f.mem.usage.filter((u) => u.source === "step").length >= 3);
    assert.equal(run.tokens_in, f.mem.usage.reduce((n, u) => n + u.promptTokens, 0));
    assert.ok(f.mem.usage.every((u) => u.model === "m-std"));
    // Le modèle voit les outils sous leur nom court, le noyau d'abord, puis le lot ouvert.
    assert.ok(toolNames(llm.requests[0]).includes("open_lot"));
    assert.ok(!toolNames(llm.requests[0]).includes("web"));
    assert.ok(toolNames(llm.requests[1]).includes("web"));
    assert.ok(!toolNames(llm.requests[0]).some((n) => n.startsWith("mcp__") || n === "Bash" || n === "WebFetch"));
    // Le prompt de l'agent, sans celui de Claude Code ; l'historique et le contexte du run dans le premier message.
    const system = systemOf(llm.requests[0]);
    assert.match(system, /Tu es Ops, agent FounderOS/);
    assert.match(system, /open_lot : ouvrir un lot d'outils/);
    assert.doesNotMatch(system, /You are a Claude agent|x-anthropic-billing-header/);
    const firstUser = JSON.stringify((llm.requests[0].messages as Array<{ role: string }>).filter((m) => m.role === "user"));
    assert.match(firstUser, /On parlait d'Acme hier/);
    assert.match(firstUser, /<run_context mode=\\"chat\\">/);
  });

  it("le tour suivant reprend la même session, sans réamorçage", async () => {
    const f = fixture("conv-1b", [{ role: "user", content: "Bonjour" }]);
    llm.script = [{ text: "Bonjour !" }];
    await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-1b" });
    const sessionId = f.sessionOf();
    await f.bridge.settled(sessionId);
    await until(() => !host.sessions.has(sessionId));
    f.mem.messages.push({ conversationId: "conv-1b", role: "user", content: "Et ensuite ?" });
    llm.script = [{ text: "Ensuite, rien." }];
    llm.requests.length = 0;
    const second = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-1b" });
    await f.bridge.settled(sessionId);
    assert.equal(f.sessionOf(), sessionId);
    assert.equal(f.mem.runs.find((r) => r.id === second.run_id)?.status, "succeeded");
    const history = JSON.stringify(llm.requests[0].messages);
    assert.match(history, /Bonjour !/, "la réponse du premier tour est dans l'historique repris");
    assert.doesNotMatch(history, /\[Nouveau message\]/);
  });

  it("un message envoyé pendant le tour le pilote, sans second run", async () => {
    const f = fixture("conv-2", [{ role: "user", content: "Lance la vérification." }]);
    llm.responder = (body) => {
      const all = JSON.stringify(body.messages);
      if (all.includes("Ajoute Paul en copie") && all.includes("signal reçu")) return { text: "Vérification faite, Paul en copie." };
      return undefined;
    };
    llm.script = [
      { tools: [{ id: "o2", name: "open_lot", args: { lot: "web" } }] },
      { tools: [{ id: "w1", name: "web", args: { action: "search", query: "attente" } }] },
      { text: "Vérification faite." },
    ];
    const first = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-2" });
    await until(() => gate !== null);
    f.mem.messages.push({ conversationId: "conv-2", role: "user", content: "Ajoute Paul en copie." });
    const second = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-2" });
    assert.equal(second.injected, true);
    assert.equal(second.run_id, first.run_id);
    gate!();
    await f.bridge.settled(f.sessionOf());
    assert.equal(f.mem.runs.length, 1);
    assert.equal(f.mem.runs[0].status, "succeeded");
    // Le message ajouté en cours de route est dans une requête suivante.
    assert.ok(llm.requests.some((b) => JSON.stringify(b.messages).includes("Ajoute Paul en copie")));
  });

  it("le fournisseur refuse : le run échoue avec la cause, l'agent le dit dans la conversation", async () => {
    const f = fixture("conv-3", [{ role: "user", content: "Bonjour" }]);
    llm.responder = () => ({ status: 400, error: "model not found" });
    const out = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-3" });
    await f.bridge.settled(f.sessionOf());
    const run = f.mem.runs.find((r) => r.id === out.run_id)!;
    assert.equal(run.status, "failed");
    assert.match(String(run.error_message), /model not found/i);
    assert.match(String(f.mem.messages.at(-1)?.content), /^⚠️ Le run a échoué/);
  });

  it("annulé depuis le front : le tour s'arrête, le run passe « cancelled »", async () => {
    const f = fixture("conv-4", [{ role: "user", content: "Attends." }]);
    llm.script = [
      { tools: [{ id: "o4", name: "open_lot", args: { lot: "web" } }] },
      { tools: [{ id: "w2", name: "web", args: { action: "search", query: "attente" } }] },
    ];
    const out = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-4" });
    await until(() => gate !== null);
    // Ce que fait le front : le statut du run en base.
    f.mem.runs.find((r) => r.id === out.run_id)!.status = "cancelled";
    await f.bridge.settled(f.sessionOf());
    gate?.();
    assert.equal(f.mem.runs.find((r) => r.id === out.run_id)!.status, "cancelled");
  });

  it("une question à la personne : le run attend, la réponse reprend la même session et le même run", async () => {
    const f = fixture("conv-q", [{ role: "user", content: "Envoie le devis." }], { questions: true });
    llm.responder = (body) => {
      const all = JSON.stringify(body.messages);
      if (all.includes("Réponse de la personne à ta question")) return { text: "Devis envoyé à Acme." };
      if (all.includes("Question transmise")) return { text: "J'attends ta réponse." };
      return { tools: [{ id: "q1", name: "question", args: { question: "À quel client ?", options: ["Acme", "Globex"] } }] };
    };
    const out = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-q" });
    const sessionId = f.sessionOf();
    const run = () => f.mem.runs.find((r) => r.id === out.run_id)!;
    await until(() => run().status === "awaiting_input" && !host.sessions.has(sessionId));
    assert.equal((run().pending_question as { question?: string }).question, "À quel client ?");
    assert.ok(!f.mem.messages.some((m) => m.content === "J'attends ta réponse."), "la fin du tour n'a pas clos le run");

    f.mem.messages.push({ conversationId: "conv-q", role: "user", content: "acme" });
    const answer = await startChatTurn(f.deps, { agent: AGENT, conversationId: "conv-q" });
    assert.equal(answer.answered, true);
    assert.equal(answer.run_id, out.run_id);
    await f.bridge.settled(sessionId);
    assert.equal(run().status, "succeeded");
    assert.equal(run().final_output, "Devis envoyé à Acme.");
    assert.equal(f.mem.runs.length, 1);
    assert.ok(llm.requests.some((b) => JSON.stringify(b.messages).includes("Réponse de la personne à ta question : Acme")));
  });
});

describe("internal-agent-run sur le harnais", () => {
  it("contrôles d'accès, conversation de l'agent, chat et mission confiés au lancement des runs", async () => {
    const f = fixture("conv-5", [{ role: "user", content: "Bonjour" }]);
    llm.script = [{ text: "Bonjour !" }];
    const started: Array<Record<string, unknown>> = [];
    const runtime: HarnessRuntime = {
      ...f.deps, serviceKey: "service-key",
      verifyUser: async (t) => (t === "user-ok-token" ? "user-ok" : t === "user-other-token" ? "user-other" : null),
      checkCredits: async () => {},
      // Le lancement réel (runs.ts) lit la base ; ici, un tour de chat direct.
      startRun: async (input) => {
        started.push(input as never);
        if (input.kind === "mission") return { ok: true, run_id: String(input.runId), queued: true };
        return startChatTurn(f.deps, { agent: AGENT, conversationId: String(input.conversationId) });
      },
    };
    const app = express();
    app.use("/functions/v1", harnessRouter(() => runtime));
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/functions/v1/internal-agent-run`;
    const post = (token: string, body: Record<string, unknown>) => fetch(base, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    try {
      // Plus d'ancien moteur : l'ancienne file de ticks est sans effet, un mode inconnu est refusé.
      assert.deepEqual(((await (await post("service-key", { mode: "tick", run_id: "r" })).json()) as { skipped?: boolean }).skipped, true);
      assert.equal((await post("service-key", { agent_id: AGENT.id, mode: "inconnu" })).status, 400);
      const mission = await post("service-key", { agent_id: AGENT.id, mode: "mission", run_id: "r-42" });
      assert.deepEqual(await mission.json(), { ok: true, run_id: "r-42", queued: true });
      assert.equal(started.at(-1)?.kind, "mission");
      assert.equal((await post("bad", { agent_id: AGENT.id, mode: "chat", conversation_id: "conv-5" })).status, 401);
      assert.equal((await post("user-other-token", { agent_id: AGENT.id, mode: "chat", conversation_id: "conv-5" })).status, 403);
      assert.equal((await post("user-ok-token", { agent_id: AGENT.id, mode: "chat", conversation_id: "conv-x" })).status, 403);
      const ok = await post("user-ok-token", { agent_id: AGENT.id, mode: "chat", conversation_id: "conv-5" });
      assert.equal(ok.status, 200);
      const out = (await ok.json()) as { run_id?: string; queued?: boolean };
      assert.equal(out.queued, true);
      assert.equal(started.at(-1)?.actingUserId, "user-ok", "le tour est piloté par la personne qui a écrit");
      await f.bridge.settled(f.sessionOf());
      assert.equal(f.mem.messages.at(-1)?.content, "Bonjour !");
    } finally {
      server.close();
    }
  });
});
