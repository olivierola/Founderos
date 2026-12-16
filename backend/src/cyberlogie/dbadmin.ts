// L'onglet Base de données : Cyberlogie interroge l'application elle-même
// (/api/cyber-admin/db, noyau du template, jeton CYBER_ADMIN_TOKEN propre à
// l'environnement). Même chemin pour PGlite en local et Postgres ailleurs.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { appPaths } from "./config.ts";
import { envPort, envRuntime, startEnvironment, stopEnvironment } from "./envs.ts";
import { run } from "./exec.ts";
import { getApp, getEnv, type EnvRow } from "./store.ts";
import { resolveVars } from "./vars.ts";

async function endpoint(env: EnvRow): Promise<{ url: string; token: string }> {
  const vars = await resolveVars(env.app_id, env.id);
  const token = vars.CYBER_ADMIN_TOKEN;
  if (!token) throw new Error("cet environnement n'a pas de jeton d'administration");
  const port = envPort(env.id);
  if (port) return { url: `http://127.0.0.1:${port}/api/cyber-admin/db`, token };
  if (env.url?.startsWith("https://")) return { url: `${env.url}/api/cyber-admin/db`, token };
  throw new Error("l'environnement ne tourne pas : démarrez-le pour voir sa base");
}

export async function dbCall(envId: string, body: Record<string, unknown>): Promise<unknown> {
  const env = await getEnv(envId);
  const { url, token } = await endpoint(env);
  const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${r.status}`);
  return data;
}

export async function backupEnv(envId: string): Promise<{ file: string; size: number }> {
  const env = await getEnv(envId);
  const { url, token } = await endpoint(env);
  const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ op: "backup" }), signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  const dir = path.join(appPaths(env.app_id).backups, env.id);
  await mkdir(dir, { recursive: true });
  const file = `${new Date().toISOString().replace(/[:.]/g, "-")}.tar.gz`;
  await writeFile(path.join(dir, file), buf);
  return { file, size: buf.length };
}

export async function listBackups(envId: string) {
  const env = await getEnv(envId);
  const dir = path.join(appPaths(env.app_id).backups, env.id);
  const files = await readdir(dir).catch(() => [] as string[]);
  const out = [];
  for (const f of files.filter((x) => x.endsWith(".tar.gz")).sort().reverse()) out.push({ file: f, size: (await stat(path.join(dir, f))).size });
  return out;
}

/** Restaure une sauvegarde PGlite : arrêt, ancienne base mise de côté, nouvelle base, redémarrage. */
export async function restoreBackup(envId: string, file: string) {
  if (!/^[\w.-]+\.tar\.gz$/.test(file)) throw new Error("fichier invalide");
  const env = await getEnv(envId);
  const app = await getApp(env.app_id);
  const vars = await resolveVars(app.id, env.id);
  if (vars.DATABASE_URL && !vars.DATABASE_URL.startsWith("pglite://")) throw new Error("sur Postgres, restaurez depuis le service managé");
  const p = appPaths(app.id);
  const archive = path.join(p.backups, env.id, file);
  if (!existsSync(archive)) throw new Error("sauvegarde introuvable");
  const dbDir = path.join(p.data, env.id, "db");
  const slot = env.kind === "preview" ? p.repo : path.join(p.envs, `${env.name}-${String(env.settings.slot ?? "a")}`);
  const wasRunning = envRuntime(env.id).running;
  if (wasRunning) await stopEnvironment(env.id);
  if (existsSync(dbDir)) await rename(dbDir, `${dbDir}.avant-${Date.now()}`);
  // Le PGlite de l'application elle-même (même version que sa base).
  const code = `import { PGlite } from "@electric-sql/pglite"; import { readFileSync } from "node:fs"; const blob = new Blob([readFileSync(${JSON.stringify(archive)})]); const db = await PGlite.create(${JSON.stringify(dbDir)}, { loadDataDir: blob }); await db.query("select 1"); await db.close();`;
  // Le script vit dans le dossier de l'application : ses imports y trouvent son PGlite.
  const script = path.join(slot, ".cyberlogie-restore.mjs");
  await writeFile(script, code);
  const r = await run("node .cyberlogie-restore.mjs", { cwd: slot, timeoutMs: 120_000 });
  await rm(script, { force: true });
  if (r.code !== 0) throw new Error(`restauration : ${r.output.slice(-1000)}`);
  if (wasRunning) await startEnvironment(env.id);
  return { restored: file };
}

export const readBackup = async (envId: string, file: string) => {
  const env = await getEnv(envId);
  if (!/^[\w.-]+\.tar\.gz$/.test(file)) throw new Error("fichier invalide");
  return readFile(path.join(appPaths(env.app_id).backups, env.id, file));
};
