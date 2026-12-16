// L'outillage par lots (toolkit/) : les outils regroupés, le
// contexte en deux temps, les lots ouverts un à un, les spécialistes.

import "../test-env.ts";

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { BUILTIN_CAPABILITIES } from "./agent-profile.ts";
import { sessionEngine } from "./agent-session.ts";
import { startBridge, type Bridge } from "./bridge.ts";
import { startChatTurn, type AgentSupport } from "./chat.ts";
import { createHarness, type Harness } from "./host.ts";
import type { HarnessAgent } from "./store.ts";
import { fakeSupport, memoryStore, startFakeLlm, systemOf, toolNames, type FakeLlm } from "./testing.ts";
import { buildKitTools, uncovered, type LegacyDef, type LegacyToolset } from "./toolkit/catalogue.ts";
import { buildContext, contextPage, newContextState, pinnedBlock, splitPieces } from "./toolkit/context.ts";
import type { Kit } from "./toolkit/mcp.ts";
import { fold, type IndexRow, type SearchIndex } from "./toolkit/grep.ts";

/** Un petit index en mémoire : un passage du contrat Acme, trouvé par n'importe lequel de ses mots. */
const CONTRACT: IndexRow = {
  id: "row-1", type: "documents", path: "documents/contrats/contrat-cadre-acme-2026", title: "Contrat cadre Acme 2026",
  content: "Article 4 : le délai de paiement des factures Acme est de 45 jours.", tags: [], meta: {}, grp: "doc:1",
  source_table: "rag_chunks", source_id: "chunk-1", score: 1, updated_at: "2026-11-21",
};
const fakeIndex: SearchIndex = {
  grep: async (p) => (p.regexes.some((r) => fold(CONTRACT.content).includes(r.replace(/^\\m/, ""))) ? [CONTRACT] : []),
  read: async (ids) => (ids.includes(CONTRACT.id) ? [CONTRACT] : []),
};

// ── Un ancien jeu d'outils factice ──

const def = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): LegacyDef => ({
  name, description, parameters: { type: "object", properties, required, additionalProperties: false },
});

const DEFS: LegacyDef[] = [
  def("web_search", "Search the web. Returns results.", { query: { type: "string" }, max_results: { type: "number" } }, ["query"]),
  def("read_url", "Read a web page as markdown.", { url: { type: "string" } }, ["url"]),
  def("search_memory", "Search your memory.", { query: { type: "string" } }, ["query"]),
  def("search_knowledge", "Search the knowledge base.", { query: { type: "string" }, limit: { type: "number" } }, ["query"]),
  def("save_memory", "Save a memory.", { content: { type: "string" }, importance: { type: "number" } }, ["content"]),
  def("remember_preference", "Remember a preference.", { text: { type: "string" }, topic: { type: "string" } }, ["text"]),
  def("create_artifact", "Create an artifact document.", { title: { type: "string" }, content: { type: "string" } }, ["title"]),
  def("list_artifacts", "List artifacts.", { query: { type: "string" }, limit: { type: "number" } }),
  def("crm", "Read and write CRM records.", { action: { type: "string" }, record: { type: "object" } }, ["action"]),
  def("mcp_slack_post_message", "Post a message on Slack.", { channel: { type: "string" }, text: { type: "string" } }, ["channel", "text"]),
  def("tracker", "Work items tracker.", { action: { type: "string" } }, ["action"]),
  def("load_toolset", "Load a family."),
  def("brand_new_tool", "A tool nobody mapped yet."),
];

function fakeLegacy(results: Record<string, string> = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const legacy: LegacyToolset = {
    defs: DEFS,
    run: async (name, args) => {
      calls.push({ name, args });
      return results[name] ?? `ok ${name}`;
    },
  };
  return { legacy, calls };
}

describe("catalogue regroupé", () => {
  const { legacy, calls } = fakeLegacy();
  const tools = buildKitTools(legacy);
  const byName = new Map(tools.map((t) => [t.name, t]));
  beforeEach(() => { calls.length = 0; });

  it("un outil par famille, ses actions limitées à ce que l'agent a", () => {
    assert.deepEqual(tools.map((t) => t.name).sort(), ["apps", "document", "tracker", "web"]);
    const web = byName.get("web")!;
    assert.deepEqual((web.input as any).properties.action.enum, ["search", "read"]);
    assert.deepEqual((byName.get("document")!.input as any).properties.action.enum, ["create", "list"]);
    assert.match(web.description, /- search : Search the web\. Requis : query\./);
  });

  it("une action appelle l'ancien outil avec ses arguments ; un argument requis manquant est refusé", async () => {
    assert.equal(await byName.get("web")!.run({ action: "search", query: "acme" }), "ok web_search");
    assert.deepEqual(calls[0], { name: "web_search", args: { query: "acme" } });
    assert.match(await byName.get("web")!.run({ action: "read" }), /demande : url/);
    assert.match(await byName.get("web")!.run({ action: "fly" }), /inconnu/);
  });

  it("les applications passent par un seul outil : lister, décrire, appeler", async () => {
    const apps = byName.get("apps")!;
    const list = await apps.run({ action: "list" });
    assert.match(list, /crm/);
    assert.match(list, /mcp_slack_post_message/);
    assert.match(await apps.run({ action: "describe", app: "mcp_slack_post_message" }), /"channel"/);
    assert.match(await apps.run({ action: "call", app: "mcp_slack_post_message", params: { channel: "#ops" } }), /demande : text/);
    await apps.run({ action: "call", app: "mcp_slack_post_message", params: { channel: "#ops", text: "hello" } });
    assert.deepEqual(calls.at(-1), { name: "mcp_slack_post_message", args: { channel: "#ops", text: "hello" } });
  });

  it("un ancien outil qu'aucun outil ne sert est signalé ; les retirés ne le sont pas", () => {
    assert.deepEqual(uncovered(legacy), ["brand_new_tool"]);
  });
});

describe("build_context et context_page", () => {
  const long = Array.from({ length: 30 }, (_, i) => `${i + 1}. Passage ${i + 1} : ${"détail ".repeat(60)}`).join("\n");

  it("découpe un résultat par entrées", () => {
    const parts = splitPieces("1. Un\n2. Deux\n\n3. Trois", 12);
    assert.ok(parts.length >= 2);
    assert.ok(parts.join("\n").includes("Trois"));
  });

  it("court : le texte directement, chaque morceau dans la balise de son type", async () => {
    const { legacy, calls } = fakeLegacy({ search_memory: "- Le client Acme préfère le vouvoiement.", search_knowledge: "No results found." });
    const state = newContextState();
    const out = await buildContext(legacy, state, { query: "Acme", types: ["memory", "documents"] });
    assert.match(out, /<memory id="c1" source="search_memory">\n- Le client Acme préfère le vouvoiement\.\n<\/memory>/);
    assert.match(out, /<documents count="0">rien trouvé<\/documents>/);
    // Seuls les arguments que l'ancien outil déclare lui sont passés.
    assert.deepEqual(calls.find((c) => c.name === "search_memory")?.args, { query: "Acme" });
  });

  it("long : un index, puis les morceaux à la demande, par page, et ceux qu'on garde", async () => {
    const { legacy } = fakeLegacy({ search_knowledge: long });
    const state = newContextState();
    const index = await buildContext(legacy, state, { query: "x", types: ["documents"] });
    assert.match(index, /<documents count="\d+">\n\[c1\] Passage 1/);
    // L'index n'est pas le texte : un titre par morceau.
    assert.ok(index.length < long.length / 2, `index de ${index.length} car.`);
    const page1 = contextPage(state, { type: "documents", page: 1 });
    assert.match(page1, /<documents id="c1" source="search_knowledge">/);
    assert.match(page1, /suite : context_page\(type="documents", page=2\)/);
    const one = contextPage(state, { ids: ["c2"], keep: ["c2"] });
    assert.match(one, /<documents id="c2"/);
    assert.match(one, /gardés : c2/);
    assert.match(pinnedBlock(state)!, /<working_context>[\s\S]*<documents id="c2"/);
    contextPage(state, { drop: ["c2"] });
    assert.equal(pinnedBlock(state), null);
  });

  it("un type inconnu ou absent chez l'agent est refusé avec la liste", async () => {
    const { legacy } = fakeLegacy();
    assert.match(await buildContext(legacy, newContextState(), { query: "x", types: ["team"] }), /indisponible.*team[\s\S]*Valeurs : memory, documents, artifacts/);
  });
});

// ── Dans le moteur (Claude Agent SDK) ──

const AGENT: HarnessAgent = { id: "agent-kit", name: "Kit", workspace_id: "ws", project_id: "pj", harness: "claude-sdk" };
const SYSTEM_BASE = "Tu es Kit, agent FounderOS.";

describe("l'outillage dans le moteur d'agents", () => {
  let llm: FakeLlm;
  let dir: string;
  let host: Harness;
  let bridge: Bridge;
  let mem: ReturnType<typeof memoryStore>;
  let agents: AgentSupport;
  const fake = fakeLegacy({ web_search: "1. Acme lève 10 M€ (lesechos.fr)", search_memory: "- Acme : contact Léa Martin." });
  const toolDef = (body: Record<string, any>, name: string) =>
    (body.tools as Array<{ function: { name: string; description: string; parameters: any } }>).find((t) => t.function.name === name)?.function;

  before(async () => {
    llm = await startFakeLlm();
    dir = await mkdtemp(path.join(os.tmpdir(), "founderos-kit-"));
    const kit: Kit = {
      agentName: AGENT.name, isOrchestrator: false, legacy: fake.legacy, search: fakeIndex,
      skills: [
        { slug: "veille-marche", name: "Veille marché", description: "Méthode de veille", category: "research", instructions: "Lis trois sources." },
        { slug: "charte-redaction", name: "Charte de rédaction", description: "Le ton maison", category: "writing", instructions: "Phrases courtes." },
      ],
    };
    agents = fakeSupport(llm.baseUrl, { name: AGENT.name, kit, system: `${SYSTEM_BASE}\n## Capacités\n${BUILTIN_CAPABILITIES}`, routes: { light: "m-light", standard: "m-std" } });
    host = await createHarness({ dataDir: dir });
    mem = memoryStore({ agents: [AGENT], conversations: [{ id: "conv", agentId: AGENT.id }], messages: [] });
    const sessions = sessionEngine(host, agents, () => bridge);
    bridge = startBridge(sessions.engine, mem.store, { liveIntervalMs: 10, cancelPollMs: 100 });
  });
  after(async () => {
    await bridge?.stop();
    await host?.close();
    await llm?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  beforeEach(() => { llm.requests.length = 0; llm.annex.length = 0; llm.responder = undefined; fake.calls.length = 0; });

  const turn = async (text: string) => {
    mem.messages.push({ conversationId: "conv", role: "user", content: text });
    const out = await startChatTurn({ harness: host, store: mem.store, bridge, agents }, { agent: AGENT, conversationId: "conv", model: null });
    await bridge.settled(mem.conversations[0].sessionId!);
    return out;
  };

  it("au départ, le noyau seul ; un lot ouvert montre ses outils, avec leur vrai schéma, puis s'en sert", async () => {
    llm.script = [
      { tools: [{ id: "o1", name: "open_lot", args: { lot: "web" } }] },
      { tools: [{ id: "w1", name: "web", args: { action: "search", query: "Acme levée" } }] },
      { text: "Acme a levé 10 M€." },
    ];
    await turn("Que sait-on de la levée d'Acme ?");
    const [first, second] = llm.requests;
    assert.deepEqual(toolNames(first), ["Agent", "build_context", "context_page", "grep", "open_lot", "question", "read_tool_output", "remember", "skill", "todowrite"]);
    // Le grep proposé est celui de la base (pattern, types…), pas celui des fichiers de Claude Code.
    const grepDef = toolDef(first, "grep")!;
    assert.deepEqual(grepDef.parameters.required, ["pattern"]);
    assert.ok(grepDef.parameters.properties.types);
    assert.ok(toolNames(second).includes("web"), toolNames(second).join(", "));
    assert.ok(!toolNames(second).includes("Read"), "le lot fichiers reste fermé");
    assert.deepEqual(toolDef(second, "web")!.parameters.properties.action.enum, ["search", "read"]);
    assert.deepEqual(fake.calls, [{ name: "web_search", args: { query: "Acme levée" } }]);
    // L'outil Agent décrit les spécialistes de l'agent, en français.
    assert.match(toolDef(first, "Agent")!.description, /Spécialistes :[\s\S]*chercheur/);
    // Le prompt décrit les lots à la place de l'ancien texte de capacités ; les skills sont dans l'outil skill.
    const system = systemOf(first);
    assert.match(system, /open_lot : ouvrir un lot d'outils/);
    assert.match(system, /cherche D'ABORD avec grep/);
    assert.doesNotMatch(system, /webfetch, websearch : lire une page web/);
    assert.doesNotMatch(system, /You are a Claude agent|Claude Code/);
    assert.match(toolDef(first, "skill")!.description, /veille-marche : Méthode de veille/);
  });

  it("un lot ouvert le reste : un autre lot ajoute ses outils sans retirer les premiers (le cache tient)", async () => {
    llm.script = [
      { tools: [{ id: "o2", name: "open_lot", args: { lot: "livrables" } }] },
      { text: "Prêt." },
    ];
    await turn("Prépare un document.");
    const names = toolNames(llm.requests[1]);
    assert.ok(names.includes("document"));
    assert.ok(names.includes("web"), "le lot web, ouvert au tour d'avant, reste ouvert");
    assert.ok(toolNames(llm.requests[0]).every((n) => names.includes(n)));
  });

  it("HARNESS_STICKY_LOTS=0 : ouvrir un autre lot ferme le premier, comme avant", async () => {
    process.env.HARNESS_STICKY_LOTS = "0";
    try {
      llm.script = [
        { tools: [{ id: "o3", name: "open_lot", args: { lot: "livrables" } }] },
        { text: "Prêt." },
      ];
      await turn("Prépare un autre document.");
      const names = toolNames(llm.requests[1]);
      assert.ok(names.includes("document"));
      assert.ok(!names.includes("web"));
    } finally {
      delete process.env.HARNESS_STICKY_LOTS;
    }
  });

  it("un outil d'un lot fermé n'est pas exécuté, même appelé", async () => {
    process.env.HARNESS_STICKY_LOTS = "0";
    try {
      llm.script = [
        { tools: [{ id: "o4", name: "open_lot", args: { lot: "livrables" } }] },
        { tools: [{ id: "w4", name: "web", args: { action: "search", query: "x" } }] },
        { text: "Bon." },
      ];
      await turn("Cherche x.");
      assert.deepEqual(fake.calls, []);
      assert.match(JSON.stringify(llm.requests[2].messages), /n'est pas ouvert/);
    } finally {
      delete process.env.HARNESS_STICKY_LOTS;
    }
  });

  it("grep d'abord, puis build_context(from) relit la source trouvée, avec son type et son chemin", async () => {
    llm.script = [
      { tools: [{ id: "gr1", name: "grep", args: { pattern: "délai paiement Acme" } }] },
      { tools: [{ id: "bc1", name: "build_context", args: { from: ["g1"] } }] },
      { text: "45 jours." },
    ];
    await turn("Quel est le délai de paiement d'Acme ?");
    const afterGrep = JSON.stringify(llm.requests[1].messages);
    assert.match(afterGrep, /<documents hit=\\"g1\\" path=\\"documents\/contrats\/contrat-cadre-acme-2026\\"/);
    assert.match(afterGrep, /1: Article 4 : le délai de paiement/);
    const afterRead = JSON.stringify(llm.requests[2].messages);
    assert.match(afterRead, /<documents id=\\"c\d+\\" source=\\"documents\/contrats\/contrat-cadre-acme-2026\\">/);
  });

  it("build_context rend le contexte balisé ; ce qu'on garde revient à chaque requête, en dernier", async () => {
    // Garde le morceau de mémoire que build_context vient de rendre, quel que soit son numéro.
    llm.responder = (body) => {
      const m = JSON.stringify(body.messages).match(/<memory id=\\"(c\d+)\\"/);
      return m && !JSON.stringify(body.messages).includes("gardés") ? { tools: [{ id: "p1", name: "context_page", args: { keep: [m[1]] } }] } : undefined;
    };
    llm.script = [
      { tools: [{ id: "b1", name: "build_context", args: { query: "Acme", types: ["memory"] } }] },
      { text: "Noté." },
    ];
    await turn("Qui est le contact chez Acme ?");
    const toolResult = JSON.stringify(llm.requests[1].messages);
    assert.match(toolResult, /<memory id=\\"c\d+\\" source=\\"search_memory\\">/);
    // Le contexte gardé arrive en DERNIER message, jamais dans le prompt système
    // (qui doit rester identique pour que le cache de l'historique serve).
    const last = (llm.requests[2].messages as Array<{ role: string; content: unknown }>).at(-1)!;
    assert.equal(last.role, "user");
    assert.match(JSON.stringify(last.content), /<working_context>[\s\S]*Léa Martin/);
    assert.doesNotMatch(systemOf(llm.requests[2]), /<working_context>/);
    assert.equal(systemOf(llm.requests[2]), systemOf(llm.requests[1]), "le prompt système ne bouge pas d'une étape à l'autre");
  });

  it("un spécialiste ne voit que ses instructions, ses outils et ses skills ; son travail compte dans le run", async () => {
    llm.responder = (body) => {
      const system = systemOf(body);
      if (!/Tu es un chercheur/.test(system)) return undefined;
      return JSON.stringify(body.messages).includes("Acme lève 10 M")
        ? { text: "Compte rendu : Acme a levé 10 M€." }
        : { tools: [{ id: "cw1", name: "web", args: { action: "search", query: "Acme" } }] };
    };
    llm.script = [
      { tools: [{ id: "s1", name: "Agent", args: { subagent_type: "chercheur", description: "Levée Acme", prompt: "Trouve le montant de la levée d'Acme." } }] },
      { text: "Acme a levé 10 M€." },
    ];
    const out = await turn("Lance une recherche sur Acme.");
    const child = llm.requests.find((b) => /Tu es un chercheur/.test(systemOf(b)));
    assert.ok(child, "le spécialiste a fait une requête");
    assert.deepEqual(toolNames(child!), ["build_context", "context_page", "grep", "skill", "todowrite", "web"]);
    const system = systemOf(child!);
    assert.doesNotMatch(system, /Tu es Kit, agent FounderOS/);
    assert.match(system, /veille-marche/);
    assert.doesNotMatch(system, /charte-redaction/);
    assert.deepEqual(fake.calls, [{ name: "web_search", args: { query: "Acme" } }]);
    // La timeline du run montre l'appel du spécialiste, marqué comme tel.
    assert.ok(mem.events.some((e) => e.runId === out.run_id && e.kind === "tool_call" && e.payload.tool === "web" && e.payload.subagent === true));
    // Le compte rendu revient à l'agent principal, qui conclut.
    assert.match(JSON.stringify(llm.requests.at(-1)!.messages), /Compte rendu : Acme a levé 10 M/);
    assert.equal(mem.runs.find((r) => r.id === out.run_id)?.final_output, "Acme a levé 10 M€.");
  });

  it("un spécialiste inconnu est refusé avec la liste", async () => {
    llm.script = [
      { tools: [{ id: "s2", name: "Agent", args: { subagent_type: "general-purpose", description: "x", prompt: "y" } }] },
      { text: "D'accord." },
    ];
    await turn("Délègue.");
    assert.match(JSON.stringify(llm.requests[1].messages), /Spécialiste inconnu : general-purpose/);
  });
});
