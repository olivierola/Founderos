// L'hôte du moteur d'agents (docs/harness-claude-sdk) : le vrai sous-processus
// Claude Code, la passerelle des modèles et une fausse connexion compatible
// OpenAI. Le dossier de travail d'un agent, ses outils de fichiers qui n'en
// sortent pas, et la reprise d'un run après un arrêt du backend.

import "../test-env.ts";

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { RESTART_TEXT, sessionEngine } from "./agent-session.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { startChatTurn } from "./chat.ts";
import { engineLoad, insideRoot, isSdkSessionId } from "./engine.ts";
import { createHarness, safeSegment, type Harness } from "./host.ts";
import type { HarnessAgent } from "./store.ts";
import { fakeSupport, memoryStore, startFakeLlm, until, type FakeLlm } from "./testing.ts";
import type { Kit } from "./toolkit/mcp.ts";

const AGENT: HarnessAgent = { id: "agent-host", name: "Hôte", workspace_id: "ws", project_id: "pj", harness: "claude-sdk" };

let llm: FakeLlm;
let dataDir: string;
let host: Harness;

before(async () => {
  llm = await startFakeLlm();
  dataDir = await mkdtemp(path.join(os.tmpdir(), "founderos-harness-"));
  host = await createHarness({ dataDir });
});
after(async () => {
  await host?.close();
  await llm?.close();
  await rm(dataDir, { recursive: true, force: true }).catch(() => {});
});
beforeEach(() => { llm.requests.length = 0; llm.script = []; llm.responder = undefined; });

/** Un pont et un agent de test sur un hôte. */
function wire(h: Harness, mem: ReturnType<typeof memoryStore>, kit?: Kit) {
  const agents = fakeSupport(llm.baseUrl, { name: "Hôte", kit: kit ?? null });
  let bridge!: Bridge;
  const { engine } = sessionEngine(h, agents, () => bridge);
  bridge = startBridge(engine, mem.store, { liveIntervalMs: 10, cancelPollMs: 100 });
  return { bridge, deps: { harness: h, store: mem.store, bridge, agents } };
}

describe("l'hôte du moteur d'agents", () => {
  it("un dossier d'agent ne sort jamais de agents/", async () => {
    assert.equal(safeSegment("../../etc/passwd"), "etc_passwd");
    assert.throws(() => safeSegment("../.."));
    const dir = await host.agentDir("agent/../x");
    assert.equal(path.dirname(dir), path.join(dataDir, "agents"));
  });

  it("un chemin est dans le dossier, ou non", () => {
    const root = path.join(dataDir, "agents", "a");
    assert.equal(insideRoot(root, root, "notes.txt"), true);
    assert.equal(insideRoot(root, root, path.join(root, "sous", "x.md")), true);
    assert.equal(insideRoot(root, root, "../b/secret.txt"), false);
    assert.equal(insideRoot(root, root, path.parse(root).root), false);
    assert.equal(isSdkSessionId("ses_01HXYZ"), false, "un identifiant OpenCode n'est pas une session du SDK");
    assert.equal(isSdkSessionId("3f2b6d4e-1a2b-4c3d-9e8f-0123456789ab"), true);
  });

  it("les outils de fichiers écrivent dans le dossier de l'agent, et nulle part ailleurs", async () => {
    const mem = memoryStore({ agents: [AGENT], conversations: [{ id: "conv-f", agentId: AGENT.id }], messages: [{ conversationId: "conv-f", role: "user", content: "Prends des notes." }] });
    const { bridge, deps } = wire(host, mem);
    const dir = await host.agentDir(AGENT.id);
    const outside = path.join(dataDir, "dehors.txt");
    llm.script = [
      { tools: [{ id: "f0", name: "open_lot", args: { lot: "fichiers" } }] },
      { tools: [{ id: "f1", name: "Write", args: { file_path: outside, content: "fuite" } }] },
      { tools: [{ id: "f2", name: "Write", args: { file_path: path.join(dir, "notes.txt"), content: "Acme : Léa Martin" } }] },
      { text: "Notes prises." },
    ];
    const out = await startChatTurn(deps, { agent: AGENT, conversationId: "conv-f" });
    await bridge.settled(mem.conversations[0].sessionId!);
    await bridge.stop();
    assert.equal(mem.runs.find((r) => r.id === out.run_id)?.status, "succeeded");
    assert.equal(await readFile(path.join(dir, "notes.txt"), "utf8"), "Acme : Léa Martin");
    await assert.rejects(readFile(outside, "utf8"), "rien n'est écrit hors du dossier de l'agent");
    const refused = mem.events.find((e) => e.kind === "tool_result" && e.payload.tool === "Write" && e.payload.ok === false);
    assert.match(String(refused?.payload.preview), /Hors de ton dossier de travail/);
  });

  it("un arrêt du backend pendant un outil : au redémarrage, le run reprend sa session et finit", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "founderos-harness-restart-"));
    let started!: () => void;
    const toolStarted = new Promise<void>((r) => { started = r; });
    // Premier processus : l'outil ne rend jamais la main (le backend s'arrête pendant).
    const kit: Kit = {
      agentName: "Hôte", isOrchestrator: false, skills: [],
      legacy: {
        defs: [{ name: "web_search", description: "Search the web.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }],
        run: async () => { started(); return await new Promise<string>(() => {}); },
      },
    };
    const mem = memoryStore({ agents: [AGENT], conversations: [{ id: "conv-r", agentId: AGENT.id }], messages: [{ conversationId: "conv-r", role: "user", content: "Lance la veille." }] });
    llm.responder = (body) => (JSON.stringify(body.messages).includes("Le service a redémarré")
      ? { text: "Je reprends : la recherche a été interrompue, je vérifie avant de la relancer." }
      : undefined);
    llm.script = [
      { tools: [{ id: "r0", name: "open_lot", args: { lot: "web" } }] },
      { tools: [{ id: "r1", name: "web", args: { action: "search", query: "Acme" } }] },
    ];
    const first = await createHarness({ dataDir: dir });
    const a = wire(first, mem, kit);
    const out = await startChatTurn(a.deps, { agent: AGENT, conversationId: "conv-r" });
    await toolStarted;
    // L'arrêt du backend : le pont d'abord (rien n'est clos), puis l'hôte.
    await a.bridge.stop();
    await first.close();
    assert.equal(mem.runs.find((r) => r.id === out.run_id)?.status, "running");

    // Second processus, même dossier de données : le run encore « running » reprend sa session.
    const second = await createHarness({ dataDir: dir });
    try {
      const b = wire(second, mem, kit);
      await until(() => mem.runs.find((r) => r.id === out.run_id)?.status !== "running", 30_000);
      await b.bridge.stop();
      const run = mem.runs.find((r) => r.id === out.run_id)!;
      assert.equal(run.status, "succeeded", String(run.error_message ?? ""));
      assert.match(String(run.final_output), /Je reprends/);
      const resumed = llm.requests.find((r) => JSON.stringify(r.messages).includes("Le service a redémarré"))!;
      assert.ok(resumed, "la session reprise a reçu la consigne de reprise");
      assert.ok(RESTART_TEXT.includes("vérifie avant de la relancer"));
      // L'historique d'avant l'arrêt est là : la demande et l'appel interrompu.
      assert.match(JSON.stringify(resumed.messages), /Lance la veille/);
    } finally {
      await second.close();
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("les places du moteur sont rendues à la fin des sessions", async () => {
    await until(() => engineLoad().running === 0 || host.sessions.size > 0, 15_000);
    assert.equal(engineLoad().waiting, 0);
  });
});
