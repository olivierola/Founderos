// Le modèle en réunion, appelé en direct (sans le harnais) : le « réflexe »
// doit commencer à répondre en moins d'une seconde, et les notes ne sont qu'un
// résumé. Même connexion que l'agent (son connecteur, son serveur, ou celle
// de la plateforme), même compte de consommation (llm_usage).
//
// Le modèle : la route `voice` de l'agent si elle existe, sinon `light`, sinon
// `standard` (0303). MEETING_REFLEX_MODEL l'impose pour toute l'installation.

import type { AgentConnection, AgentProfile } from "../harness/agent-profile.ts";
import { logLlmUsage } from "../edge/_shared/llm-tracking.ts";

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmTarget {
  connection: AgentConnection;
  model: string;
  /** OpenRouter : replis natifs (champ `models`). */
  fallbacks: string[];
  workspaceId: string | null;
  projectId: string | null;
  agentId: string;
  meetingId: string | null;
}

export type ModelUse = "reflex" | "notes" | "report";

/** « a,b,c » → le premier et ses replis. */
function split(value: string | undefined): string[] {
  return String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Le modèle d'un usage, d'après les routes de l'agent. */
export function targetFor(profile: Pick<AgentProfile, "connection" | "routes" | "agent">, use: ModelUse, meetingId: string | null): LlmTarget {
  const r = profile.routes;
  // L'imposé de l'installation ne vaut que sur la connexion de la plateforme :
  // le connecteur d'un agent ne connaît pas forcément ce modèle.
  const forced = profile.connection.source !== "platform" ? []
    : split(use === "reflex" ? process.env.MEETING_REFLEX_MODEL : use === "notes" ? process.env.MEETING_NOTES_MODEL : undefined);
  const chain = forced.length ? forced
    : use === "report" ? split(r.standard)
      : use === "reflex" ? split(r.voice || r.light || r.standard)
        : split(r.light || r.standard);
  const [model = "", ...fallbacks] = chain;
  return {
    connection: profile.connection,
    model,
    fallbacks: profile.connection.openrouter ? fallbacks.slice(0, 2) : [],
    workspaceId: profile.agent.workspace_id ?? null,
    projectId: profile.agent.project_id ?? null,
    agentId: profile.agent.id,
    meetingId,
  };
}

interface CallOpts {
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  json?: boolean;
}

function body(t: LlmTarget, messages: ChatMsg[], o: CallOpts, stream: boolean): Record<string, unknown> {
  const b: Record<string, unknown> = { model: t.model, messages, max_tokens: o.maxTokens, stream };
  // Un modèle de raisonnement n'accepte que la température par défaut.
  if (process.env.LLM_REASONING !== "1" && o.temperature != null) b.temperature = o.temperature;
  if (stream) b.stream_options = { include_usage: true };
  if (o.json) b.response_format = { type: "json_object" };
  if (t.fallbacks.length) b.models = [t.model, ...t.fallbacks];
  return b;
}

function headers(c: AgentConnection): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}),
    ...c.headers,
  };
}

function logUsage(t: LlmTarget, model: string, usage: { prompt_tokens?: number; completion_tokens?: number } | null, use: ModelUse) {
  // Les évaluations (reflex.eval.ts) tournent sans base : rien à compter.
  if (!usage || process.env.MEETING_NO_USAGE === "1") return;
  void logLlmUsage({
    workspace_id: t.workspaceId,
    project_id: t.projectId,
    provider: t.connection.source === "platform" ? (t.connection.openrouter ? "openrouter" : "platform") : t.connection.source,
    model: model || t.model,
    task: use === "report" ? "summary" : "chat",
    feature: "agent-meeting",
    custom: t.connection.source !== "platform",
    usage: { prompt_tokens: usage.prompt_tokens ?? 0, completion_tokens: usage.completion_tokens ?? 0 },
    metadata: { agent_id: t.agentId, meeting_id: t.meetingId, use },
  });
}

async function post(t: LlmTarget, payload: Record<string, unknown>, signal?: AbortSignal): Promise<Response> {
  if (!t.connection.baseURL || !t.model) throw new Error("aucun modèle configuré pour cet agent");
  const res = await fetch(`${t.connection.baseURL}/chat/completions`, {
    method: "POST", headers: headers(t.connection), body: JSON.stringify(payload), signal,
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`modèle ${t.model} : ${res.status}${detail ? ` ${detail}` : ""}`);
  }
  return res;
}

/** La réponse au fil de l'eau (morceaux de texte). La consommation est notée à la fin. */
export async function* streamChat(t: LlmTarget, messages: ChatMsg[], o: CallOpts, use: ModelUse): AsyncGenerator<string> {
  const res = await post(t, body(t, messages, o, true), o.signal);
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
  let model = t.model;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let evt: { model?: string; usage?: typeof usage; choices?: Array<{ delta?: { content?: string } }> };
        try { evt = JSON.parse(data); } catch { continue; }
        if (evt.model) model = evt.model;
        if (evt.usage) usage = evt.usage;
        const delta = evt.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      }
    }
  } finally {
    reader.releaseLock();
    if (o.signal?.aborted) res.body.cancel().catch(() => {});
    logUsage(t, model, usage, use);
  }
}

/** Une réponse entière (notes, compte rendu). */
export async function completeChat(t: LlmTarget, messages: ChatMsg[], o: CallOpts, use: ModelUse): Promise<string> {
  const res = await post(t, body(t, messages, o, false), o.signal);
  const data = await res.json() as { model?: string; usage?: { prompt_tokens?: number; completion_tokens?: number }; choices?: Array<{ message?: { content?: string } }> };
  logUsage(t, data.model ?? t.model, data.usage ?? null, use);
  return String(data.choices?.[0]?.message?.content ?? "");
}

/** Le premier objet JSON d'une réponse (un modèle l'entoure parfois de texte ou de ```). */
export function firstJson<T>(text: string): T | null {
  const s = String(text ?? "");
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === "\"") inStr = false;
      continue;
    }
    if (c === "\"") inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try { return JSON.parse(s.slice(start, i + 1)) as T; } catch { return null; }
    }
  }
  return null;
}
