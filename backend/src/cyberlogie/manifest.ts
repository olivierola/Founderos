// cyber.yaml : le manifeste d'une application (template, noyau verrouillé,
// étapes de CI, service web, base, variables).
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { cfg } from "./config.ts";

export interface Manifest {
  template: string;
  version: string;
  framework?: string;
  locked: string[];
  extend: string[];
  services: { web: { port: number; health: string; start: string; dev: string } };
  database?: { engine: string; migrate: string; generate?: string };
  ci: Array<{ name: string; run: string }>;
  env: { required: string[]; optional: string[]; secret: string[] };
  /** Les plans vendus (onglet Revenus) : id, nom, prix mensuel. */
  billing: { currency: string; plans: Array<{ id: string; name: string; price_monthly: number }> };
}

const DEFAULT_PLANS = [{ id: "free", name: "Free", price_monthly: 0 }, { id: "pro", name: "Pro", price_monthly: 29 }, { id: "business", name: "Business", price_monthly: 99 }];

/** Compare deux versions « 1.2.3 » : négatif si a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

export function parseManifest(text: string): Manifest {
  const m = (YAML.parse(text) ?? {}) as Partial<Manifest>;
  return {
    template: String(m.template ?? "unknown"),
    version: String(m.version ?? "0.0.0"),
    framework: m.framework,
    locked: Array.isArray(m.locked) ? m.locked.map(String) : [],
    extend: Array.isArray(m.extend) ? m.extend.map(String) : [],
    services: { web: { port: 3000, health: "/api/health", start: "npm run start", dev: "npm run dev", ...(m.services?.web ?? {}) } },
    database: m.database,
    ci: Array.isArray(m.ci) ? m.ci.filter((s) => s && s.run).map((s) => ({ name: String(s.name ?? s.run), run: String(s.run) })) : [],
    env: { required: m.env?.required ?? [], optional: m.env?.optional ?? [], secret: m.env?.secret ?? [] },
    billing: {
      currency: String(m.billing?.currency ?? "EUR"),
      plans: Array.isArray(m.billing?.plans) && m.billing.plans.length
        ? m.billing.plans.map((p) => ({ id: String(p.id), name: String(p.name ?? p.id), price_monthly: Number(p.price_monthly) || 0 }))
        : DEFAULT_PLANS,
    },
  };
}

export async function readManifest(dir: string): Promise<Manifest> {
  return parseManifest(await readFile(path.join(dir, "cyber.yaml"), "utf8"));
}

/** Un motif glob (`src/core/**`, `*.sql`) en expression régulière. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") { re += ".*"; i++; if (glob[i + 1] === "/") i++; }
      else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function matchesAny(file: string, globs: string[]): boolean {
  const f = file.replace(/\\/g, "/").replace(/^\.\//, "");
  return globs.some((g) => globToRegExp(g).test(f));
}

/**
 * Les fichiers que produisent les outils du template (drizzle-kit écrit le journal
 * et les instantanés des migrations à chaque `npm run db:generate`) : jamais à la
 * main, jamais une infraction au noyau, jamais posés ni retirés par une mise à jour
 * (ce sont ceux de l'application, même si un manifeste les range dans `locked`).
 */
export const GENERATED = ["drizzle/meta/**"];
export const isGenerated = (file: string) => matchesAny(file, GENERATED);

/** Les fichiers d'un diff qui touchent le noyau verrouillé. */
export const lockedViolations = (files: string[], m: Manifest) => files.filter((f) => !isGenerated(f) && matchesAny(f, m.locked));

export interface TemplateInfo { id: string; name: string; version: string; framework?: string; description: string }

export async function listTemplates(): Promise<TemplateInfo[]> {
  const root = cfg.templatesDir();
  const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
  const out: TemplateInfo[] = [];
  for (const d of dirs) {
    if (!d.isDirectory() || !existsSync(path.join(root, d.name, "cyber.yaml"))) continue;
    const m = await readManifest(path.join(root, d.name));
    const readme = await readFile(path.join(root, d.name, "README.md"), "utf8").catch(() => "");
    out.push({ id: d.name, name: readme.match(/^#\s+(.+)$/m)?.[1] ?? d.name, version: m.version, framework: m.framework, description: readme.split(/\r?\n/).slice(1).find((l) => l.trim()) ?? "" });
  }
  return out;
}
