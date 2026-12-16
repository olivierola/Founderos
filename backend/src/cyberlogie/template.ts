// Les mises à jour du template d'une application (« passer à Cyber Base 1.1 »).
//
// Le template vit dans cyberlogie/templates/<id> (sa version dans cyber.yaml,
// ses notes dans CHANGELOG.md). Une mise à jour est une tâche d'agent de nature
// « upgrade » : Cyberlogie pose d'abord le nouveau noyau (les fichiers des
// motifs `locked`) et aligne les dépendances du package.json, en un commit à
// lui ; l'agent adapte ensuite les fonctionnalités de l'application jusqu'à ce
// que typecheck, tests et build passent. La revue humaine reste la même.

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile, copyFile } from "node:fs/promises";
import path from "node:path";
import { cfg } from "./config.ts";
import { compareVersions, isGenerated, matchesAny, readManifest } from "./manifest.ts";
import type { AppRow } from "./store.ts";

const SKIP = new Set(["node_modules", ".next", ".next-ci", ".data", ".git", "test-results", "playwright-report"]);

async function walk(root: string, rel = ""): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])) {
    if (SKIP.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...await walk(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

export const templateDir = (id: string) => path.join(cfg.templatesDir(), id);

export interface ChangelogEntry { version: string; date: string | null; notes: string }

/** Les entrées du CHANGELOG.md du template (« ## 1.1.0 · 2026-12-11 »). */
export async function templateChangelog(id: string): Promise<ChangelogEntry[]> {
  const text = await readFile(path.join(templateDir(id), "CHANGELOG.md"), "utf8").catch(() => "");
  const out: ChangelogEntry[] = [];
  for (const block of text.split(/^## /m).slice(1)) {
    const [head, ...rest] = block.split(/\r?\n/);
    const m = head!.match(/^(\d+\.\d+\.\d+)(?:\s*[·-]\s*(\S+))?/);
    if (m) out.push({ version: m[1]!, date: m[2] ?? null, notes: rest.join("\n").trim() });
  }
  return out;
}

export interface TemplateStatus { template: string; current: string; latest: string; upgradable: boolean; changes: ChangelogEntry[] }

export async function templateStatus(app: AppRow): Promise<TemplateStatus> {
  const dir = templateDir(app.template);
  const latest = existsSync(path.join(dir, "cyber.yaml")) ? (await readManifest(dir)).version : app.template_version;
  const changes = (await templateChangelog(app.template)).filter((c) => compareVersions(c.version, app.template_version) > 0);
  return { template: app.template, current: app.template_version, latest, upgradable: compareVersions(latest, app.template_version) > 0, changes };
}

/**
 * Pose le noyau du template dans le dossier de travail : les fichiers des
 * motifs verrouillés (ajoutés, remplacés, retirés) et les versions de
 * dépendances du template. Rend la liste des fichiers changés.
 */
export async function applyTemplate(wt: string, templateId: string): Promise<{ files: string[]; dependencies: string[] }> {
  const src = templateDir(templateId);
  const manifest = await readManifest(src);
  const locked = manifest.locked;
  const files: string[] = [];
  const tplFiles = (await walk(src)).filter((f) => matchesAny(f, locked) && !isGenerated(f));
  for (const f of tplFiles) {
    const from = path.join(src, f);
    const to = path.join(wt, f);
    const before = await readFile(to).catch(() => null);
    const after = await readFile(from);
    if (before && before.equals(after)) continue;
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    files.push(f);
  }
  // Les fichiers du noyau que la nouvelle version n'a plus.
  const keep = new Set(tplFiles);
  for (const f of (await walk(wt)).filter((x) => matchesAny(x, locked) && !isGenerated(x))) {
    if (keep.has(f)) continue;
    await rm(path.join(wt, f), { force: true });
    files.push(f);
  }
  // Les dépendances : les versions du template l'emportent, celles ajoutées par l'application restent.
  const dependencies: string[] = [];
  const tplPkg = JSON.parse(await readFile(path.join(src, "package.json"), "utf8")) as Record<string, Record<string, string> | unknown>;
  const pkgPath = path.join(wt, "package.json");
  const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as Record<string, unknown>;
  for (const field of ["dependencies", "devDependencies"] as const) {
    const want = (tplPkg[field] ?? {}) as Record<string, string>;
    const have = { ...((pkg[field] ?? {}) as Record<string, string>) };
    for (const [name, version] of Object.entries(want)) {
      if (have[name] !== version) { dependencies.push(`${name}@${version}`); have[name] = version; }
    }
    pkg[field] = Object.fromEntries(Object.entries(have).sort(([a], [b]) => a.localeCompare(b)));
  }
  // Les versions imposées à tout l'arbre (correctifs de sécurité) : celles du template l'emportent.
  const forced = (tplPkg.overrides ?? {}) as Record<string, unknown>;
  if (Object.keys(forced).length) {
    const have = { ...((pkg.overrides ?? {}) as Record<string, unknown>) };
    for (const [name, version] of Object.entries(forced)) {
      if (JSON.stringify(have[name]) !== JSON.stringify(version)) { dependencies.push(`${name}@${typeof version === "string" ? version : "…"} (imposé)`); have[name] = version; }
    }
    pkg.overrides = have;
  }
  for (const [k, v] of Object.entries((tplPkg.scripts ?? {}) as Record<string, string>)) {
    const scripts = (pkg.scripts ?? {}) as Record<string, string>;
    if (!(k in scripts)) { scripts[k] = v; pkg.scripts = scripts; }
  }
  if (dependencies.length) {
    await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
    files.push("package.json");
  }
  return { files, dependencies };
}
