// Les dépendances npm des dossiers d'application. Chaque dossier (dépôt,
// worktree de tâche, CI, emplacement de déploiement) pointe, par un lien
// (jonction sous Windows), vers un node_modules partagé, installé une seule
// fois par package-lock dans <données>/deps/<empreinte>. Sans cela chaque
// dossier ferait son `npm ci` et le disque s'emplit vite.
//
// Un dossier qui doit installer lui-même (un agent lance `npm install`) coupe
// d'abord le lien : il reçoit alors son propre node_modules, et le dépôt
// partagé n'est jamais modifié depuis un dossier.
//
// Attention : `git worktree remove` suit les jonctions et viderait le dépôt
// partagé. Toujours appeler unlinkDeps avant (git.ts le fait).
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, stat, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { cfg } from "./config.ts";
import { cleanEnv, run } from "./exec.ts";

const MARK = ".cyberlogie-install";
const USED = ".last-used";

async function lockHash(dir: string): Promise<string> {
  const lock = await readFile(path.join(dir, "package-lock.json"), "utf8").catch(() => "");
  const pkg = await readFile(path.join(dir, "package.json"), "utf8").catch(() => "");
  return createHash("sha256").update(lock).update(pkg).digest("hex");
}

const storeRoot = () => path.join(cfg.dataDir(), "deps");
const storeOf = (hash: string) => path.join(storeRoot(), hash.slice(0, 24));
const same = (a: string, b: string) => path.resolve(a).replace(/[\\/]+$/, "").toLowerCase() === path.resolve(b).replace(/[\\/]+$/, "").toLowerCase();

type NodeModules = { kind: "none" } | { kind: "link"; target: string } | { kind: "dir" };

async function nodeModulesOf(dir: string): Promise<NodeModules> {
  const nm = path.join(dir, "node_modules");
  const st = await lstat(nm).catch(() => null);
  if (!st) return { kind: "none" };
  if (st.isSymbolicLink()) return { kind: "link", target: await readlink(nm).catch(() => "") };
  return { kind: "dir" };
}

/** Coupe le lien vers les dépendances partagées (sans toucher au dépôt partagé). */
export async function unlinkDeps(dir: string): Promise<boolean> {
  const nm = await nodeModulesOf(dir);
  if (nm.kind !== "link") return false;
  await unlink(path.join(dir, "node_modules")).catch(async () => {
    // Une jonction se retire aussi comme un dossier vide, sans suivre la cible.
    const { rmdir } = await import("node:fs/promises");
    await rmdir(path.join(dir, "node_modules"));
  });
  return true;
}

const installing = new Map<string, Promise<{ cached: boolean; output: string }>>();

function npmCmd(dir: string) {
  return existsSync(path.join(dir, "package-lock.json"))
    ? "npm ci --prefer-offline --no-audit --no-fund"
    : "npm install --prefer-offline --no-audit --no-fund";
}

/** Installe le dépôt partagé d'une empreinte s'il manque (une installation à la fois par empreinte). */
async function ensureStore(dir: string, hash: string, onData?: (s: string) => void): Promise<{ cached: boolean; output: string }> {
  const store = storeOf(hash);
  const mark = await readFile(path.join(store, "node_modules", MARK), "utf8").catch(() => "");
  if (mark === hash) return { cached: true, output: "dépendances partagées à jour" };
  const pending = installing.get(hash);
  if (pending) return pending;
  const job = (async () => {
    await mkdir(storeRoot(), { recursive: true });
    const tmp = `${store}.tmp-${randomUUID().slice(0, 8)}`;
    await mkdir(tmp, { recursive: true });
    try {
      for (const f of ["package.json", "package-lock.json", ".npmrc"]) {
        const src = path.join(dir, f);
        if (existsSync(src)) await writeFile(path.join(tmp, f), await readFile(src));
      }
      const cmd = npmCmd(tmp);
      const r = await run(cmd, { cwd: tmp, env: cleanEnv(), timeoutMs: 15 * 60_000, onData });
      if (r.code !== 0) throw new Error(`${cmd} : ${r.output.trim().slice(-2000)}`);
      await writeFile(path.join(tmp, "node_modules", MARK), hash);
      await rm(store, { recursive: true, force: true, maxRetries: 3 });
      await rename(tmp, store);
      return { cached: false, output: r.output };
    } catch (e) {
      await rm(tmp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
      throw e;
    }
  })().finally(() => installing.delete(hash));
  installing.set(hash, job);
  return job;
}

/** Installation sur place, dans le dossier même (repli, ou dossier détaché par un agent). */
async function installInPlace(dir: string, hash: string, onData?: (s: string) => void) {
  const cmd = npmCmd(dir);
  const r = await run(cmd, { cwd: dir, env: cleanEnv(), timeoutMs: 15 * 60_000, onData });
  if (r.code !== 0) throw new Error(`${cmd} : ${r.output.trim().slice(-2000)}`);
  await writeFile(path.join(dir, "node_modules", MARK), hash);
  return { cached: false, output: r.output };
}

export async function depsUpToDate(dir: string): Promise<boolean> {
  const hash = await lockHash(dir);
  const mark = await readFile(path.join(dir, "node_modules", MARK), "utf8").catch(() => "");
  return !!mark && mark === hash;
}

/** Rend les dépendances du dossier prêtes ; rend { cached } ou lève avec la sortie de npm. */
export async function ensureDeps(dir: string, onData?: (s: string) => void): Promise<{ cached: boolean; output: string }> {
  const hash = await lockHash(dir);
  const store = storeOf(hash);
  const nm = await nodeModulesOf(dir);
  // Un node_modules propre au dossier et à jour (installé par un agent) : on le garde.
  if (nm.kind === "dir" && (await depsUpToDate(dir))) return { cached: true, output: "dépendances à jour" };
  if (nm.kind === "link" && same(nm.target, path.join(store, "node_modules")) && (await depsUpToDate(dir))) {
    await touch(store);
    return { cached: true, output: "dépendances partagées à jour" };
  }
  let result: { cached: boolean; output: string };
  try {
    result = await ensureStore(dir, hash, onData);
  } catch (e) {
    // Le dépôt partagé n'a pas pu s'installer (un script du package.json racine,
    // par exemple, qui attend les sources) : installation sur place.
    console.warn("[cyberlogie] dépendances partagées indisponibles, installation sur place :", e instanceof Error ? e.message.slice(0, 300) : e);
    await unlinkDeps(dir);
    return installInPlace(dir, hash, onData);
  }
  await unlinkDeps(dir);
  if ((await nodeModulesOf(dir)).kind === "dir") await rm(path.join(dir, "node_modules"), { recursive: true, force: true, maxRetries: 3 });
  await symlink(path.join(store, "node_modules"), path.join(dir, "node_modules"), "junction");
  await touch(store);
  return result;
}

async function touch(store: string) {
  const f = path.join(store, USED);
  const now = new Date();
  await utimes(f, now, now).catch(() => writeFile(f, "").catch(() => {}));
}

/** Retire les dépôts partagés inutilisés depuis `days` jours (et les installations interrompues). */
export async function pruneDepsStores(days = 30): Promise<number> {
  const root = storeRoot();
  const names = await readdir(root).catch(() => [] as string[]);
  const limit = Date.now() - days * 86_400_000;
  let removed = 0;
  for (const name of names) {
    const dir = path.join(root, name);
    const used = await stat(path.join(dir, USED)).catch(() => stat(dir).catch(() => null));
    const stale = name.includes(".tmp-") ? (used?.mtimeMs ?? 0) < Date.now() - 86_400_000 : (used?.mtimeMs ?? 0) < limit;
    if (!stale || installing.size) continue;
    // Des fichiers encore ouverts (un environnement lancé) empêchent la suppression : on passe.
    if (await rm(dir, { recursive: true, force: true }).then(() => true, () => false)) removed++;
  }
  return removed;
}

export const INSTALL_STEP = /^npm (ci|install|i)\b/;
/** Une commande d'agent qui modifie node_modules : le dossier doit d'abord couper le lien. */
export const NPM_MUTATES = /\bnpm (ci|install|i|uninstall|un|remove|rm|update|up|add|dedupe|prune|rebuild)\b/;
