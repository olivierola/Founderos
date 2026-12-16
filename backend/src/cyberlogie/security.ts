// L'analyse de sécurité d'une application, sur la branche principale :
//   dépendances   npm audit (vulnérabilités connues des paquets) ;
//   secrets       des clés ou mots de passe écrits dans le code suivi par git ;
//   noyau         les fichiers verrouillés modifiés hors d'une mise à jour du template ;
//   variables     les secrets obligatoires absents en staging ou en production ;
//   migrations    les migrations destructives présentes sur main.
// Lancée à la main ou après chaque fusion (pilote automatique).

import { readFile } from "node:fs/promises";
import path from "node:path";
import { isDestructiveSql, isMigrationFile } from "./migrations.ts";
import { appPaths } from "./config.ts";
import { checkoutDetached, headSha, listTree, readFileAt } from "./git.ts";
import { cleanEnv, run } from "./exec.ts";
import { ensureDeps } from "./install.ts";
import { matchesAny, readManifest } from "./manifest.ts";
import { templateDir } from "./template.ts";
import { admin, getApp, insert, listEnvs, type AppRow } from "./store.ts";
import { resolveVars } from "./vars.ts";

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export interface Finding { check: "dependencies" | "secrets" | "core" | "variables" | "migrations"; severity: Severity; title: string; detail?: string; file?: string }
export interface ScanRow { id: string; app_id: string; sha: string | null; status: "running" | "passed" | "warning" | "failed"; findings: Finding[]; summary: Record<string, number>; created_at: string; finished_at: string | null }

const SECRET_PATTERNS: Array<{ re: RegExp; title: string }> = [
  { re: /sk_live_[0-9a-zA-Z]{16,}/, title: "Clé secrète Stripe (live)" },
  { re: /rk_live_[0-9a-zA-Z]{16,}/, title: "Clé restreinte Stripe (live)" },
  { re: /AKIA[0-9A-Z]{16}/, title: "Clé d'accès AWS" },
  { re: /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/, title: "Clé privée" },
  { re: /gh[pousr]_[0-9A-Za-z]{30,}/, title: "Jeton GitHub" },
  { re: /xox[baprs]-[0-9A-Za-z-]{10,}/, title: "Jeton Slack" },
  { re: /sk-[A-Za-z0-9_-]{32,}/, title: "Clé d'API de modèle (sk-…)" },
  { re: /postgres(ql)?:\/\/[^:\s/]+:[^@\s/]{6,}@(?!localhost|127\.0\.0\.1|db[:/])/, title: "URL de base avec mot de passe" },
];
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|ya?ml|env|md|sql|toml|txt)$/;

const running = new Set<string>();

export async function startScan(appId: string, userId: string | null): Promise<ScanRow> {
  const app = await getApp(appId);
  if (app.status !== "ready") throw new Error("l'application n'est pas prête");
  if (running.has(app.id)) {
    const { data } = await admin().from("cl_scans").select("*").eq("app_id", app.id).eq("status", "running").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (data) return data as ScanRow;
  }
  const sha = await headSha(appPaths(app.id).repo, app.default_branch);
  const scan = await insert<ScanRow>("cl_scans", { app_id: app.id, sha, status: "running", created_by: userId });
  running.add(app.id);
  void scanApp(app, scan.id, sha)
    .catch(async (e) => {
      await admin().from("cl_scans").update({ status: "failed", findings: [{ check: "dependencies", severity: "info", title: "Analyse interrompue", detail: e instanceof Error ? e.message : String(e) }], finished_at: new Date().toISOString() }).eq("id", scan.id);
    })
    .finally(() => running.delete(app.id));
  return scan;
}

async function scanApp(app: AppRow, scanId: string, sha: string) {
  const p = appPaths(app.id);
  const findings: Finding[] = [];
  const tree = (await listTree(p.repo, sha)).filter((e) => e.type === "blob");

  // Secrets dans le code suivi.
  for (const f of tree) {
    if (!TEXT.test(f.path) || (f.size ?? 0) > 400_000 || f.path.endsWith("package-lock.json") || f.path === ".env.example") continue;
    const text = await readFileAt(p.repo, sha, f.path).catch(() => "");
    for (const s of SECRET_PATTERNS) {
      const m = text.match(s.re);
      if (m) {
        const line = text.slice(0, m.index).split("\n").length;
        findings.push({ check: "secrets", severity: "critical", title: s.title, file: `${f.path}:${line}`, detail: "À retirer du code et à révoquer : posez-la en variable secrète (Exploiter › Variables)." });
      }
    }
  }

  // Le noyau du template, comparé à la version de l'application.
  const manifest = await readManifest(p.repo);
  const tdir = templateDir(app.template);
  const tplManifest = await readManifest(tdir).catch(() => null);
  if (tplManifest && tplManifest.version === app.template_version) {
    for (const f of tree.filter((e) => matchesAny(e.path, manifest.locked))) {
      const mine = await readFileAt(p.repo, sha, f.path).catch(() => null);
      const ref = await readFile(path.join(tdir, f.path), "utf8").catch(() => null);
      if (ref === null) findings.push({ check: "core", severity: "medium", title: "Fichier ajouté au noyau verrouillé", file: f.path });
      else if (mine !== null && mine.replace(/\r\n/g, "\n") !== ref.replace(/\r\n/g, "\n") && f.path !== "package.json") {
        findings.push({ check: "core", severity: "medium", title: "Noyau verrouillé modifié", file: f.path, detail: "Ce fichier diffère du template : la prochaine mise à jour le remplacera." });
      }
    }
  }

  // Les migrations destructives présentes sur main.
  for (const f of tree.filter((e) => isMigrationFile(e.path))) {
    const sql = await readFileAt(p.repo, sha, f.path).catch(() => "");
    if (isDestructiveSql(sql)) findings.push({ check: "migrations", severity: "low", title: "Migration destructive", file: f.path, detail: "Elle supprime ou réécrit des données : la production demande une validation et une sauvegarde avant de l'appliquer." });
  }

  // Les variables obligatoires des environnements déployés.
  for (const env of (await listEnvs(app.id)).filter((e) => e.kind !== "preview")) {
    const vars = await resolveVars(app.id, env.id).catch(() => ({} as Record<string, string>));
    for (const key of manifest.env.required.filter((k) => k !== "DATABASE_URL")) {
      if (!vars[key]) findings.push({ check: "variables", severity: env.kind === "production" ? "high" : "medium", title: `${key} absente en ${env.name}`, detail: "Posez-la dans Exploiter › Variables." });
    }
    if (env.kind === "production" && !vars.STRIPE_SECRET_KEY) findings.push({ check: "variables", severity: "info", title: "Paiements non configurés en production", detail: "STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET et les prix des plans (Business › Revenus)." });
  }

  // Les dépendances : npm audit dans un dossier à jour de main.
  const dir = path.join(p.envs, "scan");
  await checkoutDetached(p.repo, dir, sha);
  await ensureDeps(dir);
  const audit = await run("npm audit --json --omit=dev", { cwd: dir, env: cleanEnv(), timeoutMs: 3 * 60_000 });
  try {
    const json = JSON.parse(audit.output.slice(audit.output.indexOf("{"))) as { vulnerabilities?: Record<string, { severity: string; via: Array<string | { title?: string; url?: string }>; fixAvailable?: unknown; range?: string }> };
    for (const [name, v] of Object.entries(json.vulnerabilities ?? {})) {
      const via = v.via.find((x) => typeof x === "object") as { title?: string; url?: string } | undefined;
      findings.push({
        check: "dependencies", severity: (["critical", "high", "medium", "low"].includes(v.severity) ? (v.severity === "moderate" ? "medium" : v.severity) : "medium") as Severity,
        title: `${name}${v.range ? ` (${v.range})` : ""}${via?.title ? ` : ${via.title}` : ""}`,
        detail: [via?.url, v.fixAvailable ? "Correctif disponible (npm audit fix)." : "Pas de correctif publié."].filter(Boolean).join(" "),
      });
    }
  } catch {
    findings.push({ check: "dependencies", severity: "info", title: "Audit des dépendances indisponible", detail: audit.output.trim().slice(-300) || "npm audit n'a pas répondu (registre npm injoignable ?)" });
  }

  const summary: Record<string, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) summary[f.severity] = (summary[f.severity] ?? 0) + 1;
  const status = summary.critical || summary.high ? "failed" : summary.medium || summary.low ? "warning" : "passed";
  const order: Severity[] = ["critical", "high", "medium", "low", "info"];
  findings.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  await admin().from("cl_scans").update({ status, findings, summary, finished_at: new Date().toISOString() }).eq("id", scanId);
}
