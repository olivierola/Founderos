// Les environnements d'une application et leurs déploiements.
//
//   preview     le serveur de dev sur la branche main du dépôt (rechargement à
//               chaud à chaque fusion) ; un aperçu par tâche d'agent aussi.
//   staging     déployé à chaque fusion (auto_deploy), sur la cible de l'app ;
//   production  déployé sur validation (requires_approval).
//
// Cible « local » (Cyber Cloud en local) : deux emplacements par environnement
// (a et b). Le nouveau commit est construit dans l'emplacement libre pendant que
// l'ancien sert encore ; migrations, démarrage, contrôle de santé, bascule du
// routeur, puis arrêt de l'ancien. Avec PGlite (un seul processus par base),
// l'ancien s'arrête avant les migrations et repart si la nouvelle version échoue.
//
// Cible « kubernetes » (OVH Managed Kubernetes, ou le cluster du client) :
// image, secret, `helm upgrade --install` du chart du template, avec les
// ressources de l'environnement (réplicas, CPU, mémoire).
// Cible « compose » (un hôte Docker du client) : image, puis par SSH le
// compose du template, ses variables et `docker compose up -d`.
//
// Une migration destructive (migrations.ts) vers la production demande
// toujours une validation, et la base est sauvegardée avant les migrations.

import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { decryptSecret } from "../edge/_shared/crypto.ts";
import { appPaths, cfg, envHost, envUrl } from "./config.ts";
import { cleanEnv, q, run } from "./exec.ts";
import { changedFiles, checkoutDetached, headSha, readFileAt } from "./git.ts";
import { ensureDeps } from "./install.ts";
import { readManifest } from "./manifest.ts";
import { isDestructiveSql, isMigrationFile } from "./migrations.ts";
import { allocatePort, isRunning, processLogs, releasePort, startProcess, stopProcess, waitHealthy } from "./processes.ts";
import { setRoute } from "./proxy.ts";
import {
  admin, DeployLog, getApp, getDeployment, getEnv, getTask, insert, listEnvs, updateDeployment, updateEnv,
  type AppRow, type DeploymentRow, type EnvRow,
} from "./store.ts";
import { resolveVars } from "./vars.ts";

/** Ce qui tourne pour chaque environnement : sa clé de processus, son port, son emplacement. */
const live = new Map<string, { key: string; port: number; slot?: "a" | "b" }>();
const chains = new Map<string, Promise<unknown>>();

function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(key, next.catch(() => {}));
  return next;
}

export const taskHostLabel = (taskId: string) => `task-${taskId.slice(0, 8)}`;

async function verifiedDomains(envId: string): Promise<string[]> {
  const { data } = await admin().from("cl_domains").select("hostname").eq("environment_id", envId).eq("status", "verified");
  return ((data ?? []) as Array<{ hostname: string }>).map((d) => d.hostname);
}

/** L'environnement d'exécution d'une application : ses variables, puis celles de Cyberlogie. */
export async function appProcessEnv(app: AppRow, env: EnvRow, port: number, over: { url?: string; dbDir?: string } = {}): Promise<Record<string, string>> {
  const vars = await resolveVars(app.id, env.id);
  const url = over.url ?? envUrl(app.slug, env.name);
  const domains = await verifiedDomains(env.id);
  const dbDir = over.dbDir ?? path.join(appPaths(app.id).data, env.id, "db");
  return cleanEnv({
    APP_NAME: app.name,
    ...vars,
    PORT: String(port),
    APP_URL: url,
    DATABASE_URL: vars.DATABASE_URL || `pglite://${dbDir}`,
    TRUSTED_ORIGINS: [url, `http://localhost:${port}`, `http://127.0.0.1:${port}`, ...domains.flatMap((d) => [`https://${d}`, `http://${d}`])].join(","),
  });
}

// ── L'aperçu ─────────────────────────────────────────────────────────────────

async function launchDev(key: string, host: string, cwd: string, envVars: Record<string, string>, port: number) {
  startProcess(key, { command: `npm run dev -- -p ${port}`, cwd, env: envVars, port });
  setRoute(host, port);
}

export async function startPreview(envId: string): Promise<EnvRow> {
  return serial(envId, async () => {
    const env = await getEnv(envId);
    const app = await getApp(env.app_id);
    if (env.kind !== "preview") throw new Error("seul l'environnement d'aperçu tourne en serveur de dev");
    const key = `env:${env.id}`;
    if (isRunning(key)) return env;
    const p = appPaths(app.id);
    const { last_error: _drop, ...settings } = env.settings ?? {};
    await updateEnv(env.id, { status: "starting", settings });
    // La raison d'un échec reste lisible dans l'interface (pas seulement « arrêté »).
    const fail = (why: string) => updateEnv(env.id, { status: "failed", settings: { ...settings, last_error: why.slice(-2000) } }).catch(() => {});
    try {
      await ensureDeps(p.repo);
      const port = await allocatePort();
      const url = envUrl(app.slug, env.name);
      await launchDev(key, envHost(app.slug, env.name), p.repo, await appProcessEnv(app, env, port), port);
      live.set(env.id, { key, port });
      await updateEnv(env.id, { status: "starting", port, url });
      void waitHealthy(key, `http://127.0.0.1:${port}/api/health`, 240_000).then(async (h) => {
        if (h.ok) await updateEnv(env.id, { status: "running" }).catch(() => {});
        else { await stopProcess(key).catch(() => {}); await fail(h.error ?? "le serveur de dev ne répond pas"); }
      });
    } catch (e) {
      await fail(e instanceof Error ? e.message : String(e));
      throw e;
    }
    return getEnv(env.id);
  });
}

/** L'aperçu d'une tâche : le serveur de dev dans son worktree, avec sa propre base. */
export async function startTaskPreview(taskId: string): Promise<{ url: string; port: number }> {
  const task = await getTask(taskId);
  const app = await getApp(task.app_id);
  const wt = path.join(appPaths(app.id).worktrees, task.id);
  if (!existsSync(wt)) throw new Error("le dossier de travail de la tâche n'existe plus (fusionnée ou rejetée)");
  const key = `task:${task.id}`;
  const host = `${taskHostLabel(task.id)}--${app.slug}.${cfg.domain()}`;
  const url = `http://${host}:${cfg.proxyPort()}`;
  const existing = live.get(key);
  if (existing && isRunning(key)) return { url, port: existing.port };
  const preview = (await listEnvs(app.id)).find((e) => e.kind === "preview");
  if (!preview) throw new Error("pas d'environnement d'aperçu");
  await ensureDeps(wt);
  const port = await allocatePort();
  await launchDev(key, host, wt, await appProcessEnv(app, preview, port, { url, dbDir: path.join(wt, ".data", "db") }), port);
  live.set(key, { key, port });
  return { url, port };
}

export async function stopTaskPreview(taskId: string) {
  const key = `task:${taskId}`;
  const l = live.get(key);
  await stopProcess(key);
  live.delete(key);
  if (l) {
    const task = await getTask(taskId).catch(() => null);
    const app = task ? await getApp(task.app_id).catch(() => null) : null;
    if (app) setRoute(`${taskHostLabel(taskId)}--${app.slug}.${cfg.domain()}`, null);
  }
}

export function taskPreviewState(taskId: string) {
  const key = `task:${taskId}`;
  return { running: isRunning(key), logs: processLogs(key, 200) };
}

// ── Les déploiements ─────────────────────────────────────────────────────────

/** Les migrations destructives que ce commit apporterait à l'environnement (depuis ce qui y tourne). */
async function destructiveBetween(app: AppRow, env: EnvRow, sha: string): Promise<string[]> {
  if (!env.current_deployment_id) return [];
  const current = await getDeployment(env.current_deployment_id).catch(() => null);
  if (!current?.sha || current.sha === sha) return [];
  const repo = appPaths(app.id).repo;
  const files = (await changedFiles(repo, current.sha, sha).catch(() => [])).filter(isMigrationFile);
  const out: string[] = [];
  for (const f of files) if (isDestructiveSql(await readFileAt(repo, sha, f).catch(() => ""))) out.push(f);
  return out;
}

export async function requestDeploy(envId: string, opts: { sha?: string; userId?: string | null; rollbackOf?: string | null; skipApproval?: boolean; releaseId?: string | null } = {}): Promise<DeploymentRow> {
  const env = await getEnv(envId);
  const app = await getApp(env.app_id);
  if (env.kind === "preview") throw new Error("l'aperçu ne se déploie pas : il suit la branche main");
  const sha = opts.sha ?? await headSha(appPaths(app.id).repo, env.branch);
  const destructive = opts.rollbackOf ? [] : await destructiveBetween(app, env, sha);
  const wait = (env.requires_approval || (env.kind === "production" && destructive.length > 0)) && !opts.skipApproval;
  const dep = await insert<DeploymentRow>("cl_deployments", {
    app_id: app.id, environment_id: env.id, sha, ref: env.branch, status: wait ? "awaiting_approval" : "queued",
    requested_by: opts.userId ?? null, rollback_of: opts.rollbackOf ?? null, release_id: opts.releaseId ?? null, destructive,
  });
  if (!wait) void executeDeployment(dep.id);
  return dep;
}

export async function approveDeployment(depId: string, userId: string): Promise<DeploymentRow> {
  const dep = await getDeployment(depId);
  if (dep.status !== "awaiting_approval") throw new Error("ce déploiement n'attend pas de validation");
  await updateDeployment(dep.id, { status: "queued", approved_by: userId, approved_at: new Date().toISOString() } as Partial<DeploymentRow>);
  void executeDeployment(dep.id);
  return getDeployment(dep.id);
}

export async function cancelDeployment(depId: string) {
  const dep = await getDeployment(depId);
  if (dep.status !== "awaiting_approval" && dep.status !== "queued") throw new Error("seul un déploiement en attente s'annule");
  await updateDeployment(dep.id, { status: "cancelled", finished_at: new Date().toISOString() });
}

/** Revenir au commit d'un déploiement passé (sans validation : c'est un retour arrière). */
export async function rollbackTo(depId: string, userId: string | null) {
  const dep = await getDeployment(depId);
  if (!dep.sha) throw new Error("ce déploiement n'a pas de commit");
  return requestDeploy(dep.environment_id, { sha: dep.sha, userId, rollbackOf: dep.id, skipApproval: true });
}

async function targetOf(env: EnvRow, app: AppRow) {
  const id = env.target_id ?? app.target_id;
  if (!id) return null;
  const { data } = await admin().from("cl_targets").select("*").eq("id", id).maybeSingle();
  return data as { id: string; kind: "local" | "kubernetes" | "compose"; config: Record<string, string>; secret_ciphertext: string | null; secret_iv: string | null } | null;
}

export function executeDeployment(depId: string): Promise<void> {
  return getDeployment(depId).then((d) => serial(d.environment_id, () => deploy(depId))).catch((e) => {
    console.error("[cyberlogie] déploiement :", e instanceof Error ? e.message : e);
  });
}

async function deploy(depId: string) {
  const dep = await getDeployment(depId);
  if (dep.status !== "queued") return;
  const env = await getEnv(dep.environment_id);
  const app = await getApp(env.app_id);
  const log = new DeployLog(dep.id, dep.log);
  const target = await targetOf(env, app);
  await updateDeployment(dep.id, { status: "building", started_at: new Date().toISOString() });
  await updateEnv(env.id, { status: "deploying" });
  try {
    if (target && target.kind !== "local") await deployRemote(app, env, dep, target, log);
    else await deployLocal(app, env, dep, log);
  } catch (e) {
    log.line(`ÉCHEC : ${e instanceof Error ? e.message : String(e)}`);
    await log.flush();
    await updateDeployment(dep.id, { status: "failed", finished_at: new Date().toISOString() });
    await updateEnv(env.id, { status: live.has(env.id) && isRunning(live.get(env.id)!.key) ? "running" : "failed" });
  }
}

/** Démarre un emplacement déjà construit et attend qu'il soit sain. */
async function startSlot(app: AppRow, env: EnvRow, slot: "a" | "b", log?: DeployLog): Promise<{ key: string; port: number }> {
  const dir = path.join(appPaths(app.id).envs, `${env.name}-${slot}`);
  if (!existsSync(path.join(dir, ".next"))) throw new Error(`l'emplacement ${slot} n'est pas construit`);
  const port = await allocatePort();
  const key = `env:${env.id}:${slot}`;
  const vars = await appProcessEnv(app, env, port);
  startProcess(key, { command: `npm run start -- -p ${port}`, cwd: dir, env: { ...vars, NODE_ENV: "production" }, port });
  log?.line(`Démarrage sur le port ${port}`);
  const health = await waitHealthy(key, `http://127.0.0.1:${port}/api/health`, 120_000);
  if (!health.ok) {
    await stopProcess(key);
    releasePort(port);
    throw new Error(`contrôle de santé : ${health.error}`);
  }
  return { key, port };
}

async function deployLocal(app: AppRow, env: EnvRow, dep: DeploymentRow, log: DeployLog) {
  const p = appPaths(app.id);
  const current = live.get(env.id);
  const oldSlot = current?.slot ?? (env.settings.slot as "a" | "b" | undefined);
  const slot: "a" | "b" = oldSlot === "a" ? "b" : "a";
  const dir = path.join(p.envs, `${env.name}-${slot}`);
  log.line(`Commit ${dep.sha?.slice(0, 8)} → emplacement ${slot}${dep.rollback_of ? " (retour arrière)" : ""}`);
  await checkoutDetached(p.repo, dir, dep.sha!);
  log.line("Dépendances…");
  const deps = await ensureDeps(dir);
  log.line(deps.cached ? "Dépendances à jour" : "Dépendances installées");

  // Le build, avec les variables de l'environnement (port provisoire : seul NEXT_PUBLIC_* compte ici).
  const buildEnv = await appProcessEnv(app, env, 0);
  log.line("Build…");
  const b = await run("npm run build", { cwd: dir, env: { ...buildEnv, NODE_ENV: "production" }, timeoutMs: 20 * 60_000 });
  log.output(b.output);
  if (b.code !== 0) throw new Error("le build a échoué");

  const manifest = await readManifest(dir);
  const pglite = buildEnv.DATABASE_URL.startsWith("pglite://");
  // La sauvegarde avant les migrations : toujours en production, et partout pour une migration destructive.
  if (manifest.database?.migrate && current && isRunning(current.key) && (env.kind === "production" || dep.destructive?.length)) {
    log.line("Sauvegarde de la base avant les migrations…");
    const { backupEnv } = await import("./dbadmin.ts");
    const saved = await backupEnv(env.id).catch((e) => { log.line(`sauvegarde impossible : ${e instanceof Error ? e.message : e}`); return null; });
    if (saved) {
      log.line(`Sauvegarde : ${saved.file} (${Math.round(saved.size / 1024)} Ko)`);
      await updateDeployment(dep.id, { backup_file: saved.file } as Partial<DeploymentRow>);
    } else if (dep.destructive?.length) {
      throw new Error("pas de sauvegarde : une migration destructive ne s'applique pas sans elle");
    }
  }
  if (dep.destructive?.length) log.line(`Migrations destructives : ${dep.destructive.join(", ")}`);
  await updateDeployment(dep.id, { status: "migrating" });
  // PGlite : un seul processus par base. L'ancienne version s'arrête le temps de la bascule.
  if (pglite && current) {
    log.line("Arrêt de l'ancienne version (base PGlite : un processus à la fois)");
    await stopProcess(current.key);
  }
  const restoreOld = async () => {
    if (pglite && current && oldSlot) {
      log.line(`Redémarrage de l'ancienne version (emplacement ${oldSlot})`);
      const back = await startSlot(app, env, oldSlot).catch((e) => { log.line(`l'ancienne version ne repart pas : ${e instanceof Error ? e.message : e}`); return null; });
      if (back) { live.set(env.id, { ...back, slot: oldSlot }); setRoute(envHost(app.slug, env.name), back.port); }
      else { live.delete(env.id); setRoute(envHost(app.slug, env.name), null); }
    }
  };
  if (manifest.database?.migrate) {
    log.line(`Migrations : ${manifest.database.migrate}`);
    const m = await run(manifest.database.migrate, { cwd: dir, env: buildEnv, timeoutMs: 10 * 60_000 });
    log.output(m.output);
    if (m.code !== 0) { await restoreOld(); throw new Error("les migrations ont échoué"); }
  }

  await updateDeployment(dep.id, { status: "starting" });
  let started: { key: string; port: number };
  try {
    started = await startSlot(app, env, slot, log);
  } catch (e) {
    await restoreOld();
    throw e;
  }
  const url = envUrl(app.slug, env.name);
  setRoute(envHost(app.slug, env.name), started.port);
  live.set(env.id, { ...started, slot });
  if (!pglite && current) await stopProcess(current.key);
  log.line(`En ligne : ${url}`);
  await log.flush();

  await admin().from("cl_deployments").update({ status: "superseded" }).eq("environment_id", env.id).eq("status", "live").neq("id", dep.id);
  await updateDeployment(dep.id, { status: "live", url, finished_at: new Date().toISOString() });
  await updateEnv(env.id, { status: "running", port: started.port, url, current_deployment_id: dep.id, settings: { ...env.settings, slot } });
}

type Target = NonNullable<Awaited<ReturnType<typeof targetOf>>>;

/** Les ressources d'un environnement (cibles distantes). */
export interface EnvResources { replicas?: number; cpu?: string; memory?: string }
export const resourcesOf = (env: EnvRow): EnvResources => (env.settings?.resources ?? {}) as EnvResources;

async function deployRemote(app: AppRow, env: EnvRow, dep: DeploymentRow, target: Target, log: DeployLog) {
  if (target.kind === "compose") return deployCompose(app, env, dep, target, log);
  if (target.kind !== "kubernetes") throw new Error(`cible ${target.kind} : pas prise en charge`);
  return deployKubernetes(app, env, dep, target, log);
}

async function requireTools(tools: string[]) {
  for (const tool of tools) {
    const r = await run(tool, { cwd: os.tmpdir(), env: cleanEnv(), timeoutMs: 20_000 });
    if (r.code !== 0) throw new Error(`« ${tool.split(" ")[0]} » est nécessaire sur l'hôte de Cyberlogie pour cette cible (non trouvé).`);
  }
}

/** Un hôte Docker du client, par SSH : image poussée au registre, compose du template, variables, up -d. */
async function deployCompose(app: AppRow, env: EnvRow, dep: DeploymentRow, target: Target, log: DeployLog) {
  const c = target.config ?? {};
  const host = String(c.host ?? "");
  const user = String(c.user ?? "root");
  const sshPort = String(c.ssh_port ?? "22");
  const registry = String(c.registry ?? "").replace(/\/$/, "");
  if (!host) throw new Error("la cible n'a pas d'hôte (config.host)");
  if (!registry) throw new Error("la cible n'a pas de registre d'images (config.registry)");
  if (!target.secret_ciphertext || !target.secret_iv) throw new Error("la cible n'a pas de clé SSH");
  await requireTools(["docker version --format {{.Client.Version}}", "ssh -V"]);
  const project = `${app.slug}-${env.name}`.slice(0, 50);
  const image = `${registry}/${app.slug}`;
  const tag = dep.sha!.slice(0, 12);
  const webPort = String(Number(c.base_port ?? 3000) + (env.kind === "production" ? 0 : env.kind === "staging" ? 1 : 2));
  const publicUrl = c.base_domain ? `https://${env.kind === "production" ? app.slug : `${env.name}-${app.slug}`}.${c.base_domain}` : `http://${host}:${webPort}`;
  log.line(`Cible Docker ${user}@${host}, projet ${project}, image ${image}:${tag}`);
  const p = appPaths(app.id);
  const dir = path.join(p.envs, `${env.name}-compose`);
  await checkoutDetached(p.repo, dir, dep.sha!);
  const tmp = await mkdtemp(path.join(os.tmpdir(), "cyberlogie-"));
  try {
    const key = path.join(tmp, "id_key");
    await writeFile(key, (await decryptSecret(target.secret_ciphertext, target.secret_iv)).replace(/\r\n/g, "\n").trimEnd() + "\n", { mode: 0o600 });
    const sshOpts = `-i ${q(key)} -o StrictHostKeyChecking=accept-new -o BatchMode=yes`;
    const step = async (label: string, cmd: string, cwd = dir) => {
      log.line(label);
      const r = await run(cmd, { cwd, env: cleanEnv(), timeoutMs: 20 * 60_000 });
      log.output(r.output);
      if (r.code !== 0) throw new Error(`${label} : échec`);
    };
    await step("Image…", `docker build -t ${q(`${image}:${tag}`)} .`);
    await step("Envoi au registre…", `docker push ${q(`${image}:${tag}`)}`);
    const vars = await resolveVars(app.id, env.id);
    const dbPassword = vars.COMPOSE_DB_PASSWORD || (await import("node:crypto")).createHash("sha256").update(`${target.id}:${app.id}:${env.id}:${vars.BETTER_AUTH_SECRET ?? ""}`).digest("hex").slice(0, 32);
    const appEnv = Object.entries({ ...vars, APP_URL: publicUrl, TRUSTED_ORIGINS: publicUrl }).filter(([k]) => k !== "DATABASE_URL").map(([k, v]) => `${k}=${String(v).replace(/\n/g, "\\n")}`).join("\n");
    await writeFile(path.join(tmp, ".env"), appEnv + "\n", { mode: 0o600 });
    await writeFile(path.join(tmp, ".cyber.env"), `IMAGE=${image}:${tag}\nDB_PASSWORD=${dbPassword}\nWEB_PORT=${webPort}\n`, { mode: 0o600 });
    const remoteDir = `cyber/${project}`;
    const at = `${user}@${host}`;
    await step("Dossier sur l'hôte…", `ssh ${sshOpts} -p ${sshPort} ${q(at)} ${q(`mkdir -p ${remoteDir}`)}`, tmp);
    await step("Fichiers…", `scp ${sshOpts} -P ${sshPort} ${q(path.join(dir, "deploy", "compose.yaml"))} ${q(path.join(tmp, ".env"))} ${q(path.join(tmp, ".cyber.env"))} ${q(`${at}:${remoteDir}/`)}`, tmp);
    await step("docker compose up…", `ssh ${sshOpts} -p ${sshPort} ${q(at)} ${q(`cd ${remoteDir} && docker compose --env-file .cyber.env -p ${project} -f compose.yaml up -d --pull always --remove-orphans`)}`, tmp);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  await log.flush();
  await admin().from("cl_deployments").update({ status: "superseded" }).eq("environment_id", env.id).eq("status", "live").neq("id", dep.id);
  await updateDeployment(dep.id, { status: "live", url: publicUrl, finished_at: new Date().toISOString() });
  await updateEnv(env.id, { status: "running", url: publicUrl, current_deployment_id: dep.id });
}

/** Kubernetes (OVH Managed Kubernetes ou le cluster du client) : image, secret, chart Helm. */
async function deployKubernetes(app: AppRow, env: EnvRow, dep: DeploymentRow, target: Target, log: DeployLog) {
  const cfgT = target.config ?? {};
  const registry = String(cfgT.registry ?? "");
  const ns = `${cfgT.namespace_prefix ?? "cyber"}-${app.slug}-${env.name}`.slice(0, 63);
  const release = `${app.slug}-${env.name}`.slice(0, 53);
  const host = cfgT.base_domain ? `${env.name === "production" ? app.slug : `${env.name}-${app.slug}`}.${cfgT.base_domain}` : "";
  const image = `${registry.replace(/\/$/, "")}/${app.slug}`;
  const tag = dep.sha!.slice(0, 12);
  log.line(`Cible Kubernetes « ${ns} », image ${image}:${tag}${host ? `, hôte ${host}` : ""}`);
  await requireTools(["docker version --format {{.Client.Version}}", "helm version --short", "kubectl version --client"]);
  if (!registry) throw new Error("la cible n'a pas de registre d'images (config.registry)");
  if (!target.secret_ciphertext || !target.secret_iv) throw new Error("la cible n'a pas de kubeconfig");
  const p = appPaths(app.id);
  const dir = path.join(p.envs, `${env.name}-k8s`);
  await checkoutDetached(p.repo, dir, dep.sha!);
  const tmp = await mkdtemp(path.join(os.tmpdir(), "cyberlogie-"));
  try {
    const kubeconfig = path.join(tmp, "kubeconfig");
    await writeFile(kubeconfig, await decryptSecret(target.secret_ciphertext, target.secret_iv), { mode: 0o600 });
    const kenv = cleanEnv({ KUBECONFIG: kubeconfig });
    const step = async (label: string, cmd: string, cwd = dir) => {
      log.line(label);
      const r = await run(cmd, { cwd, env: kenv, timeoutMs: 20 * 60_000 });
      log.output(r.output);
      if (r.code !== 0) throw new Error(`${label} : échec`);
    };
    await step("Image…", `docker build -t ${q(`${image}:${tag}`)} .`);
    await step("Envoi au registre…", `docker push ${q(`${image}:${tag}`)}`);
    const vars = await resolveVars(app.id, env.id);
    const envFile = path.join(tmp, "app.env");
    await writeFile(envFile, Object.entries({ ...vars, APP_URL: host ? `https://${host}` : "" }).map(([k, v]) => `${k}=${v.replace(/\n/g, "\\n")}`).join("\n"), { mode: 0o600 });
    await step("Espace de noms…", `kubectl create namespace ${ns} --dry-run=client -o yaml | kubectl apply -f -`, tmp);
    await step("Secret de l'application…", `kubectl -n ${ns} create secret generic ${release}-env --from-env-file=${q(envFile)} --dry-run=client -o yaml | kubectl apply -f -`, tmp);
    const sets = [
      `image.repository=${image}`, `image.tag=${tag}`, `existingSecret=${release}-env`,
      ...(cfgT.ingress_class ? [`ingress.className=${cfgT.ingress_class}`] : []),
      ...(cfgT.cluster_issuer ? [`ingress.clusterIssuer=${cfgT.cluster_issuer}`] : []),
      ...(host ? [`ingress.hosts[0]=${host}`] : []),
      ...resourceSets(resourcesOf(env)),
    ].map((s) => `--set ${q(s)}`).join(" ");
    await step("Helm…", `helm upgrade --install ${release} deploy/helm/cyber-app -n ${ns} ${sets} --wait --timeout 10m`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  const url = host ? `https://${host}` : null;
  await log.flush();
  await admin().from("cl_deployments").update({ status: "superseded" }).eq("environment_id", env.id).eq("status", "live").neq("id", dep.id);
  await updateDeployment(dep.id, { status: "live", url, finished_at: new Date().toISOString() });
  await updateEnv(env.id, { status: "running", url, current_deployment_id: dep.id });
}

function resourceSets(r: EnvResources): string[] {
  const out: string[] = [];
  if (r.replicas && r.replicas > 0) out.push(`replicas=${Math.min(20, Math.round(r.replicas))}`);
  if (r.cpu && /^\d+(\.\d+)?m?$/.test(r.cpu)) out.push(`resources.requests.cpu=${r.cpu}`);
  if (r.memory && /^\d+(Mi|Gi)$/.test(r.memory)) out.push(`resources.requests.memory=${r.memory}`, `resources.limits.memory=${r.memory}`);
  return out;
}

// ── Démarrer, arrêter, journaux, reprise ─────────────────────────────────────

export async function startEnvironment(envId: string): Promise<EnvRow> {
  const env = await getEnv(envId);
  if (env.kind === "preview") return startPreview(envId);
  return serial(envId, async () => {
    const app = await getApp(env.app_id);
    const slot = env.settings.slot as "a" | "b" | undefined;
    if (!slot || !env.current_deployment_id) throw new Error("rien n'a encore été déployé ici");
    if (live.has(env.id) && isRunning(live.get(env.id)!.key)) return env;
    await updateEnv(env.id, { status: "starting" });
    try {
      const s = await startSlot(app, env, slot);
      live.set(env.id, { ...s, slot });
      setRoute(envHost(app.slug, env.name), s.port);
      await updateEnv(env.id, { status: "running", port: s.port, url: envUrl(app.slug, env.name) });
    } catch (e) {
      await updateEnv(env.id, { status: "failed" });
      throw e;
    }
    return getEnv(env.id);
  });
}

export async function stopEnvironment(envId: string): Promise<void> {
  const env = await getEnv(envId);
  const app = await getApp(env.app_id);
  const l = live.get(env.id);
  if (l) await stopProcess(l.key);
  live.delete(env.id);
  setRoute(envHost(app.slug, env.name), null);
  await updateEnv(env.id, { status: "stopped" });
}

export function envLogs(envId: string, tail = 400): string[] {
  const l = live.get(envId);
  return l ? processLogs(l.key, tail) : [];
}

export function envRuntime(envId: string) {
  const l = live.get(envId);
  return l ? { running: isRunning(l.key), port: l.port, slot: l.slot ?? null } : { running: false, port: null, slot: null };
}

/** Les environnements qui tournent ici (surveillance de santé). */
export function liveEnvironments(): Array<{ envId: string; port: number }> {
  return [...live.entries()].filter(([k, l]) => !k.startsWith("task:") && isRunning(l.key)).map(([envId, l]) => ({ envId, port: l.port }));
}

/** Le port local d'un environnement qui tourne (administration de la base). */
export function envPort(envId: string): number | null {
  const l = live.get(envId);
  return l && isRunning(l.key) ? l.port : null;
}

/** Au démarrage du backend : relancer ce qui tournait, clore ce qui était en cours. */
export async function resumeEnvironments() {
  await admin().from("cl_deployments").update({ status: "failed", finished_at: new Date().toISOString() }).in("status", ["building", "migrating", "starting"]);
  const { data } = await admin().from("cl_environments").select("*").in("status", ["running", "starting", "deploying"]);
  for (const env of (data ?? []) as EnvRow[]) {
    const app = await getApp(env.app_id).catch(() => null);
    if (!app || app.status === "archived") { await updateEnv(env.id, { status: "stopped" }); continue; }
    await startEnvironment(env.id).catch(async (e) => {
      console.warn(`[cyberlogie] ${app.slug}/${env.name} ne repart pas : ${e instanceof Error ? e.message : e}`);
      await updateEnv(env.id, { status: "stopped" }).catch(() => {});
    });
  }
}

/** Arrête tout ce qui tourne pour une application (archivage, suppression). */
export async function stopApp(appId: string) {
  for (const env of await listEnvs(appId)) {
    const l = live.get(env.id);
    if (l) await stopProcess(l.key);
    live.delete(env.id);
  }
  const { data } = await admin().from("cl_tasks").select("id").eq("app_id", appId);
  for (const t of (data ?? []) as Array<{ id: string }>) await stopTaskPreview(t.id).catch(() => {});
}
