// La passerelle des modèles du harnais : un serveur HTTP local (127.0.0.1, port
// choisi par le système) au format de l'API Messages d'Anthropic, que vise le
// sous-processus Claude Code de chaque session (ANTHROPIC_BASE_URL).
//
// Chaque session a sa liaison (clé dans le chemin : /s/<clé>/v1/messages) : sa
// connexion (connecteur de l'agent, serveur GPU, connexion de la plateforme),
// ses modèles, et ce que faisaient les hooks d'OpenCode à chaque requête :
//   - le modèle du tour (palier, escalade), le palier léger pour les appels de
//     fond de Claude Code (alias « haiku ») ;
//   - les outils de l'agent principal : seulement le noyau et les lots ouverts,
//     avec leurs vrais schémas JSON (le serveur MCP les déclare souples) ;
//   - la purge des vieux résultats, le contexte épinglé en dernier ;
//   - la clé de cache de l'agent, la mesure du préfixe repris, l'effort de
//     raisonnement par palier ;
//   - la consommation de chaque réponse et son coût (llm_usage, plafond).
//
// La requête part ensuite telle quelle vers une connexion Anthropic native
// (api.anthropic.com, Claude sur Azure Foundry), ou traduite en
// chat/completions (anthropic-openai.ts) pour toutes les autres, avec les
// dialectes de llm-upstream.ts (replis OpenRouter, Azure, Runware, cache).

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { adaptChatBody, llmAuthHeaders, stripCacheControl } from "../edge/_shared/llm-upstream.ts";
import {
  OpenAIStreamTranslator, anthropicError, approxRequestTokens, emptyUsage, errorMessage, fromOpenAICompletion,
  sseData, sseEvent, toOpenAIChat, usageFromAnthropic,
  type AnthropicBlock, type AnthropicMessage, type AnthropicRequest, type TurnUsage,
} from "./anthropic-openai.ts";
import { acceptsCacheKey, isReasoningModel, requestCostUsd, VOLATILE_MARK } from "./cache.ts";
import { appendVolatile, bareToolName, measureContext, purgeOldResults, type ContextUsage, type PurgeState } from "./context-manager.ts";
import type { AgentConnection } from "./agent-profile.ts";

/** L'alias du modèle principal et celui du palier léger, tels que Claude Code les envoie. */
export const MAIN_MODEL_ALIAS = "founderos-main";
export const LIGHT_MODEL_ALIAS = "founderos-light";

// ── Les modèles retirés ─────────────────────────────────────────────────────
// Les modèles gratuits d'OpenRouter tournent vite : un identifiant d'hier peut
// répondre 404 « no longer available ». Un tel modèle est écarté une heure et
// la requête repart sur le suivant de la route (« a,b,c »), au lieu de finir
// le run sur « There's an issue with the selected model ».

const GONE_MS = 60 * 60 * 1000;
const goneModels = new Map<string, number>();

/** Une réponse qui dit que le modèle n'existe pas (ou plus) chez le fournisseur. */
export function isModelGone(status: number, text: string): boolean {
  if (status !== 404 && status !== 400 && status !== 410) return false;
  return /no longer available|no endpoints found|no provider serves|not a valid model|model[^.]{0,80}(not found|does not exist|not exist|unknown)|unknown model|invalid model|model_not_found/i.test(text);
}

export function markModelGone(model: string) { goneModels.set(model, Date.now()); }

/** La route sans ses modèles retirés (tous retirés : la route telle quelle). */
export function aliveModels(list: string[]): string[] {
  const now = Date.now();
  const kept = list.filter((m) => { const t = goneModels.get(m); return !t || now - t > GONE_MS; });
  return kept.length ? kept : list;
}

/** Pour les tests. */
export function resetGoneModels() { goneModels.clear(); }

/** Le plafond de sortie d'une requête traduite (les modèles ouverts en acceptent rarement plus). */
export const MAX_OUTPUT_TOKENS = 16_000;

/** Ce que la passerelle rend après chaque réponse. */
export interface GatewayUsage extends TurnUsage {
  model: string;
  provider: string;
  /** Le coût en dollars : celui du fournisseur, sinon le prix du modèle. */
  costUsd: number;
  /** Une requête de l'agent principal (pas d'un spécialiste ni de fond). */
  main: boolean;
  /** Un appel de fond de Claude Code (palier léger). */
  light: boolean;
}

/** La liaison d'une session. Les fonctions sont relues à chaque requête. */
export interface GatewayBinding {
  connection: () => AgentConnection;
  /** Le modèle du travail (« a,b,c » : avec ses replis OpenRouter). */
  model: () => string;
  /** Le modèle des appels de fond (titres, compaction). */
  lightModel: () => string;
  /** Le nom MCP de l'outil qui distingue l'agent principal (open_lot) ; absent : pas de filtre. */
  mainMarker?: string;
  /** Les outils visibles de l'agent principal (noms courts), ou null : tous. */
  visibleTools?: () => Set<string> | null;
  /** Les vrais schémas des outils (noms courts). */
  toolSchemas?: () => Map<string, { description: string; input: Record<string, unknown> }>;
  /** La description de l'outil Agent (les spécialistes de l'agent), ou null : celle de Claude Code. */
  agentToolDescription?: () => string | null;
  /** Le contexte de travail épinglé, ajouté en dernier à chaque requête principale. */
  volatile?: () => string | null;
  /** La purge des vieux résultats (agent principal). */
  purge?: { state: PurgeState; window: number; save: (callId: string, name: string, text: string) => Promise<string | null> };
  /** La clé de cache de l'agent (prompt_cache_key). */
  cacheKey?: () => string | null;
  /** L'effort de raisonnement du tour (modèles de raisonnement hors OpenRouter). */
  reasoningEffort?: () => string | null;
  /** La requête réellement envoyée (mesure du préfixe), pour l'agent principal. */
  onRequest?: (body: Record<string, any>) => void;
  onContext?: (usage: ContextUsage, purge: { purgedNow: number; gain: number }) => void;
  onUsage?: (usage: GatewayUsage) => void;
  /** Une erreur du fournisseur (après les relances de Claude Code, elle peut finir le run). */
  onError?: (status: number, message: string) => void;
}

export interface LlmGateway {
  readonly port: number;
  /** Le jeton que Claude Code envoie (ANTHROPIC_AUTH_TOKEN). */
  readonly token: string;
  /** L'URL de base d'une session (ANTHROPIC_BASE_URL). */
  baseUrl(key: string): string;
  bind(key: string, binding: GatewayBinding): void;
  unbind(key: string): void;
  close(): Promise<void>;
}

// ── Le nettoyage de la requête de Claude Code ────────────────────────────────

/** Lignes de l'environnement que Claude Code ajoute et qui n'ont rien à faire chez un agent FounderOS. */
const ENV_NOISE = /^\s*-\s*(Downloaded files|In `curl`|Is a git repository|Shell:|OS Version:|Platform:)/;

/**
 * Ce que Claude Code met pour lui et qu'un agent FounderOS n'a pas à voir :
 * l'en-tête de facturation et la phrase « You are a Claude agent » du système,
 * l'alias du modèle et quelques lignes de l'environnement. Le dossier de
 * travail reste : les outils de fichiers en ont besoin.
 */
export function cleanRequest(req: AnthropicRequest): AnthropicRequest {
  const system = Array.isArray(req.system)
    ? req.system.filter((b) => {
      const t = String(b?.text ?? "");
      return !t.startsWith("x-anthropic-billing-header") && !/^You are a Claude agent, built on Anthropic's Claude Agent SDK\.?$/.test(t.trim());
    })
    : req.system;
  const messages = (req.messages ?? []).map((m) => {
    if (m.role !== "system") return m;
    const clean = (t: string) => t.split("\n")
      .filter((l) => !ENV_NOISE.test(l) && !/^You are powered by the model /.test(l))
      .join("\n");
    if (typeof m.content === "string") return { ...m, content: clean(m.content) };
    return { ...m, content: (m.content ?? []).map((b) => (b?.type === "text" ? { ...b, text: clean(String(b.text ?? "")) } : b)) };
  });
  return { ...req, system, messages };
}

/** Les outils d'une requête : le filtre des lots et les vrais schémas. */
function shapeTools(req: AnthropicRequest, b: GatewayBinding, main: boolean): AnthropicRequest["tools"] {
  if (!Array.isArray(req.tools)) return req.tools;
  const visible = main ? b.visibleTools?.() ?? null : null;
  const schemas = b.toolSchemas?.() ?? null;
  const agentDesc = b.agentToolDescription?.() ?? null;
  return req.tools
    .filter((t) => t?.name !== "DeferredToolPlaceholder")
    .filter((t) => !visible || visible.has(bareToolName(t.name)))
    .map((t) => {
      const real = schemas?.get(bareToolName(t.name));
      if (real) return { ...t, description: real.description, input_schema: real.input };
      if ((t.name === "Agent" || t.name === "Task") && agentDesc) return { ...t, description: agentDesc };
      return t;
    });
}

// ── La connexion ─────────────────────────────────────────────────────────────

/** Une connexion qui parle l'API Messages d'Anthropic (la requête passe telle quelle). */
export function isAnthropicNative(conn: AgentConnection, model: string): boolean {
  if (!/claude|anthropic/i.test(model)) return false;
  try {
    const u = new URL(conn.baseURL);
    return u.host === "api.anthropic.com" || /\/anthropic(\/|$)/.test(u.pathname);
  } catch { return false; }
}

function messagesUrl(baseURL: string): string {
  const base = baseURL.replace(/\/+$/, "");
  return /\/v1$/.test(base) ? `${base}/messages` : `${base}/v1/messages`;
}

const providerOf = (conn: AgentConnection): string => {
  if (conn.openrouter) return "openrouter";
  try { return new URL(conn.baseURL).host; } catch { return conn.source; }
};

// ── Les noms courts ──────────────────────────────────────────────────────────

/**
 * Les outils MCP sous leur nom court pour le modèle (mcp__founderos__grep →
 * grep), celui que le prompt de l'agent cite ; court → complet. Un nom court
 * qui croiserait un outil natif garde son nom complet.
 */
export function shortToolNames(req: Pick<AnthropicRequest, "tools">): Map<string, string> {
  const names = (req.tools ?? []).map((t) => String(t?.name ?? ""));
  const taken = new Set(names.filter((n) => !n.startsWith("mcp__")).map((n) => n.toLowerCase()));
  const map = new Map<string, string>();
  for (const n of names) {
    if (!n.startsWith("mcp__")) continue;
    const short = bareToolName(n);
    if (short !== n && !taken.has(short.toLowerCase()) && !map.has(short)) map.set(short, n);
  }
  return map;
}

/** La requête avec les noms courts : la liste d'outils et les appels de l'historique. */
export function withShortNames(req: AnthropicRequest, map: Map<string, string>): AnthropicRequest {
  if (!map.size) return req;
  const full = new Map([...map].map(([short, long]) => [long, short]));
  const shorten = (name: string) => full.get(name) ?? (name.startsWith("mcp__") && map.has(bareToolName(name)) ? bareToolName(name) : name);
  return {
    ...req,
    tools: (req.tools ?? []).map((t) => (full.has(t.name) ? { ...t, name: full.get(t.name)! } : t)),
    messages: (req.messages ?? []).map((m) => {
      if (m.role !== "assistant" || !Array.isArray(m.content)) return m;
      return { ...m, content: m.content.map((b) => (b?.type === "tool_use" ? { ...b, name: shorten(String(b.name)) } : b)) };
    }),
  };
}

// ── Le serveur ───────────────────────────────────────────────────────────────

async function readJson(req: IncomingMessage): Promise<Record<string, any>> {
  let raw = "";
  for await (const c of req) raw += c;
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) { res.end(); return; }
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, message: string) {
  const e = anthropicError(status, message);
  sendJson(res, e.status, e.body);
}

export async function startLlmGateway(opts: { log?: (message: string) => void } = {}): Promise<LlmGateway> {
  const log = opts.log ?? ((m: string) => console.warn(`[harness/gateway] ${m}`));
  const token = randomBytes(24).toString("hex");
  const bindings = new Map<string, GatewayBinding>();

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const auth = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "") || String(req.headers["x-api-key"] ?? "");
    if (auth !== token) return sendError(res, 401, "jeton de la passerelle invalide");
    const m = /^\/s\/([^/]+)\/v1\/messages(\/count_tokens)?(?:\?.*)?$/.exec(req.url ?? "");
    if (!m || req.method !== "POST") return sendError(res, 404, `route inconnue : ${req.method} ${req.url}`);
    const binding = bindings.get(decodeURIComponent(m[1]));
    if (!binding) return sendError(res, 404, "session inconnue de la passerelle (terminée ?)");
    let body: AnthropicRequest;
    try { body = await readJson(req) as AnthropicRequest; } catch { return sendError(res, 400, "corps JSON illisible"); }
    if (m[2]) return sendJson(res, 200, { input_tokens: approxRequestTokens(body) });

    // Le client s'en va (interruption, fin de session) : la requête en amont aussi.
    const abort = new AbortController();
    res.on("close", () => { if (!res.writableFinished) abort.abort(); });
    try {
      await forward(binding, body, res, abort.signal);
    } catch (e) {
      if (abort.signal.aborted) { res.end(); return; }
      const msg = e instanceof Error ? e.message : String(e);
      log(`requête échouée : ${msg}`);
      binding.onError?.(502, msg);
      sendError(res, 502, msg);
    }
  };

  /** Une requête : préparée pour la session, envoyée, sa réponse relayée et comptée. */
  const forward = async (b: GatewayBinding, raw: AnthropicRequest, res: ServerResponse, signal: AbortSignal) => {
    const light = raw.model === LIGHT_MODEL_ALIAS || /haiku/i.test(String(raw.model ?? ""));
    const main = !light && !!b.mainMarker && (raw.tools ?? []).some((t) => t?.name === b.mainMarker);
    let req = cleanRequest(raw);
    // Les outils sous le nom que le prompt cite ; la réponse les rend sous leur nom complet.
    // Les noms viennent de tous les outils de la session, lots fermés compris : un appel à
    // un outil d'un lot fermé arrive à FounderOS, qui répond que le lot n'est pas ouvert.
    const names = shortToolNames(req);
    req = { ...req, tools: shapeTools(req, b, main) };
    req = withShortNames(req, names);
    const rename = (n: string) => names.get(n) ?? n;
    if (main) {
      let messages = req.messages;
      let purge = { purgedNow: 0, gain: 0 };
      if (b.purge) {
        const before = measureContext(req);
        const out = await purgeOldResults(messages, b.purge.state, { window: b.purge.window }, before.total, b.purge.save);
        messages = out.messages;
        purge = { purgedNow: out.purgedNow, gain: out.gain };
      }
      const pinned = b.volatile?.() ?? null;
      if (pinned) messages = appendVolatile(messages, pinned, VOLATILE_MARK);
      req = { ...req, messages };
      b.onContext?.(measureContext(req), purge);
    }
    const conn = b.connection();
    const model = light ? b.lightModel() : b.model();
    const usage = emptyUsage();
    const native = isAnthropicNative(conn, model);
    if (native) await forwardNative(b, conn, model, req, res, signal, usage, main, rename);
    else await forwardOpenAI(b, conn, model, req, res, signal, usage, main, rename);
    const primary = model.split(",")[0]!.trim();
    const cost = usage.costUsd ?? requestCostUsd(primary, usage, { custom: conn.source !== "platform" });
    b.onUsage?.({ ...usage, costUsd: cost, model: primary, provider: providerOf(conn), main, light });
  };

  /** Une connexion Anthropic native : la requête telle quelle, le flux relayé. */
  const forwardNative = async (
    b: GatewayBinding, conn: AgentConnection, model: string, req: AnthropicRequest,
    res: ServerResponse, signal: AbortSignal, usage: TurnUsage, main: boolean, rename: (name: string) => string,
  ) => {
    const url = messagesUrl(conn.baseURL);
    const body = { ...req, model: model.split(",")[0]!.trim() };
    if (main) b.onRequest?.(body);
    const host = (() => { try { return new URL(url).host; } catch { return ""; } })();
    const headers: Record<string, string> = {
      "content-type": "application/json", "anthropic-version": "2023-06-01", ...conn.headers,
      ...(conn.apiKey ? { "x-api-key": conn.apiKey } : {}),
    };
    // Les fonctions en bêta que Claude Code demande : seulement chez Anthropic.
    if (host === "api.anthropic.com") headers["anthropic-beta"] = "context-management-2025-06-27,effort-2025-11-24,interleaved-thinking-2025-05-14";
    else {
      delete (body as Record<string, unknown>).context_management;
    }
    const up = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
    if (!up.ok || !up.body) {
      const text = await up.text().catch(() => "");
      b.onError?.(up.status, errorMessage(text));
      return sendError(res, up.status || 502, errorMessage(text));
    }
    if (!req.stream) {
      const json = await up.json() as Record<string, any>;
      usageFromAnthropic(json.usage, usage);
      for (const c of (Array.isArray(json.content) ? json.content : []) as Array<Record<string, any>>) {
        if (c?.type === "tool_use") c.name = rename(String(c.name));
      }
      return sendJson(res, 200, json);
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    // Relayé événement par événement : la consommation est relevée, et le nom
    // d'un appel d'outil remis sous sa forme complète.
    const decoder = new TextDecoder();
    let buffer = "";
    const relay = (block: string) => {
      const line = block.split(/\r?\n/).find((l) => l.startsWith("data:"));
      if (line) {
        try {
          const ev = JSON.parse(line.slice(5).trim());
          if (ev.type === "message_start") usageFromAnthropic(ev.message?.usage, usage);
          else if (ev.type === "message_delta") usageFromAnthropic(ev.usage, usage);
          else if (ev.type === "content_block_start" && ev.content_block?.type === "tool_use") {
            const name = rename(String(ev.content_block.name));
            if (name !== ev.content_block.name) {
              ev.content_block.name = name;
              res.write(sseEvent(ev));
              return;
            }
          }
        } catch { /* événement illisible : relayé tel quel */ }
      }
      res.write(`${block}\n\n`);
    };
    for await (const chunk of up.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let at: number;
      while ((at = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at).replace(/^\r?\n\r?\n/, "");
        relay(block);
      }
    }
    if (buffer.trim()) relay(buffer);
    res.end();
  };

  /** Une connexion compatible OpenAI : la requête traduite, la réponse retraduite. */
  const forwardOpenAI = async (
    b: GatewayBinding, conn: AgentConnection, model: string, req: AnthropicRequest,
    res: ServerResponse, signal: AbortSignal, usage: TurnUsage, main: boolean, rename: (name: string) => string,
  ) => {
    const url = `${conn.baseURL.replace(/\/+$/, "")}/chat/completions`;
    // La route, sans les modèles retirés ; la connexion de la plateforme
    // (OpenRouter) garde toujours le routeur gratuit en dernier recours.
    let route = aliveModels(model.split(",").map((m) => m.trim()).filter(Boolean));
    if (conn.openrouter && conn.source === "platform" && !route.includes("openrouter/free")) route = [...route, "openrouter/free"];
    const auth = await llmAuthHeaders(url, conn.apiKey, { registered: conn.source !== "platform" });
    const headers = { "content-type": "application/json", ...conn.headers, ...auth };

    let up: Response;
    for (;;) {
      const current = route.join(",");
      let body = toOpenAIChat(req, { model: current, maxTokens: MAX_OUTPUT_TOKENS });
      const primary = route[0]!;
      const key = b.cacheKey?.() ?? null;
      if (key && acceptsCacheKey(conn.baseURL, primary)) body.prompt_cache_key = key;
      const effort = b.reasoningEffort?.() ?? null;
      if (effort && !conn.openrouter && isReasoningModel(primary)) body.reasoning_effort = effort;
      body = adaptChatBody(url, body);
      // Les replis d'une connexion OpenRouter derrière une autre adresse (proxy) :
      // le dialecte d'OpenRouter ne l'a pas reconnue, la liste est posée ici.
      if (conn.openrouter && route.length > 1 && body.models === undefined) { body.model = primary; body.models = route.slice(0, 3); }
      if (main) b.onRequest?.(body);
      up = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
      // Un point de cache refusé (un modèle de repli qui n'en veut pas) : une fois sans.
      if (up.status === 400 && stripCacheControl(body)) {
        await up.body?.cancel().catch(() => {});
        up = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal });
      }
      if (up.ok && up.body) break;
      const text = await up.text().catch(() => "");
      if (route.length > 1 && isModelGone(up.status, text)) {
        markModelGone(primary);
        log(`${primary} retiré chez le fournisseur (${up.status}) : repli sur ${route[1]}`);
        route = route.slice(1);
        continue;
      }
      b.onError?.(up.status, errorMessage(text));
      return sendError(res, up.status || 502, errorMessage(text));
    }
    if (!req.stream) {
      const json = await up.json() as Record<string, any>;
      const out = fromOpenAICompletion(json, req.model, rename);
      Object.assign(usage, out.usage);
      return sendJson(res, 200, out.message);
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const t = new OpenAIStreamTranslator(req.model, rename);
    for await (const chunk of sseData(up.body as unknown as AsyncIterable<Uint8Array>)) {
      for (const ev of t.push(chunk)) res.write(ev);
    }
    for (const ev of t.end()) res.write(ev);
    Object.assign(usage, t.usage);
    res.end();
  };

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch((e) => {
      log(`erreur interne : ${e instanceof Error ? e.message : String(e)}`);
      sendError(res, 500, "erreur interne de la passerelle");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  server.unref?.();

  return {
    port, token,
    baseUrl: (key) => `http://127.0.0.1:${port}/s/${encodeURIComponent(key)}`,
    bind: (key, binding) => { bindings.set(key, binding); },
    unbind: (key) => { bindings.delete(key); },
    close: async () => {
      bindings.clear();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Le texte des blocs d'un message (pour les tests et le pont). */
export const blocksText = (content: string | AnthropicBlock[]): string =>
  typeof content === "string" ? content : content.filter((b) => b.type === "text").map((b) => String(b.text ?? "")).join("");

export type { AnthropicMessage };
