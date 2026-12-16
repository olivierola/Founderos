// Le cache de préfixe, mesuré sur le vrai Claude Code (Claude Agent SDK) et un
// faux modèle qui capture les requêtes traduites par la passerelle
// (docs/harness-opencode/06) : le critère du rapport d'état de l'art (« plus de
// 90 % du prompt précédent réutilisable »), plus la clé de cache de l'agent et
// le coût compté sans retour du fournisseur.

import "../test-env.ts";

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { modelForRoute, type AgentProfile } from "./agent-profile.ts";
import { newAgentState, sessionEngine, type AgentState, type AgentSupport } from "./agent-session.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { analyzePrefix, createPrefixTracker, prefixUnits } from "./cache.ts";
import { startChatTurn } from "./chat.ts";
import { createHarness, type Harness } from "./host.ts";
import type { HarnessAgent } from "./store.ts";
import { memoryStore, startFakeLlm, systemOf, type FakeLlm } from "./testing.ts";

const AGENT: HarnessAgent = { id: "agent-cache", name: "Cache", workspace_id: "ws", project_id: "pj", harness: "claude-sdk" };
const SYSTEM = "Tu es Cache, agent FounderOS. Réponds en français.";

const profileFor = (baseURL: string): AgentProfile => ({
  agent: { id: AGENT.id, name: AGENT.name, workspace_id: "ws", project_id: "pj" } as AgentProfile["agent"],
  system: SYSTEM,
  steps: 60,
  // Une connexion de la plateforme (pas OpenRouter) et un modèle de la famille
  // GPT-5 : la clé de cache est envoyée, le prix est connu.
  connection: { baseURL, apiKey: "k", headers: {}, openrouter: false, source: "platform" },
  routes: { light: "gpt-5-nano", standard: "gpt-5-mini", heavy: "gpt-5" },
  runNotes: "## Ton bilan récent\n- Ton bilan sur 14 jours : 3 exécution(s) réussie(s), 0 en échec, sur 3.",
});

/** Le texte de chaque message d'une requête OpenAI. */
const texts = (body: Record<string, any>): string[] =>
  (body.messages as Array<{ content: unknown }>).map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));

describe("cache de préfixe sur le Claude Agent SDK", () => {
  let llm: FakeLlm;
  let dir: string;
  let host: Harness;
  let bridge: Bridge;
  let mem: ReturnType<typeof memoryStore>;
  let agents: AgentSupport;
  let state: AgentState;

  before(async () => {
    llm = await startFakeLlm();
    dir = await mkdtemp(path.join(os.tmpdir(), "founderos-cache-"));
    state = newAgentState();
    agents = {
      state,
      load: async () => profileFor(llm.baseUrl),
      choose: async (p) => ({ model: modelForRoute(p, "standard"), tier: "standard", need: null }),
    };
    host = await createHarness({ dataDir: dir });
    mem = memoryStore({
      agents: [AGENT],
      conversations: [{ id: "conv", agentId: AGENT.id }],
      messages: [{ conversationId: "conv", role: "user", content: "Tiens ta liste de tâches à jour, quatre fois de suite." }],
    });
    const { engine } = sessionEngine(host, agents, () => bridge);
    bridge = startBridge(engine, mem.store, { liveIntervalMs: 10, cancelPollMs: 100 });
    state.services.tracker = createPrefixTracker();
    state.services.runOf = (sid) => bridge.binding(sid);
  });
  after(async () => {
    await bridge?.stop();
    await host?.close();
    await llm?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  const turn = async (text: string | null, runContext: string) => {
    if (text) mem.messages.push({ conversationId: "conv", role: "user", content: text });
    const out = await startChatTurn({ harness: host, store: mem.store, bridge, agents }, { agent: AGENT, conversationId: "conv", runContext });
    await bridge.settled(mem.conversations[0].sessionId!);
    return out;
  };

  const todo = (id: string, n: number) => ({
    id, name: "todowrite",
    args: { todos: Array.from({ length: n }, (_, i) => ({ content: `Étape ${i + 1}`, status: i < n - 1 ? "completed" : "in_progress" })) },
  });

  it("d'une étape à l'autre, plus de 90 % de la requête précédente est réutilisable", async () => {
    llm.script = [
      { tools: [todo("t1", 1)] },
      { tools: [todo("t2", 2)] },
      { tools: [todo("t3", 3)] },
      { tools: [todo("t4", 4)] },
      { text: "Les quatre étapes sont notées." },
    ];
    const out = await turn(null, "<run_context mode=\"chat\">\nTour 1 · 10:41:07\n</run_context>");
    assert.equal(llm.requests.length, 5);
    for (let i = 1; i < llm.requests.length; i++) {
      const a = analyzePrefix(prefixUnits(llm.requests[i - 1]), llm.requests[i]);
      assert.ok((a.reuse ?? 0) > 0.9, `appel ${i + 1} : ${Math.round((a.reuse ?? 0) * 100)} % réutilisable, cassé à ${a.brokenAt}`);
      assert.equal(a.brokenAt, null, `appel ${i + 1} : le préfixe précédent doit être repris en entier`);
    }
    // Le contexte du run et le bilan de l'agent : dans le message qui ouvre le run, pas dans le système.
    assert.doesNotMatch(systemOf(llm.requests[0]), /run_context|Ton bilan/);
    assert.match(JSON.stringify(llm.requests[0].messages), /Tour 1 · 10:41:07[\s\S]*Ton bilan sur 14 jours/);
    // Le suivi du harnais voit la même chose : aucune casse.
    const stats = state.services.tracker!.stats(mem.conversations[0].sessionId!)!;
    assert.equal(stats.breaks, 0);
    assert.ok(stats.reuseSum / stats.compared > 0.9);
    // La clé de cache est celle de l'agent (partagée entre ses runs), pas la session.
    const key = llm.requests[0].prompt_cache_key;
    assert.match(String(key), /^fos-[0-9a-f]{10}-[0-9a-f]{12}$/);
    assert.ok(llm.requests.every((r) => r.prompt_cache_key === key));
    // Le coût est compté au prix du modèle, même sans coût renvoyé par le fournisseur.
    const run = mem.runs.find((r) => r.id === out.run_id)!;
    assert.ok(Number(run.cost_usd) > 0, `coût du run : ${run.cost_usd}`);
  });

  it("un nouveau tour garde les outils, le système et l'historique ; son contexte arrive avec son message", async () => {
    const before = llm.requests.at(-1)!;
    llm.requests.length = 0;
    llm.script = [{ text: "Rien de neuf." }];
    await turn("Et maintenant ?", "<run_context mode=\"chat\">\nTour 2 · 10:52:31\n</run_context>");
    const now = llm.requests[0];
    const prev = prefixUnits(before);
    const cur = prefixUnits(now);
    // Les outils et le prompt système sont identiques d'un tour à l'autre.
    assert.equal(cur[0].hash, prev[0].hash, "outils");
    assert.equal(cur[1].hash, prev[1].hash, "système");
    // L'historique est en ajout seul : le tour d'avant est relu depuis le cache.
    const a = analyzePrefix(prev, now);
    assert.ok((a.reuse ?? 0) > 0.9, `${Math.round((a.reuse ?? 0) * 100)} % réutilisable, cassé à ${a.brokenAt}`);
    // Le contexte du tour 2 est dans le message qui l'a ouvert ; celui du tour 1 reste où il était.
    const all = texts(now);
    const ctx2 = all.findIndex((t) => t.includes("Tour 2 · 10:52:31"));
    assert.ok(ctx2 > 0);
    assert.match(all[ctx2], /Et maintenant/);
    assert.ok(all.findIndex((t) => t.includes("Tour 1 · 10:41:07")) < ctx2);
  });
});
