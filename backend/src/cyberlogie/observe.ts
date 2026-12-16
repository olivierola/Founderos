// L'observabilité des environnements qui tournent ici :
//   trafic    mesuré par le routeur (requêtes, codes, temps de réponse) ;
//   santé     /api/health interrogé chaque minute (disponibilité sur 24 h) ;
//   erreurs   les lignes d'erreur des journaux, regroupées par message.
// Les cibles distantes (Kubernetes, hôte Docker) ont leur propre supervision ;
// leur santé est tout de même interrogée par leur URL publique.

import { cfg, envHost } from "./config.ts";
import { envLogs, envRuntime, liveEnvironments } from "./envs.ts";
import { trafficOf } from "./proxy.ts";
import { admin, getApp, getEnv, type EnvRow } from "./store.ts";

interface Check { t: number; ok: boolean; ms: number; status: number }
const KEEP = 24 * 60;
const checks = new Map<string, Check[]>();
let timer: ReturnType<typeof setInterval> | null = null;

async function probe(url: string): Promise<Omit<Check, "t">> {
  const started = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return { ok: r.ok, ms: Date.now() - started, status: r.status };
  } catch {
    return { ok: false, ms: Date.now() - started, status: 0 };
  }
}

function push(envId: string, c: Omit<Check, "t">) {
  const list = checks.get(envId) ?? [];
  list.push({ t: Date.now(), ...c });
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  checks.set(envId, list);
}

async function tick() {
  for (const l of liveEnvironments()) push(l.envId, await probe(`http://127.0.0.1:${l.port}/api/health`));
  // Les environnements déployés ailleurs (URL publique en https).
  const { data } = await admin().from("cl_environments").select("id, url, status").eq("status", "running").like("url", "https://%");
  for (const e of (data ?? []) as Array<{ id: string; url: string }>) {
    if (liveEnvironments().some((l) => l.envId === e.id)) continue;
    push(e.id, await probe(`${e.url.replace(/\/$/, "")}/api/health`));
  }
}

export function startHealthMonitor() {
  if (timer) return;
  timer = setInterval(() => { void tick().catch(() => {}); }, 60_000);
  timer.unref?.();
  void tick().catch(() => {});
}

export function stopHealthMonitor() {
  if (timer) clearInterval(timer);
  timer = null;
}

const ERROR = /(\berror\b|exception|unhandled|⨯|\bfatal\b|ECONNREFUSED|ETIMEDOUT|\b5\d\d\b.*\bGET|\bPOST\b.*\b5\d\d\b)/i;
const NOISE = /(warn(ing)?:|deprecat|ExperimentalWarning|0 errors?)/i;

/** Les erreurs des journaux, regroupées par message (chiffres, identifiants et heures effacés). */
export function errorsOf(envId: string): Array<{ message: string; count: number; sample: string; lastIndex: number }> {
  const lines = envLogs(envId, 3000);
  const groups = new Map<string, { message: string; count: number; sample: string; lastIndex: number }>();
  lines.forEach((line, i) => {
    if (!ERROR.test(line) || NOISE.test(line)) return;
    const key = line
      .replace(/\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?/g, "")
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "<id>")
      .replace(/\b\d+\b/g, "<n>")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);
    const g = groups.get(key) ?? { message: key, count: 0, sample: line.slice(0, 600), lastIndex: i };
    g.count++; g.sample = line.slice(0, 600); g.lastIndex = i;
    groups.set(key, g);
  });
  return [...groups.values()].sort((a, b) => b.lastIndex - a.lastIndex).slice(0, 50);
}

export async function observability(envId: string, minutes = 60) {
  const env: EnvRow = await getEnv(envId);
  const app = await getApp(env.app_id);
  const host = envHost(app.slug, env.name);
  const series = trafficOf(host, Math.min(Math.max(minutes, 15), KEEP));
  const total = series.reduce((a, b) => ({ n: a.n + b.n, s4: a.s4 + b.s4, s5: a.s5 + b.s5, ms: a.ms + b.ms }), { n: 0, s4: 0, s5: 0, ms: 0 });
  const list = checks.get(env.id) ?? [];
  const day = list.filter((c) => c.t > Date.now() - 24 * 3600_000);
  return {
    host: `${host}:${cfg.proxyPort()}`,
    runtime: envRuntime(env.id),
    traffic: { minutes, series, total: { requests: total.n, errors4xx: total.s4, errors5xx: total.s5, avgMs: total.n ? Math.round(total.ms / total.n) : null } },
    health: {
      uptime: day.length ? Math.round((day.filter((c) => c.ok).length / day.length) * 10_000) / 100 : null,
      checks: day.length,
      last: list[list.length - 1] ?? null,
      series: list.slice(-Math.min(minutes, KEEP)).map((c) => ({ t: c.t, ok: c.ok, ms: c.ms })),
    },
    latency: percentiles(day.filter((c) => c.ok).map((c) => c.ms)),
    incidents: incidentsOf(day),
    errors: errorsOf(env.id),
  };
}

function percentiles(ms: number[]): { p50: number | null; p95: number | null; max: number | null } {
  if (!ms.length) return { p50: null, p95: null, max: null };
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return { p50: at(0.5), p95: at(0.95), max: s[s.length - 1]! };
}

/** Les incidents : les suites de contrôles en échec (24 h), le plus récent d'abord. */
function incidentsOf(list: Check[]): Array<{ start: number; end: number | null; checks: number; status: number }> {
  const out: Array<{ start: number; end: number | null; checks: number; status: number }> = [];
  let cur: { start: number; end: number | null; checks: number; status: number } | null = null;
  for (const c of list) {
    if (!c.ok) {
      if (!cur) { cur = { start: c.t, end: null, checks: 0, status: c.status }; out.push(cur); }
      cur.checks++; cur.status = c.status;
    } else if (cur) {
      cur.end = c.t; cur = null;
    }
  }
  return out.reverse().slice(0, 20);
}
