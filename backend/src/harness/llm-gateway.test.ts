// La passerelle des modèles (Claude Code → connexions de l'agent), sans Claude
// Code : des requêtes API Messages envoyées à la main, une fausse connexion
// compatible OpenAI et une fausse connexion Anthropic native.

import "../test-env.ts";

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import type { AgentConnection } from "./agent-profile.ts";
import type { AnthropicRequest } from "./anthropic-openai.ts";
import { VOLATILE_MARK } from "./cache.ts";
import {
  cleanRequest, isAnthropicNative, LIGHT_MODEL_ALIAS, MAIN_MODEL_ALIAS, shortToolNames, startLlmGateway,
  withShortNames, type GatewayBinding, type GatewayUsage, type LlmGateway,
} from "./llm-gateway.ts";
import { startFakeLlm, toolNames, type FakeLlm } from "./testing.ts";

const conn = (baseURL: string): AgentConnection => ({ baseURL, apiKey: "k", headers: {}, openrouter: false, source: "connector" });
const tool = (name: string) => ({ name, description: `${name} (Claude Code)`, input_schema: { type: "object", properties: {} } });

/** Les événements d'un flux SSE Anthropic. */
const sseEvents = (raw: string) => raw.split(/\n\n/).map((b) => b.split("\n").find((l) => l.startsWith("data:"))).filter(Boolean).map((l) => JSON.parse(l!.slice(5)));

describe("la passerelle des modèles", () => {
  let gw: LlmGateway;
  let llm: FakeLlm;
  let native: Server;
  let nativeUrl: string;
  const nativeBodies: Array<Record<string, any>> = [];
  const usages: GatewayUsage[] = [];
  const errors: Array<{ status: number; message: string }> = [];
  let visible: Set<string> | null = null;

  const binding = (over: Partial<GatewayBinding> = {}): GatewayBinding => ({
    connection: () => conn(llm.baseUrl),
    model: () => "m-std",
    lightModel: () => "m-light",
    mainMarker: "mcp__founderos__open_lot",
    visibleTools: () => visible,
    toolSchemas: () => new Map([["grep", { description: "Chercher dans la base.", input: { type: "object", properties: { pattern: { type: "string" } }, required: ["pattern"] } }]]),
    volatile: () => "<working_context>W</working_context>",
    onUsage: (u) => usages.push(u),
    onError: (status, message) => errors.push({ status, message }),
    ...over,
  });

  const send = (key: string, body: Partial<AnthropicRequest>, opts: { token?: string; path?: string } = {}) =>
    fetch(`${gw.baseUrl(key)}${opts.path ?? "/v1/messages"}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.token ?? gw.token}` },
      body: JSON.stringify(body),
    });

  const MAIN_TOOLS = [tool("mcp__founderos__grep"), tool("mcp__founderos__open_lot"), tool("mcp__founderos__web"), tool("Read"), tool("Agent")];

  before(async () => {
    llm = await startFakeLlm();
    gw = await startLlmGateway({ log: () => {} });
    // Une connexion Anthropic native : rend un appel d'outil sous son nom court.
    native = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        nativeBodies.push(JSON.parse(raw));
        res.setHeader("content-type", "text/event-stream");
        const ev = (e: Record<string, unknown>) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
        ev({ type: "message_start", message: { id: "m1", type: "message", role: "assistant", content: [], usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 0 } } });
        ev({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "n1", name: "grep", input: {} } });
        ev({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "{\"pattern\":\"a\"}" } });
        ev({ type: "content_block_stop", index: 0 });
        ev({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 7 } });
        ev({ type: "message_stop" });
        res.end();
      });
    });
    await new Promise<void>((r) => native.listen(0, "127.0.0.1", () => r()));
    nativeUrl = `http://127.0.0.1:${(native.address() as AddressInfo).port}/anthropic/v1`;
  });
  after(async () => {
    await gw?.close();
    await llm?.close();
    native?.closeAllConnections?.();
    await new Promise<void>((r) => native.close(() => r()));
  });
  beforeEach(() => {
    llm.requests.length = 0; llm.annex.length = 0; llm.script = [];
    usages.length = 0; errors.length = 0; nativeBodies.length = 0; visible = null;
  });

  it("refuse un mauvais jeton, une route ou une session inconnues ; count_tokens répond sans fournisseur", async () => {
    gw.bind("s0", binding());
    assert.equal((await send("s0", {}, { token: "faux" })).status, 401);
    assert.equal((await send("inconnue", { messages: [] })).status, 404);
    assert.equal((await send("s0", {}, { path: "/v1/autre" })).status, 404);
    const count = await send("s0", { messages: [{ role: "user", content: "x".repeat(400) }] }, { path: "/v1/messages/count_tokens" });
    assert.equal(count.status, 200);
    assert.ok(((await count.json()) as { input_tokens: number }).input_tokens >= 100);
    assert.equal(llm.requests.length + llm.annex.length, 0);
  });

  it("agent principal : lots filtrés, vrais schémas, noms courts, contexte épinglé en dernier ; l'appel revient sous son nom complet", async () => {
    gw.bind("s1", binding());
    visible = new Set(["grep", "open_lot", "Read", "Agent"]);
    llm.script = [{ tools: [{ id: "g1", name: "grep", args: { pattern: "Acme" } }] }];
    const res = await send("s1", {
      model: MAIN_MODEL_ALIAS, max_tokens: 4096, stream: true, tools: MAIN_TOOLS,
      messages: [
        { role: "user", content: "Cherche Acme." },
        { role: "assistant", content: [{ type: "tool_use", id: "o1", name: "mcp__founderos__open_lot", input: { lot: "web" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "o1", content: "ok" }] },
      ],
    });
    assert.equal(res.status, 200);
    const sent = llm.requests[0];
    assert.equal(sent.model, "m-std");
    assert.deepEqual(toolNames(sent), ["Agent", "Read", "grep", "open_lot"], "web est d'un lot fermé");
    const grep = (sent.tools as Array<{ function: { name: string; description: string; parameters: { required?: string[] } } }>).find((t) => t.function.name === "grep")!;
    assert.equal(grep.function.description, "Chercher dans la base.");
    assert.deepEqual(grep.function.parameters.required, ["pattern"]);
    // L'historique aussi parle en noms courts.
    assert.equal(sent.messages.find((m: { role: string }) => m.role === "assistant").tool_calls[0].function.name, "open_lot");
    assert.match(String(sent.messages.at(-1).content), new RegExp(`${VOLATILE_MARK}\\n<working_context>W</working_context>$`));
    // La réponse : le nom complet, que Claude Code connaît.
    const ev = sseEvents(await res.text());
    const start = ev.find((e) => e.type === "content_block_start" && e.content_block.type === "tool_use");
    assert.equal(start.content_block.name, "mcp__founderos__grep");
    assert.equal(usages.length, 1);
    assert.equal(usages[0].main, true);
    assert.equal(usages[0].model, "m-std");
    assert.ok(usages[0].costUsd > 0, "coût compté au prix de repli");
  });

  it("un appel à un outil d'un lot fermé revient aussi sous son nom complet (FounderOS répond que le lot est fermé)", async () => {
    gw.bind("s2", binding());
    visible = new Set(["open_lot"]);
    llm.script = [{ tools: [{ id: "w1", name: "web", args: { action: "search" } }] }];
    const res = await send("s2", { model: MAIN_MODEL_ALIAS, stream: true, tools: MAIN_TOOLS, messages: [{ role: "user", content: "x" }] });
    const ev = sseEvents(await res.text());
    assert.equal(ev.find((e) => e.content_block?.type === "tool_use").content_block.name, "mcp__founderos__web");
  });

  it("spécialiste (sans open_lot) : pas de filtre ni de contexte épinglé ; appel de fond : le palier léger", async () => {
    gw.bind("s3", binding());
    visible = new Set(["open_lot"]);
    llm.script = [{ text: "ok" }];
    await (await send("s3", { model: MAIN_MODEL_ALIAS, stream: true, tools: [tool("mcp__founderos__grep"), tool("mcp__founderos__web")], messages: [{ role: "user", content: "x" }] })).text();
    assert.deepEqual(toolNames(llm.requests[0]), ["grep", "web"]);
    assert.doesNotMatch(JSON.stringify(llm.requests[0].messages), /working_context/);
    assert.equal(usages[0].main, false);
    const titled = await send("s3", { model: LIGHT_MODEL_ALIAS, messages: [{ role: "user", content: "Un titre ?" }] });
    assert.equal(titled.status, 200, await titled.clone().text());
    await titled.json();
    assert.equal(llm.annex[0].model, "m-light");
    assert.equal(usages[1].light, true);
  });

  it("une erreur du fournisseur revient au format Anthropic et est signalée", async () => {
    gw.bind("s4", binding());
    llm.script = [{ status: 400, error: "model not found" }];
    const res = await send("s4", { model: MAIN_MODEL_ALIAS, stream: true, tools: MAIN_TOOLS, messages: [{ role: "user", content: "x" }] });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { type: "error", error: { type: "invalid_request_error", message: "model not found" } });
    assert.deepEqual(errors, [{ status: 400, message: "model not found" }]);
  });

  it("connexion Anthropic native : la requête passe telle quelle (noms courts), le flux revient renommé et compté", async () => {
    gw.bind("s5", binding({ connection: () => conn(nativeUrl), model: () => "claude-opus-5-5" }));
    const res = await send("s5", { model: MAIN_MODEL_ALIAS, stream: true, tools: MAIN_TOOLS, messages: [{ role: "user", content: "x" }] });
    assert.equal(res.status, 200);
    assert.equal(nativeBodies[0].model, "claude-opus-5-5");
    assert.ok(nativeBodies[0].tools.some((t: { name: string }) => t.name === "grep"));
    const ev = sseEvents(await res.text());
    assert.equal(ev.find((e) => e.type === "content_block_start").content_block.name, "mcp__founderos__grep");
    assert.deepEqual({ input: usages[0].input, cached: usages[0].cached, output: usages[0].output }, { input: 100, cached: 90, output: 7 });
  });
});

describe("la requête de Claude Code, préparée", () => {
  it("isAnthropicNative : un modèle Claude sur une adresse Anthropic seulement", () => {
    assert.equal(isAnthropicNative(conn("https://api.anthropic.com"), "claude-opus-5-5"), true);
    assert.equal(isAnthropicNative(conn("https://openrouter.ai/api/v1"), "anthropic/claude-opus-5.5"), false);
    assert.equal(isAnthropicNative(conn("https://api.anthropic.com"), "gpt-5"), false);
  });

  it("cleanRequest retire l'en-tête de facturation, la phrase du SDK et le bruit de l'environnement", () => {
    const out = cleanRequest({
      model: MAIN_MODEL_ALIAS,
      system: [
        { type: "text", text: "x-anthropic-billing-header: cc_version=1" },
        { type: "text", text: "You are a Claude agent, built on Anthropic's Claude Agent SDK." },
        { type: "text", text: "Tu es Ops." },
      ],
      messages: [{ role: "system", content: " - Primary working directory: /data/a\n - Platform: linux\n - OS Version: 6.1\nYou are powered by the model named X." } as never],
    });
    assert.deepEqual((out.system as unknown as Array<{ text: string }>).map((b) => b.text), ["Tu es Ops."]);
    assert.equal(out.messages![0].content, " - Primary working directory: /data/a");
  });

  it("noms courts : les outils MCP seulement, jamais sur un outil natif du même nom", () => {
    const map = shortToolNames({ tools: [tool("mcp__founderos__grep"), tool("mcp__founderos__read"), tool("Read"), tool("mcp__autre__web")] });
    assert.deepEqual([...map], [["grep", "mcp__founderos__grep"], ["web", "mcp__autre__web"]]);
    const req = withShortNames({
      model: MAIN_MODEL_ALIAS,
      tools: [tool("mcp__founderos__grep"), tool("Read")],
      messages: [{ role: "assistant", content: [{ type: "tool_use", id: "1", name: "mcp__founderos__grep", input: {} }] }],
    }, map);
    assert.deepEqual(req.tools!.map((t) => t.name), ["grep", "Read"]);
    assert.equal((req.messages![0].content as unknown as Array<{ name: string }>)[0].name, "grep");
  });
});
