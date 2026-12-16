// La traduction API Messages (Anthropic) ↔ chat/completions (OpenAI) de la
// passerelle des modèles : requêtes, réponses entières, flux et erreurs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  anthropicError, errorMessage, fromOpenAICompletion, OpenAIStreamTranslator, parseArgs, sseData,
  toOpenAIChat, toOpenAIMessages, usageFromAnthropic, usageFromOpenAI, type AnthropicRequest,
} from "./anthropic-openai.ts";

/** Les événements Anthropic écrits par le traducteur, décodés. */
const events = (chunks: string[]) => chunks.map((c) => JSON.parse(c.split("\n").find((l) => l.startsWith("data:"))!.slice(5)));

describe("requête Anthropic → OpenAI", () => {
  const req: AnthropicRequest = {
    model: "founderos-main",
    max_tokens: 32_000,
    stream: true,
    system: [{ type: "text", text: "Tu es Ops." }, { type: "text", text: "  " }],
    tools: [
      { name: "grep", description: "Chercher.", input_schema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { pattern: { type: "string" } } } },
      { name: "web_search", type: "web_search_20250305" } as never,
    ],
    tool_choice: { type: "any" },
    messages: [
      { role: "user", content: "Bonjour" },
      { role: "system", content: [{ type: "text", text: "Contexte : lundi." }] } as never,
      { role: "assistant", content: [{ type: "text", text: "Je cherche." }, { type: "tool_use", id: "t1", name: "grep", input: { pattern: "Acme" } }] },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "rien" }], is_error: true },
          { type: "text", text: "Et l'image ?" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "AAA" } },
        ],
      },
    ],
  };

  it("système en tête, rappel système fusionné au message voisin, résultats d'outil juste après l'appel", () => {
    const msgs = toOpenAIMessages(req);
    assert.deepEqual(msgs.map((m) => m.role), ["system", "user", "assistant", "tool", "user"]);
    assert.equal(msgs[0].content, "Tu es Ops.");
    assert.match(String(msgs[1].content), /^Bonjour\n\n<system-reminder>\nContexte : lundi\.\n<\/system-reminder>$/);
    assert.deepEqual(msgs[2].tool_calls, [{ id: "t1", type: "function", function: { name: "grep", arguments: "{\"pattern\":\"Acme\"}" } }]);
    assert.equal(msgs[3].tool_call_id, "t1");
    assert.equal(msgs[3].content, "ERROR: rien");
    assert.deepEqual(msgs[4].content, [{ type: "text", text: "Et l'image ?" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAA" } }]);
  });

  it("outils sans les outils serveur ni $schema, choix d'outil, plafond de sortie, flux avec consommation", () => {
    const body = toOpenAIChat(req, { model: "gpt-5-mini", maxTokens: 16_000 });
    const tools = body.tools as Array<{ function: { name: string; parameters: Record<string, unknown> } }>;
    assert.deepEqual(tools.map((t) => t.function.name), ["grep"]);
    assert.equal(tools[0].function.parameters.$schema, undefined);
    assert.equal(body.tool_choice, "required");
    assert.equal(body.max_tokens, 16_000);
    assert.deepEqual(body.stream_options, { include_usage: true });
  });
});

describe("réponse OpenAI → Anthropic", () => {
  it("une réponse entière : texte, appel d'outil (renommé), raison d'arrêt, consommation hors cache", () => {
    const { message, usage } = fromOpenAICompletion({
      id: "c1",
      choices: [{ finish_reason: "tool_calls", message: { content: "Je regarde.", tool_calls: [{ id: "x1", function: { name: "grep", arguments: "{\"pattern\":\"a\"}" } }] } }],
      usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 60 } },
    }, "founderos-main", (n) => (n === "grep" ? "mcp__founderos__grep" : n));
    const content = message.content as Array<Record<string, unknown>>;
    assert.deepEqual(content[1], { type: "tool_use", id: "x1", name: "mcp__founderos__grep", input: { pattern: "a" } });
    assert.equal(message.stop_reason, "tool_use");
    assert.deepEqual(message.usage, { input_tokens: 40, output_tokens: 10, cache_read_input_tokens: 60, cache_creation_input_tokens: 0 });
    assert.equal(usage.input, 100);
  });

  it("un flux : le texte au fil de l'eau, les appels entrelacés rendus entiers et dans l'ordre", () => {
    const t = new OpenAIStreamTranslator("founderos-main", (n) => `mcp__founderos__${n}`);
    const out = [
      ...t.push({ choices: [{ delta: { content: "Bon" } }] }),
      ...t.push({ choices: [{ delta: { content: "jour" } }] }),
      ...t.push({ choices: [{ delta: { tool_calls: [{ index: 1, id: "b", function: { name: "web", arguments: "{\"q\":" } }] } }] }),
      ...t.push({ choices: [{ delta: { tool_calls: [{ index: 0, id: "a", function: { name: "grep", arguments: "{\"pattern\":\"x\"}" } }] } }] }),
      ...t.push({ choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: "\"y\"}" } }] }, finish_reason: "tool_calls" }] }),
      ...t.push({ choices: [], usage: { prompt_tokens: 50, completion_tokens: 5, cost: 0.002 } }),
      ...t.end(),
    ];
    const ev = events(out);
    assert.equal(ev[0].type, "message_start");
    const texts = ev.filter((e) => e.delta?.type === "text_delta").map((e) => e.delta.text);
    assert.deepEqual(texts, ["Bon", "jour"]);
    const starts = ev.filter((e) => e.type === "content_block_start" && e.content_block.type === "tool_use");
    assert.deepEqual(starts.map((e) => [e.content_block.id, e.content_block.name]), [["a", "mcp__founderos__grep"], ["b", "mcp__founderos__web"]]);
    const args = ev.filter((e) => e.delta?.type === "input_json_delta").map((e) => JSON.parse(e.delta.partial_json));
    assert.deepEqual(args, [{ pattern: "x" }, { q: "y" }]);
    const delta = ev.find((e) => e.type === "message_delta");
    assert.equal(delta.delta.stop_reason, "tool_use");
    assert.equal(delta.usage.output_tokens, 5);
    assert.equal(ev.at(-1).type, "message_stop");
    assert.equal(t.usage.costUsd, 0.002);
  });

  it("un flux vide garde un bloc de texte ; une sortie coupée finit en max_tokens", () => {
    const t = new OpenAIStreamTranslator("m");
    const ev = events([...t.push({ choices: [{ delta: {}, finish_reason: "length" }] }), ...t.end()]);
    assert.ok(ev.some((e) => e.type === "content_block_start" && e.content_block.type === "text"));
    assert.equal(ev.find((e) => e.type === "message_delta").delta.stop_reason, "max_tokens");
  });

  it("les données SSE, coupées n'importe où, jusqu'à [DONE]", async () => {
    const raw = "data: {\"a\":1}\n\ndata: {\"b\"" + ":2}\r\n\r\ndata: [DONE]\n\ndata: {\"c\":3}\n\n";
    const enc = new TextEncoder();
    async function* body() { for (let i = 0; i < raw.length; i += 7) yield enc.encode(raw.slice(i, i + 7)); }
    const got: unknown[] = [];
    for await (const d of sseData(body())) got.push(d);
    assert.deepEqual(got, [{ a: 1 }, { b: 2 }]);
  });
});

describe("consommation, arguments et erreurs", () => {
  it("la consommation des deux formats, cache compris", () => {
    assert.deepEqual(usageFromOpenAI({ prompt_tokens: 10, completion_tokens: 2, prompt_tokens_details: { cache_write_tokens: 4 } }), { input: 10, output: 2, cached: 0, cacheWrite: 4, costUsd: null });
    assert.deepEqual(usageFromAnthropic({ input_tokens: 5, cache_read_input_tokens: 80, cache_creation_input_tokens: 15, output_tokens: 3 }), { input: 100, output: 3, cached: 80, cacheWrite: 15, costUsd: null });
  });
  it("des arguments abîmés restent un objet", () => {
    assert.deepEqual(parseArgs("{\"a\":1}"), { a: 1 });
    assert.deepEqual(parseArgs("voici {\"a\":2} fin"), { a: 2 });
    assert.deepEqual(parseArgs(""), {});
    assert.deepEqual(parseArgs("[1]"), { value: [1] });
    assert.deepEqual(parseArgs("pas du json"), { _raw: "pas du json" });
  });
  it("une erreur du fournisseur au format Anthropic (Claude Code relance 429 et 5xx)", () => {
    const type = (status: number) => (anthropicError(status, "x").body.error as { type: string }).type;
    assert.equal(type(429), "rate_limit_error");
    assert.equal(type(503), "api_error");
    assert.equal(type(400), "invalid_request_error");
    assert.equal(errorMessage("{\"error\":{\"message\":\"model not found\"}}"), "model not found");
    assert.equal(errorMessage("  Bad Gateway "), "Bad Gateway");
  });
});
