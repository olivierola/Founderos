// Les tours « éphémères » sur le harnais : une boucle d'outils qui n'est pas un
// agent FounderOS (l'assistant du cockpit, le widget public, le rédacteur des
// rapports, vibe-code). Ils remplacent callAiWithTools / runToolRounds de
// l'ancien moteur, avec la même forme d'appel : un prompt système, un
// historique, des outils (définitions JSON et un exécuteur), un modèle.
//
// Un tour = une session du Claude Agent SDK sans persistance, sur la
// connexion par défaut de la plateforme : aucun outil natif, un serveur MCP
// avec les seuls outils du tour (leurs vrais schémas posés par la passerelle),
// exécutés par l'exécuteur de l'appelant. La session se ferme à la fin du tour.

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { primaryModel, resolveModelAlias, routeAlias } from "../edge/_shared/llm-upstream.ts";
import { logLlmUsage } from "../edge/_shared/llm-tracking.ts";
import { platformConnection } from "./agent-profile.ts";
import { AgentSession } from "./engine.ts";
import type { Harness } from "./host.ts";
import type { CallInfo } from "./toolkit/mcp.ts";
import { quiet } from "./quiet.ts";

/** Le nom du serveur MCP des outils d'un tour éphémère. */
const EPH_SERVER = "eph";

export interface EphemeralTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface EphemeralInput {
  /** La famille (cockpit, rag, reporter, vibe…) : son dossier de travail et sa consommation. */
  family: string;
  system: string;
  /** L'historique, du plus ancien au plus récent ; le dernier est le message à traiter. */
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  tools?: EphemeralTool[];
  executor?: (name: string, args: Record<string, unknown>) => Promise<string>;
  /** Un modèle précis ; sinon celui du palier sur la connexion de la plateforme. */
  model?: string | null;
  tier?: "light" | "standard" | "heavy";
  /** Un besoin (code, vision, long_context…) : sa route d'abord, puis le palier. */
  need?: string | null;
  /** Arrête le tour (une annulation de l'appelant). */
  signal?: AbortSignal;
  /** Plafond d'étapes (tours de modèle). */
  maxSteps?: number;
  timeoutMs?: number;
  onNotice?: (message: string) => void;
  /** Comptage de la consommation. */
  usage?: { workspaceId: string | null; projectId: string | null; feature: string; metadata?: Record<string, unknown> };
}

export interface EphemeralResult {
  content: string;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
  model: string;
  provider: string;
  costUsd: number;
}

/** Le texte de l'historique avant le dernier message, en contexte de celui-ci. */
function promptText(messages: EphemeralInput["messages"]): string {
  const convo = messages.filter((m) => m.role !== "system" && m.content.trim());
  const last = convo.pop();
  const before = convo.map((m) => `${m.role === "user" ? "Utilisateur" : "Toi"} : ${m.content.trim().slice(0, 4000)}`);
  const text = last?.content ?? "";
  if (!before.length) return text;
  return ["[Les échanges précédents, pour le contexte]", ...before, "", "[Message à traiter]", text].join("\n");
}

/** Un schéma souple : une clé par propriété déclarée (le vrai schéma passe par la passerelle). */
function looseShape(parameters: Record<string, unknown>): Record<string, z.ZodTypeAny> {
  const props = (parameters?.properties ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(props).map((k) => [k, z.any().optional()]));
}

/** Un tour éphémère : jusqu'à la fin du tour, puis la session est fermée. */
export async function runEphemeral(harness: Harness, input: EphemeralInput): Promise<EphemeralResult> {
  const link = await platformConnection();
  // La route entière (« a,b,c ») va à la passerelle : ses replis prennent le
  // relais d'un modèle retiré. Le premier nomme le modèle dans les mesures.
  const route = input.model?.trim() && !input.model.startsWith("@")
    ? input.model.trim()
    : resolveModelAlias(routeAlias(input.tier ?? "standard", input.need ?? null), link.routes, link.routes.standard) ?? link.routes.standard;
  const model = primaryModel(route);
  const light = resolveModelAlias(routeAlias("light", null), link.routes, link.routes.standard) ?? link.routes.standard;
  const extraSystem = input.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const system = [input.system, extraSystem].filter((x) => x && x.trim()).join("\n\n");
  const tools = input.tools ?? [];
  const calls = new Map<string, CallInfo>();
  const made: Array<{ name: string; args: Record<string, unknown> }> = [];

  const defs = tools.map((t) => tool(t.name, t.description.slice(0, 300), looseShape(t.parameters), async (loose, extra) => {
    const meta = ((extra as { _meta?: Record<string, unknown> } | undefined)?._meta ?? {}) as Record<string, unknown>;
    const callId = typeof meta["claudecode/toolUseId"] === "string" ? String(meta["claudecode/toolUseId"]) : "";
    const args = (callId ? calls.get(callId)?.args : undefined) ?? (loose as Record<string, unknown>) ?? {};
    if (callId) calls.delete(callId);
    made.push({ name: t.name, args });
    let out: string;
    try {
      out = input.executor ? String(await input.executor(t.name, args)) : `ERROR: ${t.name} n'est pas un outil de ce tour.`;
    } catch (e) {
      out = `ERROR: ${e instanceof Error ? e.message : String(e)}`;
    }
    return { content: [{ type: "text" as const, text: out }] };
  }, { alwaysLoad: true }));
  const schemas = new Map(tools.map((t) => [t.name, { description: t.description, input: t.parameters }]));

  let tokensIn = 0;
  let tokensOut = 0;
  let cost = 0;
  let provider = "";
  let steps = 0;
  let failure: string | null = null;
  let content = "";
  const last: { text: { id: string; parts: string[] } | null } = { text: null };
  let finished!: () => void;
  const ended = new Promise<void>((resolve) => { finished = resolve; });

  const cwd = await harness.agentDir(`ephemeral-${input.family}`);
  const session: AgentSession = new AgentSession(harness.engine, {
    cwd, systemPrompt: system, tools: [], persist: false,
    ...(defs.length ? { mcpServers: { [EPH_SERVER]: createSdkMcpServer({ name: EPH_SERVER, tools: defs, alwaysLoad: true }) } } : {}),
    calls,
    binding: {
      connection: () => link.connection,
      model: () => route,
      lightModel: () => light,
      toolSchemas: () => schemas,
      onUsage: (u) => {
        tokensIn += u.input;
        tokensOut += u.output;
        cost += u.costUsd;
        provider ||= u.provider;
        if (u.light) return;
        steps++;
        if (input.maxSteps && steps >= input.maxSteps) void session.interrupt();
      },
      onError: (status, message) => input.onNotice?.(`Erreur du fournisseur${status ? ` (${status})` : ""} : ${message.slice(0, 200)}`),
    },
    onMessage: (raw) => {
      const m = raw as unknown as Record<string, any>;
      if (m.type === "assistant" && !m.parent_tool_use_id) {
        const id = String(m.message?.id ?? m.uuid ?? "");
        for (const b of (Array.isArray(m.message?.content) ? m.message.content : []) as Array<Record<string, any>>) {
          if (b?.type !== "text" || !String(b.text ?? "").trim()) continue;
          if (last.text?.id !== id) last.text = { id, parts: [] };
          last.text.parts.push(String(b.text));
        }
      } else if (m.type === "system" && m.subtype === "api_retry") {
        input.onNotice?.(`Nouvelle tentative (${m.attempt}/${m.max_retries}).`);
      } else if (m.type === "result") {
        content = (last.text?.parts ?? []).join("\n\n").trim() || (m.subtype === "success" && !m.is_error ? String(m.result ?? "").trim() : "");
        if (m.is_error || m.subtype !== "success") {
          failure = String(m.result ?? "").trim() || (Array.isArray(m.errors) ? m.errors.join(" ; ") : "") || "échec de l'exécution";
        }
        finished();
      }
    },
    onExit: (err) => {
      if (err && !failure) failure = err instanceof Error ? err.message : String(err);
      finished();
    },
  }, promptText(input.messages));

  const timeout = input.timeoutMs ?? 5 * 60_000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onAbort = () => { failure = failure ?? "annulé"; void session.interrupt().catch(quiet("harness/ephemeral")); finished(); };
  if (input.signal?.aborted) onAbort();
  else input.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await Promise.race([
      ended,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          failure = failure ?? "délai dépassé";
          void session.interrupt().catch(quiet("harness/ephemeral"));
          resolve();
        }, timeout);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);
    session.close(true);
  }

  // Le plafond d'étapes atteint : la dernière réponse écrite tient lieu de réponse.
  if (!content) content = (last.text?.parts ?? []).join("\n\n").trim();
  if (failure && !content) throw new Error(failure);
  const result: EphemeralResult = {
    content,
    toolCalls: made,
    usage: { prompt_tokens: tokensIn, completion_tokens: tokensOut, total_tokens: tokensIn + tokensOut },
    model, provider: provider || "openrouter", costUsd: Number(cost.toFixed(6)),
  };
  if (input.usage) {
    await logLlmUsage({
      workspace_id: input.usage.workspaceId, project_id: input.usage.projectId,
      provider: result.provider, model, task: "chat_simple", feature: input.usage.feature,
      usage: result.usage,
      metadata: { harness: "claude-sdk", ephemeral: input.family, ...(cost > 0 ? { billed_usd: result.costUsd } : {}), ...(input.usage.metadata ?? {}) },
    }).catch(quiet("harness/ephemeral"));
  }
  return result;
}

/** Le harnais du processus, pour un tour éphémère. */
export async function ephemeral(input: EphemeralInput): Promise<EphemeralResult> {
  const { harnessRuntime } = await import("./runtime.ts");
  const rt = harnessRuntime();
  if (!rt) throw new Error("le moteur d'agents (Claude Agent SDK) n'est pas démarré");
  return runEphemeral(rt.harness, input);
}

/**
 * La même forme d'appel que callAiWithTools (ancien moteur), sur le harnais :
 * les appelants passent leurs messages, leurs définitions d'outils
 * ({ type: "function", function: { name, description, parameters } }) et leur
 * exécuteur, et reçoivent { content, provider, model, usage, toolCalls }.
 */
export async function callToolLoop(family: string, opts: {
  messages: Array<{ role: string; content?: string | null }>;
  tools?: Array<{ function: { name: string; description?: string; parameters?: Record<string, unknown> } }>;
  executor?: (name: string, args: Record<string, unknown>) => Promise<string>;
  model?: string | null;
  tier?: "light" | "standard" | "heavy";
  maxRounds?: number;
  timeoutMs?: number;
  onNotice?: (n: { type: "tool_error" | "info"; message: string; detail?: string }) => unknown;
  usage?: EphemeralInput["usage"];
}): Promise<EphemeralResult> {
  const system = opts.messages.filter((m) => m.role === "system").map((m) => String(m.content ?? "")).join("\n\n");
  const messages = opts.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role as "user" | "assistant", content: String(m.content ?? "") }));
  return ephemeral({
    family, system, messages,
    tools: (opts.tools ?? []).map((t) => ({
      name: t.function.name, description: t.function.description ?? t.function.name,
      parameters: t.function.parameters ?? { type: "object", properties: {} },
    })),
    executor: opts.executor,
    model: opts.model ?? null,
    tier: opts.tier,
    // Un tour d'outils de l'ancienne boucle ≈ une étape de modèle ; une marge pour la réponse finale.
    maxSteps: opts.maxRounds ? opts.maxRounds + 1 : undefined,
    timeoutMs: opts.timeoutMs,
    onNotice: opts.onNotice ? (message) => { void opts.onNotice!({ type: "info", message }); } : undefined,
    usage: opts.usage,
  });
}
