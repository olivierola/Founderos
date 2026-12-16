// Lancer une commande (git, npm, node…) et en garder la sortie.
import { spawn, type ChildProcess } from "node:child_process";

export interface ExecResult { code: number; output: string; timedOut: boolean }

const MAX_OUTPUT = 200_000;

/** Les variables du backend qui ne passent jamais aux applications ni aux commandes. */
const HIDDEN = /^(SUPABASE_|JWT_SECRET|GITEA_TOKEN|ANTHROPIC_|OPENAI_|OPENROUTER_|AZURE_|RUNWARE_|COMPOSIO_|DEEPGRAM_|ELEVENLABS_|STRIPE_|RESEND_|GOTRUE_|AUTH_SMTP|DATABASE_URL|ENCRYPTION_KEY|PLATFORM|HARNESS_|LLM_|GROQ_|JINA_|MISTRAL_|GEMINI_|GOOGLE_|GITHUB_|SLACK_|TEAMS_|ATTENDEE_|NGROK|RELAY_)/;

/** Un environnement propre pour une commande : le système, sans les secrets du backend. */
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || HIDDEN.test(k)) continue;
    out[k] = v;
  }
  delete out.NODE_ENV;
  delete out.PORT;
  out.NEXT_TELEMETRY_DISABLED = "1";
  out.npm_config_update_notifier = "false";
  return { ...out, ...extra };
}

export function run(command: string, opts: { cwd: string; env?: Record<string, string>; timeoutMs?: number; onData?: (chunk: string) => void; input?: string } ): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: opts.cwd, env: opts.env ?? cleanEnv(), shell: true, windowsHide: true });
    let output = "";
    let timedOut = false;
    const take = (b: Buffer) => {
      const s = b.toString();
      output += s;
      if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT);
      opts.onData?.(s);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    if (opts.input !== undefined) { child.stdin.write(opts.input); child.stdin.end(); }
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; killTree(child); }, opts.timeoutMs) : null;
    child.on("error", (e) => { output += `\n${e.message}`; });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? (timedOut ? 124 : 1), output, timedOut });
    });
  });
}

/** Comme run, et lève si la commande échoue. */
export async function must(command: string, opts: Parameters<typeof run>[1]): Promise<string> {
  const r = await run(command, opts);
  if (r.code !== 0) throw new Error(`${command.split(" ").slice(0, 3).join(" ")} : ${r.output.trim().slice(-1500) || `code ${r.code}`}`);
  return r.output;
}

/** Arrête un processus et ses enfants (npm → node → next). */
export function killTree(child: ChildProcess | { pid?: number }) {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }).on("error", () => {});
  } else {
    try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch { /* déjà fini */ } }
  }
}

/** Un argument de commande entre guillemets (git, chemins). */
export function q(arg: string): string {
  if (process.platform === "win32") return `"${arg.replace(/"/g, '\\"')}"`;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}
