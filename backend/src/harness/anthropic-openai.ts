// La traduction entre l'API Messages d'Anthropic (ce que parle Claude Code,
// donc le Claude Agent SDK) et l'API chat/completions d'OpenAI (ce que parlent
// les connexions de FounderOS : OpenRouter, Azure, Runware, connecteurs AI Ops,
// serveurs GPU). Fonctions pures, sans réseau : la passerelle (llm-gateway.ts)
// s'en sert dans les deux sens.
//
//   requête   system, messages (texte, images, tool_use, tool_result), outils,
//             tool_choice, plafond de sortie → corps chat/completions
//   réponse   flux SSE d'OpenAI → événements SSE d'Anthropic (message_start,
//             content_block_*, message_delta, message_stop) ; réponse entière
//             → message Anthropic ; erreur → erreur Anthropic
//
// Ce qui ne passe pas : la réflexion (thinking) et ses signatures, que les
// modèles OpenAI ne relisent pas ; les points de cache (cache_control), que
// les dialectes de llm-upstream.ts reposent eux-mêmes quand le modèle en veut.

/** Un bloc de contenu Anthropic, tel que Claude Code l'envoie. */
export type AnthropicBlock = { type: string } & Record<string, any>;
export interface AnthropicMessage {
  role: "user" | "assistant" | "system";
  content: string | AnthropicBlock[];
}
export interface AnthropicTool {
  name: string;
  description?: string;
  input_schema?: Record<string, unknown>;
  type?: string;
}
export interface AnthropicRequest {
  model: string;
  system?: string | AnthropicBlock[];
  messages: AnthropicMessage[];
  tools?: AnthropicTool[];
  tool_choice?: { type: "auto" | "any" | "tool" | "none"; name?: string };
  max_tokens?: number;
  stream?: boolean;
  temperature?: number;
  stop_sequences?: string[];
  [k: string]: unknown;
}

/** La consommation d'une réponse, au format de FounderOS. */
export interface TurnUsage {
  /** Tokens d'entrée, cache compris. */
  input: number;
  output: number;
  /** Tokens d'entrée lus en cache. */
  cached: number;
  /** Tokens écrits en cache (Claude). */
  cacheWrite: number;
  /** Le coût facturé, quand le fournisseur le donne (OpenRouter). */
  costUsd: number | null;
}

export const emptyUsage = (): TurnUsage => ({ input: 0, output: 0, cached: 0, cacheWrite: 0, costUsd: null });

// ── La requête ───────────────────────────────────────────────────────────────

/** Le texte d'un system Anthropic (chaîne ou blocs). */
export function systemText(system: AnthropicRequest["system"]): string {
  if (!system) return "";
  if (typeof system === "string") return system;
  return system.filter((b) => b?.type === "text").map((b) => String(b.text ?? "")).filter((t) => t.trim()).join("\n\n");
}

const blocksOf = (content: AnthropicMessage["content"]): AnthropicBlock[] =>
  typeof content === "string" ? (content ? [{ type: "text", text: content }] : []) : Array.isArray(content) ? content : [];

/** Le texte d'un résultat d'outil (chaîne ou blocs ; une image devient une mention). */
export function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content.map((c: AnthropicBlock) => {
    if (c?.type === "text") return String(c.text ?? "");
    if (c?.type === "image") return "[image]";
    return c ? JSON.stringify(c) : "";
  }).filter(Boolean).join("\n");
}

type OpenAIPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type OpenAIMessage = Record<string, any>;

function imageUrl(b: AnthropicBlock): string | null {
  const s = b.source as Record<string, any> | undefined;
  if (!s) return null;
  if (s.type === "base64" && s.data) return `data:${s.media_type ?? "image/png"};base64,${s.data}`;
  if (s.type === "url" && s.url) return String(s.url);
  return null;
}

/** Des parties de contenu utilisateur (texte, images) ; une seule partie texte reste une chaîne. */
function userContent(parts: OpenAIPart[]): string | OpenAIPart[] {
  if (parts.every((p) => p.type === "text")) return parts.map((p) => (p as { text: string }).text).join("\n\n");
  return parts;
}

/** Fusionne deux contenus utilisateur (chaînes ou parties). */
function joinUser(a: string | OpenAIPart[], b: string | OpenAIPart[]): string | OpenAIPart[] {
  if (typeof a === "string" && typeof b === "string") return [a, b].filter((x) => x.trim()).join("\n\n");
  const toParts = (x: string | OpenAIPart[]): OpenAIPart[] => (typeof x === "string" ? (x.trim() ? [{ type: "text", text: x }] : []) : x);
  return [...toParts(a), ...toParts(b)];
}

/**
 * Les messages Anthropic en messages OpenAI.
 *   - un message système du milieu (Claude Code y met l'environnement, les
 *     rappels) rejoint le message utilisateur voisin, entre balises : bien des
 *     modèles refusent un « system » ailleurs qu'en tête ;
 *   - les tool_result d'un message utilisateur deviennent des messages « tool »,
 *     juste après l'appel ; le reste du message suit ;
 *   - deux messages utilisateur de suite sont fusionnés.
 */
export function toOpenAIMessages(req: AnthropicRequest): OpenAIMessage[] {
  const out: OpenAIMessage[] = [];
  const sys = systemText(req.system);
  if (sys) out.push({ role: "system", content: sys });
  const pushUser = (content: string | OpenAIPart[]) => {
    if ((typeof content === "string" && !content.trim()) || (Array.isArray(content) && !content.length)) return;
    const last = out[out.length - 1];
    if (last?.role === "user") last.content = joinUser(last.content, content);
    else out.push({ role: "user", content });
  };
  for (const m of req.messages ?? []) {
    const blocks = blocksOf(m.content);
    if (m.role === "system") {
      const text = blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("\n\n").trim();
      if (text) pushUser(`<system-reminder>\n${text}\n</system-reminder>`);
      continue;
    }
    if (m.role === "assistant") {
      const text = blocks.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("");
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({
        id: String(b.id), type: "function",
        function: { name: String(b.name), arguments: JSON.stringify(b.input ?? {}) },
      }));
      if (!text.trim() && !calls.length) continue;
      out.push({ role: "assistant", content: text.trim() ? text : null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    // Utilisateur : les résultats d'outil d'abord (ils suivent l'appel), puis le reste.
    for (const b of blocks.filter((x) => x.type === "tool_result")) {
      const text = toolResultText(b.content);
      out.push({ role: "tool", tool_call_id: String(b.tool_use_id), content: b.is_error && !text.startsWith("ERROR") ? `ERROR: ${text}` : text || "(vide)" });
    }
    const parts: OpenAIPart[] = [];
    for (const b of blocks) {
      if (b.type === "text" && String(b.text ?? "").trim()) parts.push({ type: "text", text: String(b.text) });
      else if (b.type === "image") {
        const url = imageUrl(b);
        if (url) parts.push({ type: "image_url", image_url: { url } });
      } else if (b.type === "document") {
        const s = b.source as Record<string, any> | undefined;
        if (s?.type === "text" && s.data) parts.push({ type: "text", text: String(s.data) });
      }
    }
    if (parts.length) pushUser(userContent(parts));
  }
  return out;
}

/** Les outils Anthropic en outils OpenAI (les outils serveur d'Anthropic, sans schéma, sont laissés). */
export function toOpenAITools(tools: AnthropicTool[] | undefined): OpenAIMessage[] {
  return (tools ?? [])
    .filter((t) => t && t.name && (!t.type || t.type === "custom"))
    .map((t) => {
      const { $schema: _s, ...parameters } = (t.input_schema ?? { type: "object", properties: {} }) as Record<string, unknown>;
      return { type: "function", function: { name: t.name, description: t.description ?? "", parameters } };
    });
}

/** Le corps chat/completions d'une requête Anthropic. */
export function toOpenAIChat(req: AnthropicRequest, opts: { model: string; maxTokens?: number }): Record<string, unknown> {
  const tools = toOpenAITools(req.tools);
  const body: Record<string, unknown> = { model: opts.model, messages: toOpenAIMessages(req) };
  if (tools.length) {
    body.tools = tools;
    const c = req.tool_choice;
    if (c?.type === "any") body.tool_choice = "required";
    else if (c?.type === "tool" && c.name) body.tool_choice = { type: "function", function: { name: c.name } };
    else if (c?.type === "none") body.tool_choice = "none";
  }
  const max = Math.min(Number(req.max_tokens) || 4096, opts.maxTokens ?? Number.POSITIVE_INFINITY);
  if (Number.isFinite(max) && max > 0) body.max_tokens = max;
  if (typeof req.temperature === "number") body.temperature = req.temperature;
  if (Array.isArray(req.stop_sequences) && req.stop_sequences.length) body.stop = req.stop_sequences.slice(0, 4);
  if (req.stream) {
    body.stream = true;
    body.stream_options = { include_usage: true };
  }
  return body;
}

// ── La consommation ──────────────────────────────────────────────────────────

/** La consommation d'une réponse OpenAI (`usage`), cache et coût OpenRouter compris. */
export function usageFromOpenAI(u: Record<string, any> | null | undefined, into: TurnUsage = emptyUsage()): TurnUsage {
  if (!u) return into;
  into.input = Number(u.prompt_tokens) || into.input;
  into.output = (Number(u.completion_tokens) || 0) || into.output;
  const cached = Number(u.prompt_tokens_details?.cached_tokens ?? u.cache_read_input_tokens) || 0;
  if (cached) into.cached = cached;
  const written = Number(u.prompt_tokens_details?.cache_write_tokens ?? u.cache_creation_input_tokens) || 0;
  if (written) into.cacheWrite = written;
  if (typeof u.cost === "number" && Number.isFinite(u.cost)) into.costUsd = u.cost;
  return into;
}

/** La consommation au format Anthropic (input_tokens = entrée hors cache). */
export function anthropicUsage(u: TurnUsage): Record<string, number> {
  return {
    input_tokens: Math.max(0, u.input - u.cached - u.cacheWrite),
    output_tokens: u.output,
    cache_read_input_tokens: u.cached,
    cache_creation_input_tokens: u.cacheWrite,
  };
}

/** La consommation d'une réponse Anthropic (message ou événements). */
export function usageFromAnthropic(u: Record<string, any> | null | undefined, into: TurnUsage = emptyUsage()): TurnUsage {
  if (!u) return into;
  const cached = Number(u.cache_read_input_tokens) || 0;
  const written = Number(u.cache_creation_input_tokens) || 0;
  if (u.input_tokens != null || cached || written) {
    const uncached = Number(u.input_tokens) || 0;
    if (uncached || cached || written) into.input = uncached + cached + written;
    if (cached) into.cached = cached;
    if (written) into.cacheWrite = written;
  }
  if (u.output_tokens != null) into.output = Number(u.output_tokens) || into.output;
  if (typeof u.cost === "number") into.costUsd = u.cost;
  return into;
}

const stopReason = (finish: string | null | undefined, hasTools: boolean): string => {
  if (hasTools) return "tool_use";
  switch (finish) {
    case "length": return "max_tokens";
    case "tool_calls":
    case "function_call": return "tool_use";
    default: return "end_turn";
  }
};

/** Une réponse entière d'OpenAI en message Anthropic. */
export function fromOpenAICompletion(json: Record<string, any>, model: string, rename: (name: string) => string = (n) => n): { message: Record<string, unknown>; usage: TurnUsage } {
  const choice = json.choices?.[0] ?? {};
  const msg = choice.message ?? {};
  const content: AnthropicBlock[] = [];
  const text = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((p: any) => p?.text ?? "").join("") : "";
  if (text) content.push({ type: "text", text });
  for (const c of (msg.tool_calls ?? []) as Array<Record<string, any>>) {
    content.push({ type: "tool_use", id: String(c.id || `toolu_${Math.random().toString(36).slice(2, 12)}`), name: rename(String(c.function?.name ?? "")), input: parseArgs(c.function?.arguments) });
  }
  if (!content.length) content.push({ type: "text", text: "" });
  const usage = usageFromOpenAI(json.usage);
  return {
    message: {
      id: String(json.id ?? `msg_${Date.now().toString(36)}`), type: "message", role: "assistant", model,
      content, stop_reason: stopReason(choice.finish_reason, content.some((b) => b.type === "tool_use")), stop_sequence: null,
      usage: anthropicUsage(usage),
    },
    usage,
  };
}

/** Les arguments d'un appel d'outil : un objet, même quand le modèle rend un JSON abîmé. */
export function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  const s = String(raw ?? "").trim();
  if (!s) return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? v : { value: v };
  } catch {
    // Un JSON coupé ou entouré de texte : le plus grand objet lisible.
    const a = s.indexOf("{");
    const b = s.lastIndexOf("}");
    if (a >= 0 && b > a) {
      try { return JSON.parse(s.slice(a, b + 1)); } catch { /* repli ci-dessous */ }
    }
    return { _raw: s };
  }
}

// ── Le flux ──────────────────────────────────────────────────────────────────

/** Un événement SSE au format Anthropic. */
export const sseEvent = (e: Record<string, unknown>) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`;

/**
 * Le flux d'OpenAI retraduit, morceau par morceau. Le texte passe au fil de
 * l'eau (le texte en direct du front en dépend) ; les appels d'outils sont
 * rassemblés et rendus entiers à la fin : OpenAI peut entrelacer les morceaux
 * de plusieurs appels, Anthropic non.
 */
export class OpenAIStreamTranslator {
  readonly usage: TurnUsage = emptyUsage();
  private started = false;
  private index = 0;
  private textOpen = false;
  private finish: string | null = null;
  private calls = new Map<number, { id: string; name: string; args: string }>();
  private id = `msg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  /** `rename` : le nom d'outil rendu par le modèle → celui du client (noms courts de la passerelle). */
  constructor(private readonly model: string, private readonly rename: (name: string) => string = (n) => n) {}

  private start(out: string[]) {
    if (this.started) return;
    this.started = true;
    out.push(sseEvent({
      type: "message_start",
      message: { id: this.id, type: "message", role: "assistant", model: this.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } },
    }));
  }

  /** Un morceau du flux OpenAI (déjà décodé) → les événements Anthropic à écrire. */
  push(chunk: Record<string, any>): string[] {
    const out: string[] = [];
    this.start(out);
    if (chunk.usage) usageFromOpenAI(chunk.usage, this.usage);
    for (const choice of (chunk.choices ?? []) as Array<Record<string, any>>) {
      const d = choice.delta ?? {};
      const text = typeof d.content === "string" ? d.content : "";
      if (text) {
        if (!this.textOpen) {
          this.textOpen = true;
          out.push(sseEvent({ type: "content_block_start", index: this.index, content_block: { type: "text", text: "" } }));
        }
        out.push(sseEvent({ type: "content_block_delta", index: this.index, delta: { type: "text_delta", text } }));
      }
      for (const tc of (d.tool_calls ?? []) as Array<Record<string, any>>) {
        const i = Number(tc.index ?? this.calls.size);
        const cur = this.calls.get(i) ?? { id: "", name: "", args: "" };
        if (tc.id) cur.id = String(tc.id);
        if (tc.function?.name) cur.name += String(tc.function.name);
        if (tc.function?.arguments) cur.args += String(tc.function.arguments);
        this.calls.set(i, cur);
      }
      if (choice.finish_reason) this.finish = String(choice.finish_reason);
    }
    return out;
  }

  /** La fin du flux : les appels d'outils rassemblés, la raison d'arrêt, la consommation. */
  end(): string[] {
    const out: string[] = [];
    this.start(out);
    if (this.textOpen) {
      out.push(sseEvent({ type: "content_block_stop", index: this.index }));
      this.index++;
      this.textOpen = false;
    }
    const calls = [...this.calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c).filter((c) => c.name);
    for (const c of calls) {
      const id = c.id || `toolu_${Math.random().toString(36).slice(2, 14)}`;
      out.push(sseEvent({ type: "content_block_start", index: this.index, content_block: { type: "tool_use", id, name: this.rename(c.name), input: {} } }));
      out.push(sseEvent({ type: "content_block_delta", index: this.index, delta: { type: "input_json_delta", partial_json: JSON.stringify(parseArgs(c.args)) } }));
      out.push(sseEvent({ type: "content_block_stop", index: this.index }));
      this.index++;
    }
    // Rien du tout : un bloc de texte vide, pour que le tour ait un contenu.
    if (this.index === 0) {
      out.push(sseEvent({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }));
      out.push(sseEvent({ type: "content_block_stop", index: 0 }));
    }
    out.push(sseEvent({
      type: "message_delta",
      delta: { stop_reason: stopReason(this.finish, calls.length > 0), stop_sequence: null },
      usage: anthropicUsage(this.usage),
    }));
    out.push(sseEvent({ type: "message_stop" }));
    return out;
  }
}

/** Les « data: » d'un flux SSE (OpenAI ou Anthropic), décodés en JSON ; « [DONE] » termine. */
export async function* sseData(body: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>): AsyncGenerator<Record<string, any>> {
  const decoder = new TextDecoder();
  let buffer = "";
  const iterable = (Symbol.asyncIterator in (body as object)
    ? body
    : (async function* () {
      const reader = (body as ReadableStream<Uint8Array>).getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value) yield value;
      }
    })()) as AsyncIterable<Uint8Array>;
  for await (const chunk of iterable) {
    buffer += decoder.decode(chunk, { stream: true });
    let at: number;
    while ((at = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const raw = buffer.slice(0, at);
      buffer = buffer.slice(at).replace(/^\r?\n\r?\n/, "");
      const data = raw.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
      if (!data) continue;
      if (data === "[DONE]") return;
      try { yield JSON.parse(data); } catch { /* ligne illisible : ignorée */ }
    }
  }
  const rest = buffer.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
  if (rest && rest !== "[DONE]") {
    try { yield JSON.parse(rest); } catch { /* fin illisible */ }
  }
}

// ── Les erreurs ──────────────────────────────────────────────────────────────

/** Une erreur HTTP d'un fournisseur au format Anthropic (Claude Code relance seul 429 et 5xx). */
export function anthropicError(status: number, message: string): { status: number; body: Record<string, unknown> } {
  const type = status === 401 || status === 403 ? "authentication_error"
    : status === 404 ? "not_found_error"
    : status === 413 ? "request_too_large"
    : status === 429 ? "rate_limit_error"
    : status === 529 ? "overloaded_error"
    : status >= 500 ? "api_error"
    : "invalid_request_error";
  return { status, body: { type: "error", error: { type, message: message.slice(0, 2000) } } };
}

/** Le message d'erreur d'un corps de réponse (OpenAI, Anthropic, texte). */
export function errorMessage(raw: string): string {
  try {
    const j = JSON.parse(raw);
    const m = j?.error?.message ?? j?.message ?? j?.error;
    if (typeof m === "string" && m.trim()) return m;
  } catch { /* texte brut */ }
  return raw.trim().slice(0, 500) || "erreur du fournisseur";
}

/** Le poids d'une requête en tokens, à la louche (count_tokens). */
export const approxRequestTokens = (req: Record<string, unknown>) => Math.ceil(JSON.stringify(req ?? {}).length / 4);
