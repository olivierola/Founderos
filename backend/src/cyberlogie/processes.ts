// Les processus des applications (serveurs de dev, environnements) : lancés,
// suivis, journalisés, arrêtés avec leurs enfants. Un processus par clé.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { cfg } from "./config.ts";
import { killTree } from "./exec.ts";

export interface Proc {
  key: string;
  port: number;
  cwd: string;
  command: string;
  child: ChildProcess;
  startedAt: number;
  logs: string[];
  exited: { code: number | null; at: number } | null;
}

const procs = new Map<string, Proc>();
const reserved = new Set<number>();
const MAX_LINES = 2000;

function free(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.once("listening", () => s.close(() => resolve(true)));
    s.listen(port, "127.0.0.1");
  });
}

/** Un port libre de la plage, réservé jusqu'à releasePort. */
export async function allocatePort(): Promise<number> {
  const [lo, hi] = cfg.ports();
  for (let p = lo; p <= hi; p++) {
    if (reserved.has(p) || [...procs.values()].some((x) => x.port === p && !x.exited)) continue;
    if (await free(p)) { reserved.add(p); return p; }
  }
  throw new Error("plus de port libre pour les applications");
}

export function releasePort(port: number) {
  reserved.delete(port);
}

export function startProcess(key: string, opts: { command: string; cwd: string; env: Record<string, string>; port: number }): Proc {
  const old = procs.get(key);
  if (old && !old.exited) throw new Error(`déjà lancé : ${key}`);
  const child = spawn(opts.command, { cwd: opts.cwd, env: opts.env, shell: true, windowsHide: true, detached: process.platform !== "win32" });
  const proc: Proc = { key, port: opts.port, cwd: opts.cwd, command: opts.command, child, startedAt: Date.now(), logs: [], exited: null };
  const push = (b: Buffer) => {
    for (const line of b.toString().split(/\r?\n/)) {
      if (!line) continue;
      proc.logs.push(line);
      if (proc.logs.length > MAX_LINES) proc.logs.splice(0, proc.logs.length - MAX_LINES);
    }
  };
  child.stdout?.on("data", push);
  child.stderr?.on("data", push);
  child.on("error", (e) => proc.logs.push(`[cyberlogie] ${e.message}`));
  child.on("exit", (code) => {
    proc.exited = { code, at: Date.now() };
    proc.logs.push(`[cyberlogie] processus terminé (code ${code ?? "?"})`);
    releasePort(opts.port);
  });
  procs.set(key, proc);
  return proc;
}

export function getProcess(key: string): Proc | null {
  return procs.get(key) ?? null;
}

export function isRunning(key: string): boolean {
  const p = procs.get(key);
  return !!p && !p.exited;
}

export async function stopProcess(key: string, waitMs = 8000): Promise<void> {
  const p = procs.get(key);
  if (!p || p.exited) return;
  killTree(p.child);
  const until = Date.now() + waitMs;
  while (!p.exited && Date.now() < until) await new Promise((r) => setTimeout(r, 150));
  // Le port se libère quand le dernier enfant est mort (Windows peut traîner).
  while (!(await free(p.port)) && Date.now() < until + 4000) await new Promise((r) => setTimeout(r, 200));
}

export async function stopAll() {
  await Promise.all([...procs.keys()].map((k) => stopProcess(k, 3000)));
}

export function processLogs(key: string, tail = 400): string[] {
  return (procs.get(key)?.logs ?? []).slice(-tail);
}

/** Attend que `url` réponde 2xx (ou que le processus meure). */
export async function waitHealthy(key: string, url: string, timeoutMs = 120_000): Promise<{ ok: boolean; error?: string }> {
  const until = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < until) {
    const p = procs.get(key);
    if (!p || p.exited) return { ok: false, error: `le processus s'est arrêté : ${(p?.logs ?? []).slice(-15).join("\n")}` };
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (r.ok) return { ok: true };
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { ok: false, error: `pas de réponse saine en ${Math.round(timeoutMs / 1000)} s (${last})` };
}

/** Les ports actifs, par clé : le routeur des domaines les lit. */
export function activePorts(): Map<string, number> {
  const m = new Map<string, number>();
  for (const [k, p] of procs) if (!p.exited) m.set(k, p.port);
  return m;
}

/**
 * Au démarrage du backend : arrête les serveurs d'applications restés orphelins.
 * Un redémarrage brutal (tsx watch, fenêtre fermée) laisse tourner les
 * `next dev` / `next start` lancés avant : ils gardent leur port et, surtout,
 * le dossier de leur base PGlite, si bien que le nouveau lancement reste bloqué
 * et l'aperçu passe en échec. Tout processus node dont la ligne de commande
 * passe par le dossier de données de Cyberlogie appartient à une instance
 * précédente (celle-ci n'a encore rien lancé).
 */
export async function sweepOrphans(): Promise<number> {
  if (procs.size) return 0;
  const marker = cfg.dataDir();
  const pids = await new Promise<number[]>((resolve) => {
    const done = (out: string) => resolve(out.split(/\r?\n/).map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid));
    if (process.platform === "win32") {
      const script = `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${marker.replace(/'/g, "''")}') } | ForEach-Object { $_.ProcessId }`;
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 20_000 }, (_e, out) => done(String(out ?? "")));
    } else {
      execFile("ps", ["-eo", "pid=,args="], { timeout: 10_000 }, (_e, out) => done(String(out ?? "").split("\n").filter((l) => l.includes(marker) && /\bnode\b/.test(l)).map((l) => l.trim().split(/\s+/)[0]!).join("\n")));
    }
  });
  for (const pid of pids) killTree({ pid });
  if (pids.length) await new Promise((r) => setTimeout(r, 1500));
  return pids.length;
}
