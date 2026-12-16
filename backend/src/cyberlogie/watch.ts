// La veille de sécurité d'une application, sur la branche principale :
//   avis          les vulnérabilités publiées (base OSV : GitHub Advisories,
//                 NVD…) qui touchent les versions EXACTES du package-lock ;
//   versions      les dépendances directes en retard sur npm (majeure,
//                 mineure, correctif) et les versions dépréciées ;
//   socle         la fin de vie du runtime Node déclaré dans cyber.yaml ;
//   template      les nouvelles versions du template.
// Résultat gardé 6 h par commit ; « rafraîchir » force une nouvelle lecture.

import { appPaths } from "./config.ts";
import { headSha, readFileAt } from "./git.ts";
import { compareVersions } from "./manifest.ts";
import { getApp } from "./store.ts";
import { templateStatus } from "./template.ts";

export type Severity = "critical" | "high" | "medium" | "low" | "unknown";

export interface Pkg { name: string; version: string; dev: boolean; direct: boolean }
export interface Advisory {
  id: string; aliases: string[]; summary: string; severity: Severity; published: string | null; modified: string | null; url: string;
  packages: Array<{ name: string; version: string; fixed: string | null; dev: boolean; direct: boolean }>;
}
export interface Outdated { name: string; current: string; latest: string; gap: "major" | "minor" | "patch"; dev: boolean; deprecated: string | null }

export interface WatchResult {
  checked_at: string; sha: string;
  packages: { total: number; direct: number; production: number };
  advisories: Advisory[]; advisories_error: string | null;
  outdated: Outdated[]; outdated_error: string | null;
  runtime: { name: string; eol: string | null; days_left: number | null } | null;
  template: { current: string; latest: string; upgradable: boolean };
}

const TTL = 6 * 3_600_000;
const cache = new Map<string, { at: number; data: WatchResult }>();

/** Fin de vie des versions de Node (calendrier officiel). */
const NODE_EOL: Record<string, string> = { node18: "2025-04-30", node20: "2026-04-30", node22: "2027-04-30", node24: "2028-04-30" };

export async function watch(appId: string, refresh = false): Promise<WatchResult> {
  const app = await getApp(appId);
  if (app.status !== "ready") throw new Error("l'application n'est pas prête");
  const repo = appPaths(app.id).repo;
  const sha = await headSha(repo, app.default_branch);
  const key = `${app.id}:${sha}`;
  const hit = cache.get(key);
  if (hit && !refresh && Date.now() - hit.at < TTL) return hit.data;

  const pkgs = await packagesOf(repo, sha);
  const [adv, out, tpl, manifestText] = await Promise.all([
    osv(pkgs).then((a) => ({ list: a, error: null as string | null })).catch((e) => ({ list: [] as Advisory[], error: msg(e) })),
    outdated(pkgs.filter((p) => p.direct)).then((o) => ({ list: o, error: null as string | null })).catch((e) => ({ list: [] as Outdated[], error: msg(e) })),
    templateStatus(app),
    readFileAt(repo, sha, "cyber.yaml").catch(() => ""),
  ]);
  const runtimeName = manifestText.match(/^runtime:\s*(\S+)/m)?.[1] ?? null;
  const eol = runtimeName ? NODE_EOL[runtimeName] ?? null : null;
  const data: WatchResult = {
    checked_at: new Date().toISOString(), sha,
    packages: { total: pkgs.length, direct: pkgs.filter((p) => p.direct).length, production: pkgs.filter((p) => !p.dev).length },
    advisories: adv.list, advisories_error: adv.error,
    outdated: out.list, outdated_error: out.error,
    runtime: runtimeName ? { name: runtimeName, eol, days_left: eol ? Math.round((new Date(eol).getTime() - Date.now()) / 86_400_000) : null } : null,
    template: { current: tpl.current, latest: tpl.latest, upgradable: tpl.upgradable },
  };
  cache.set(key, { at: Date.now(), data });
  return data;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Les paquets installés (package-lock v2/v3), avec leur version exacte. */
async function packagesOf(repo: string, sha: string): Promise<Pkg[]> {
  const pkg = JSON.parse(await readFileAt(repo, sha, "package.json").catch(() => "{}")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const direct = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
  const lock = JSON.parse(await readFileAt(repo, sha, "package-lock.json").catch(() => "{}")) as { packages?: Record<string, { version?: string; dev?: boolean; link?: boolean }> };
  const seen = new Map<string, Pkg>();
  for (const [where, info] of Object.entries(lock.packages ?? {})) {
    if (!where || info.link || !info.version) continue;
    const name = where.slice(where.lastIndexOf("node_modules/") + "node_modules/".length);
    const id = `${name}@${info.version}`;
    const isDirect = direct.has(name) && where === `node_modules/${name}`;
    const prev = seen.get(id);
    if (prev) { prev.dev = prev.dev && !!info.dev; prev.direct ||= isDirect; continue; }
    seen.set(id, { name, version: info.version, dev: !!info.dev, direct: isDirect });
  }
  return [...seen.values()];
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`${new URL(url).host} : HTTP ${r.status}`);
  return (await r.json()) as T;
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]!); }
  }));
  return out;
}

interface OsvVuln {
  id: string; summary?: string; details?: string; aliases?: string[]; published?: string; modified?: string;
  database_specific?: { severity?: string };
  affected?: Array<{ package?: { name?: string; ecosystem?: string }; ranges?: Array<{ events?: Array<Record<string, string>> }> }>;
}

const SEVERITY: Record<string, Severity> = { CRITICAL: "critical", HIGH: "high", MODERATE: "medium", MEDIUM: "medium", LOW: "low" };

async function osv(pkgs: Pkg[]): Promise<Advisory[]> {
  const hits = new Map<string, Pkg[]>();
  for (let i = 0; i < pkgs.length; i += 500) {
    const chunk = pkgs.slice(i, i + 500);
    const r = await getJson<{ results: Array<{ vulns?: Array<{ id: string }> }> }>("https://api.osv.dev/v1/querybatch", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ queries: chunk.map((p) => ({ package: { name: p.name, ecosystem: "npm" }, version: p.version })) }),
    });
    r.results.forEach((res, k) => {
      for (const v of res.vulns ?? []) hits.set(v.id, [...(hits.get(v.id) ?? []), chunk[k]!]);
    });
  }
  const ids = [...hits.keys()].slice(0, 80);
  const details = await pool(ids, 6, (id) => getJson<OsvVuln>(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`).catch(() => ({ id } as OsvVuln)));
  const list = details.map((v): Advisory => ({
    id: v.id,
    aliases: v.aliases ?? [],
    summary: (v.summary || v.details?.split("\n")[0] || v.id).slice(0, 300),
    severity: SEVERITY[String(v.database_specific?.severity ?? "").toUpperCase()] ?? "unknown",
    published: v.published ?? null,
    modified: v.modified ?? null,
    url: `https://osv.dev/vulnerability/${v.id}`,
    packages: (hits.get(v.id) ?? []).map((p) => {
      const aff = (v.affected ?? []).find((a) => a.package?.name === p.name && a.package?.ecosystem === "npm");
      const fixed = (aff?.ranges ?? []).flatMap((r) => r.events ?? []).map((e) => e.fixed).filter((x): x is string => !!x)
        .filter((f) => compareVersions(f, p.version) > 0).sort(compareVersions)[0] ?? null;
      return { name: p.name, version: p.version, fixed, dev: p.dev, direct: p.direct };
    }),
  }));
  // Les alias GHSA/CVE d'un même avis ne comptent qu'une fois.
  const out: Advisory[] = [];
  for (const a of list) if (!out.some((b) => b.aliases.includes(a.id) || a.aliases.includes(b.id))) out.push(a);
  const order: Severity[] = ["critical", "high", "medium", "low", "unknown"];
  return out.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity) || String(b.published).localeCompare(String(a.published)));
}

async function outdated(direct: Pkg[]): Promise<Outdated[]> {
  const list = direct.slice(0, 80);
  const res = await pool(list, 8, async (p) => {
    const m = await getJson<{ version?: string; deprecated?: string }>(`https://registry.npmjs.org/${p.name.replace("/", "%2f")}/latest`).catch(() => null);
    if (!m?.version) return null;
    const [a, b] = [p.version.split("."), m.version.split(".")];
    const gap = a[0] !== b[0] ? "major" : a[1] !== b[1] ? "minor" : a[2] !== b[2] ? "patch" : null;
    if (!gap && !m.deprecated) return null;
    if (gap && compareVersions(m.version, p.version) <= 0) return null;
    return { name: p.name, current: p.version, latest: m.version, gap: gap ?? "patch", dev: p.dev, deprecated: m.deprecated ?? null } as Outdated;
  });
  if (list.length && res.every((x) => x === null) && !(await reachable())) throw new Error("registre npm injoignable");
  const rank = { major: 0, minor: 1, patch: 2 };
  return res.filter((x): x is Outdated => !!x).sort((a, b) => rank[a.gap] - rank[b.gap] || Number(a.dev) - Number(b.dev));
}

async function reachable(): Promise<boolean> {
  try { return (await fetch("https://registry.npmjs.org/-/ping", { signal: AbortSignal.timeout(5000) })).ok; } catch { return false; }
}
