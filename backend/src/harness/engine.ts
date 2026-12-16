// Le moteur d'agents : le Claude Agent SDK (Claude Code en bibliothèque).
//
// Une AgentSession = un `query()` du SDK en mode « entrée en flux » : un
// sous-processus Claude Code qui garde la session ouverte tant que le run vit.
//   - push(texte) : un message de plus (relance du cycle de vie, message de la
//     personne pendant le tour, consigne du contrôleur de boucle) ;
//   - interrupt() : arrête le tour en cours, la session reste ;
//   - close() : fin du sous-processus (run terminé, arrêt du backend).
// Les messages du SDK partent vers le pont (bridge.ts). La session est écrite
// sur disque (CLAUDE_CONFIG_DIR, dans HARNESS_DIR) : un tour suivant, ou le
// backend redémarré, la reprend par son identifiant (`resume`).
//
// Le sous-processus ne parle qu'à la passerelle locale (llm-gateway.ts) et ne
// reçoit qu'un environnement minimal : aucun secret du backend n'y passe.

import { randomUUID } from "node:crypto";
import { access, readdir } from "node:fs/promises";
import path from "node:path";
import {
  query, type AgentDefinition, type HookCallbackMatcher, type HookEvent, type McpServerConfig, type Query, type SDKMessage, type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { LIGHT_MODEL_ALIAS, MAIN_MODEL_ALIAS, MAX_OUTPUT_TOKENS, type GatewayBinding, type LlmGateway } from "./llm-gateway.ts";
import { BUILTIN_SUBAGENTS, NATIVE_AGENT, type CallInfo } from "./toolkit/mcp.ts";
import { quiet } from "./quiet.ts";

/** La fenêtre déclarée des modèles, tant qu'on ne lit pas le catalogue du fournisseur. */
export const MODEL_WINDOW = 128_000;

/** Les variables du système que le sous-processus garde (aucun secret). */
const KEPT_ENV = [
  "PATH", "Path", "HOME", "USERPROFILE", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL", "TZ",
  "SystemRoot", "windir", "ComSpec", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "HOMEDRIVE", "HOMEPATH",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE",
];

/** L'environnement d'un sous-processus Claude Code : la passerelle, et rien de Claude Code qui sorte. */
export function engineEnv(opts: { baseUrl: string; token: string; configDir: string; extra?: Record<string, string> }): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of KEPT_ENV) if (process.env[k]) env[k] = process.env[k]!;
  const compactPct = String(process.env.HARNESS_COMPACT_PCT ?? "70");
  return {
    ...env,
    ANTHROPIC_BASE_URL: opts.baseUrl,
    ANTHROPIC_AUTH_TOKEN: opts.token,
    ANTHROPIC_API_KEY: "",
    CLAUDE_CONFIG_DIR: opts.configDir,
    // Les modèles sont des alias : la passerelle les résout pour chaque session.
    ANTHROPIC_DEFAULT_OPUS_MODEL: MAIN_MODEL_ALIAS,
    ANTHROPIC_DEFAULT_SONNET_MODEL: MAIN_MODEL_ALIAS,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: LIGHT_MODEL_ALIAS,
    ANTHROPIC_SMALL_FAST_MODEL: LIGHT_MODEL_ALIAS,
    CLAUDE_CODE_SUBAGENT_MODEL: MAIN_MODEL_ALIAS,
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(MAX_OUTPUT_TOKENS),
    // La compaction à 70 % d'une fenêtre de 128 k (30 % gardés libres) : la
    // fiabilité baisse bien avant la limite. La purge des vieux résultats
    // (context-manager.ts, dans la passerelle) passe avant elle.
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(MODEL_WINDOW),
    CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: compactPct.replace(/%$/, ""),
    // Tous les outils déclarés d'emblée : la passerelle filtre par lot.
    ENABLE_TOOL_SEARCH: "false",
    // Rien de Claude Code qui sorte, ni qui vienne de la machine.
    DISABLE_TELEMETRY: "1",
    DISABLE_AUTOUPDATER: "1",
    DISABLE_ERROR_REPORTING: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: "1",
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
    CLAUDE_CODE_DISABLE_CRON: "1",
    CLAUDE_CODE_DISABLE_WORKFLOWS: "1",
    CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING: "1",
    CLAUDE_AGENT_SDK_CLIENT_APP: "founderos-harness",
    ...(opts.extra ?? {}),
  };
}

// ── Les places ───────────────────────────────────────────────────────────────

/** Le nombre de sous-processus Claude Code en même temps (HARNESS_MAX_SESSIONS, défaut 8). */
const maxSessions = () => Math.max(1, Number(process.env.HARNESS_MAX_SESSIONS) || 8);
let running = 0;
const waiting: Array<() => void> = [];

async function acquire(signal: AbortSignal): Promise<() => void> {
  if (running >= maxSessions()) {
    await new Promise<void>((resolve, reject) => {
      const go = () => { signal.removeEventListener("abort", stop); resolve(); };
      const stop = () => { const i = waiting.indexOf(go); if (i >= 0) waiting.splice(i, 1); reject(new Error("session fermée avant d'avoir une place")); };
      waiting.push(go);
      signal.addEventListener("abort", stop, { once: true });
    });
  }
  running++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    running--;
    waiting.shift()?.();
  };
}

/** Combien de sessions tournent et attendent (pour les tests et la santé). */
export const engineLoad = () => ({ running, waiting: waiting.length, max: maxSessions() });

// ── La session ───────────────────────────────────────────────────────────────

/** Le dossier de données du moteur : sessions du SDK, dossiers des agents. */
export interface EngineHost {
  dataDir: string;
  gateway: LlmGateway;
  /** CLAUDE_CONFIG_DIR des sous-processus (sessions sur disque). */
  configDir: string;
  /** Le binaire Claude Code, quand celui du paquet ne convient pas (HARNESS_CLAUDE_PATH). */
  executable?: string;
  log?: (message: string) => void;
}

export interface SessionSpec {
  /** L'identifiant de la session : imposé pour une nouvelle, celui à reprendre sinon. */
  sessionId?: string;
  resume?: boolean;
  cwd: string;
  systemPrompt: string;
  /** Les outils natifs de Claude Code permis (Read, Write…). */
  tools: string[];
  /** Les outils natifs refusés en plus des retirés par défaut. */
  disallowedTools?: string[];
  mcpServers?: Record<string, McpServerConfig>;
  agents?: Record<string, AgentDefinition>;
  binding: GatewayBinding;
  /** Les appels en cours (arguments complets, agent qui appelle), lus par le serveur MCP. */
  calls?: Map<string, CallInfo>;
  /** Le dossier hors duquel les outils de fichiers ne vont pas (défaut : cwd). */
  root?: string;
  maxTurns?: number;
  persist?: boolean;
  extraEnv?: Record<string, string>;
  hooks?: Partial<Record<HookEvent, HookCallbackMatcher[]>>;
  onMessage: (m: SDKMessage) => void;
  /**
   * Fin du sous-processus : normale (err absent) ou erreur. `requested` : la
   * session a été fermée par l'hôte (fin du run, question en attente, arrêt),
   * pas un arrêt imprévu.
   */
  onExit?: (err: unknown, requested: boolean) => void;
}

/** Les outils natifs toujours refusés (en plus de ceux que `tools` ne liste pas). */
const ALWAYS_DENIED = ["Bash", "Grep", "WebFetch", "WebSearch", "NotebookEdit", "Skill", "TodoWrite", "AskUserQuestion", "EnterPlanMode", "ExitPlanMode"];

/** Les chemins d'un appel d'outil de fichiers. */
function pathsOf(input: Record<string, unknown>): string[] {
  return ["file_path", "path", "notebook_path"].map((k) => input[k]).filter((v): v is string => typeof v === "string" && !!v);
}

/** Vrai si `p` est dans `root` (ou est `root`). */
export function insideRoot(root: string, cwd: string, p: string): boolean {
  const abs = path.resolve(cwd, p);
  const rel = path.relative(path.resolve(root), abs);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export class AgentSession {
  readonly id: string;
  private queue: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  private q: Query | null = null;
  private readonly abort = new AbortController();
  private pushed = 0;
  private closeRequested = false;
  private results = 0;
  /** Résolu à la fin du sous-processus. */
  readonly done: Promise<void>;

  constructor(private readonly host: EngineHost, private readonly spec: SessionSpec, firstMessage?: string) {
    this.id = spec.sessionId ?? randomUUID();
    if (firstMessage) this.push(firstMessage);
    this.done = this.run();
  }

  private async *input(): AsyncGenerator<SDKUserMessage> {
    while (!this.closed) {
      while (this.queue.length) yield this.queue.shift()!;
      if (this.closed) return;
      await new Promise<void>((resolve) => { this.wake = resolve; });
      this.wake = null;
    }
  }

  private async run(): Promise<void> {
    const { host, spec } = this;
    let release: (() => void) | null = null;
    let failure: unknown;
    try {
      release = await acquire(this.abort.signal);
      host.gateway.bind(this.id, spec.binding);
      const root = spec.root ?? spec.cwd;
      const calls = spec.calls;
      const preToolUse: HookCallbackMatcher = {
        hooks: [async (input) => {
          if (input.hook_event_name !== "PreToolUse") return {};
          const args = (input.tool_input ?? {}) as Record<string, unknown>;
          const agentType = (input as { agent_type?: string }).agent_type ?? null;
          // Un appel d'outil FounderOS : ses arguments complets et qui l'appelle.
          if (calls && input.tool_name.startsWith("mcp__")) {
            calls.set(input.tool_use_id, { args, agent: agentType && agentType !== "main-session" ? agentType : null });
            while (calls.size > 256) calls.delete(calls.keys().next().value as string);
          }
          // Les fichiers : seulement dans le dossier de travail.
          const outside = pathsOf(args).find((p) => !insideRoot(root, spec.cwd, p));
          if (outside) {
            return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `Hors de ton dossier de travail (${root}) : ${outside}` } };
          }
          // Un sous-agent : seulement les spécialistes de l'agent.
          if (NATIVE_AGENT.includes(input.tool_name)) {
            const type = String(args.subagent_type ?? "");
            if (!spec.agents || !(type in spec.agents)) {
              return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `Spécialiste inconnu : ${type || "(aucun)"}. Spécialistes : ${Object.keys(spec.agents ?? {}).join(", ") || "aucun"}.` } };
            }
          }
          return {};
        }],
      };
      const hooks: Partial<Record<HookEvent, HookCallbackMatcher[]>> = {
        ...(spec.hooks ?? {}),
        PreToolUse: [preToolUse, ...(spec.hooks?.PreToolUse ?? [])],
      };
      this.q = query({
        prompt: this.input(),
        options: {
          abortController: this.abort,
          cwd: spec.cwd,
          model: MAIN_MODEL_ALIAS,
          systemPrompt: spec.systemPrompt,
          settingSources: [],
          tools: spec.tools,
          disallowedTools: [...ALWAYS_DENIED.filter((t) => !spec.tools.includes(t)), ...BUILTIN_SUBAGENTS.map((a) => `Agent(${a})`), ...(spec.disallowedTools ?? [])],
          mcpServers: spec.mcpServers ?? {},
          ...(spec.agents && Object.keys(spec.agents).length ? { agents: spec.agents } : {}),
          permissionMode: "bypassPermissions",
          allowDangerouslySkipPermissions: true,
          includePartialMessages: true,
          persistSession: spec.persist ?? true,
          ...(spec.resume ? { resume: this.id } : { sessionId: this.id }),
          ...(spec.maxTurns ? { maxTurns: spec.maxTurns } : {}),
          hooks,
          env: engineEnv({ baseUrl: host.gateway.baseUrl(this.id), token: host.gateway.token, configDir: host.configDir, extra: spec.extraEnv }),
          ...(host.executable ? { pathToClaudeCodeExecutable: host.executable } : {}),
          stderr: (data: string) => {
            const line = data.trim();
            if (line && !/unrecognized_model/.test(line)) host.log?.(`claude ${this.id.slice(0, 8)} : ${line.slice(0, 400)}`);
          },
        },
      });
      for await (const m of this.q) {
        if (m.type === "result") this.results++;
        try { spec.onMessage(m); } catch (e) { host.log?.(`message ${m.type} : ${e instanceof Error ? e.message : String(e)}`); }
      }
    } catch (e) {
      if (!this.abort.signal.aborted) failure = e;
    } finally {
      this.closed = true;
      host.gateway.unbind(this.id);
      release?.();
      try { spec.onExit?.(failure, this.closeRequested); } catch (e) { host.log?.(`fin de session : ${e instanceof Error ? e.message : String(e)}`); }
    }
  }

  /** Un message de plus dans la session (pris au prochain tour, ou tout de suite entre deux appels d'outils). */
  push(text: string, priority: "now" | "next" | "later" = "next"): void {
    if (this.closed) throw new Error("session fermée");
    this.pushed++;
    this.queue.push({
      type: "user", message: { role: "user", content: text }, parent_tool_use_id: null,
      ...(priority !== "next" ? { priority } : {}),
    } as SDKUserMessage);
    this.wake?.();
  }

  /** Arrête le tour en cours ; la session reste ouverte. */
  async interrupt(): Promise<void> {
    if (this.closed || !this.q) return;
    await this.q.interrupt().catch(quiet("harness/engine"));
  }

  /**
   * Les tours encore attendus : un message poussé pendant un tour en ouvre
   * d'ordinaire un autre après lui (le pont ne clôt pas le run entre les deux).
   */
  get pendingTurns(): number {
    return Math.max(0, this.pushed - this.results);
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /**
   * Ferme la session : l'entrée se termine, le sous-processus finit d'écrire la
   * session sur disque et s'arrête. `force` : tout de suite (arrêt du backend,
   * session bloquée), sinon au bout de 10 s au plus.
   */
  close(force = false): void {
    const kill = () => {
      try { this.q?.close(); } catch { /* déjà fermé */ }
      this.abort.abort();
    };
    this.closeRequested = true;
    if (!this.closed) {
      this.closed = true;
      this.wake?.();
    }
    if (force) { kill(); return; }
    const t = setTimeout(kill, 10_000);
    t.unref?.();
    void this.done.finally(() => clearTimeout(t));
  }
}

/** Un UUID : seuls ces identifiants sont des sessions du SDK (les anciens, d'OpenCode, ne le sont pas). */
export const isSdkSessionId = (id: string | null | undefined): id is string =>
  !!id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** Vrai si la session est écrite sur disque (CLAUDE_CONFIG_DIR/projects/<dossier>/<id>.jsonl) : elle peut être reprise. */
export async function sessionExists(configDir: string, id: string): Promise<boolean> {
  if (!isSdkSessionId(id)) return false;
  const root = path.join(configDir, "projects");
  const dirs = await readdir(root).catch(() => [] as string[]);
  for (const d of dirs) {
    if (await access(path.join(root, d, `${id}.jsonl`)).then(() => true, () => false)) return true;
  }
  return false;
}
