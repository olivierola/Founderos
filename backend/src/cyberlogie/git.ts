// Le dépôt git d'une application : le dépôt principal (branche main), un
// worktree par tâche d'agent, un par emplacement de déploiement.
import { existsSync } from "node:fs";
import { appendFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { cleanEnv, must, q, run } from "./exec.ts";
import { unlinkDeps } from "./install.ts";

const AUTHOR = { name: "Cyberlogie", email: "bot@cyberlogie.local" };

function gitEnv(author = AUTHOR) {
  return cleanEnv({
    GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: AUTHOR.name, GIT_COMMITTER_EMAIL: AUTHOR.email,
    GIT_TERMINAL_PROMPT: "0",
  });
}

export const git = (cwd: string, args: string, author?: { name: string; email: string }) =>
  must(`git -c core.autocrlf=false -c core.longpaths=true ${args}`, { cwd, env: gitEnv(author), timeoutMs: 120_000 });

export async function initRepo(dir: string, branch: string) {
  await git(dir, `init -q -b ${branch}`);
  // node_modules est un lien vers les dépendances partagées : jamais versionné,
  // même si un agent retouche le .gitignore.
  await appendFile(path.join(dir, ".git", "info", "exclude"), "\nnode_modules\n");
  await git(dir, "add -A");
  await git(dir, `commit -q -m ${q("Création depuis le template")}`);
}

export async function headSha(dir: string, ref = "HEAD"): Promise<string> {
  return (await git(dir, `rev-parse ${q(ref)}`)).trim();
}

export async function branchExists(repo: string, branch: string): Promise<boolean> {
  const r = await run(`git rev-parse --verify --quiet ${q(`refs/heads/${branch}`)}`, { cwd: repo, env: gitEnv() });
  return r.code === 0;
}

/** Un worktree sur une nouvelle branche (ou la branche existante) partie de `base`. */
export async function addWorktree(repo: string, dir: string, branch: string, base: string) {
  if (existsSync(dir)) return;
  await mkdir(path.dirname(dir), { recursive: true });
  if (await branchExists(repo, branch)) await git(repo, `worktree add -q ${q(dir)} ${q(branch)}`);
  else await git(repo, `worktree add -q -b ${q(branch)} ${q(dir)} ${q(base)}`);
}

/** Un worktree détaché sur un commit (CI, emplacement de déploiement). Réutilisé s'il existe. */
export async function checkoutDetached(repo: string, dir: string, sha: string) {
  if (!existsSync(dir)) {
    await mkdir(path.dirname(dir), { recursive: true });
    await git(repo, `worktree add -q --detach ${q(dir)} ${q(sha)}`);
    return;
  }
  await git(dir, "reset -q --hard");
  await git(dir, `checkout -q --detach ${q(sha)}`);
}

export async function removeWorktree(repo: string, dir: string) {
  // git suit les jonctions et viderait les dépendances partagées : le lien part d'abord.
  await unlinkDeps(dir).catch(() => {});
  await run(`git worktree remove --force ${q(dir)}`, { cwd: repo, env: gitEnv() });
  await rm(dir, { recursive: true, force: true }).catch(() => {});
  await run("git worktree prune", { cwd: repo, env: gitEnv() });
}

/** Tout ce qui a changé dans le worktree, en un commit. Rien : null. */
export async function commitAll(dir: string, message: string, author?: { name: string; email: string }): Promise<string | null> {
  await git(dir, "add -A", author);
  const status = (await git(dir, "status --porcelain")).trim();
  if (!status) return null;
  await git(dir, `commit -q -m ${q(message)}`, author);
  return headSha(dir);
}

export interface DiffStat { files: string[]; insertions: number; deletions: number }

export async function diffStat(dir: string, base: string, head = "HEAD"): Promise<DiffStat> {
  const out = await git(dir, `diff --numstat ${q(base)} ${q(head)}`);
  const files: string[] = [];
  let insertions = 0, deletions = 0;
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    files.push(m[3]!);
    insertions += m[1] === "-" ? 0 : Number(m[1]);
    deletions += m[2] === "-" ? 0 : Number(m[2]);
  }
  return { files, insertions, deletions };
}

export async function diffText(dir: string, base: string, head = "HEAD", maxChars = 400_000): Promise<string> {
  const out = await git(dir, `diff ${q(base)} ${q(head)}`);
  return out.length > maxChars ? out.slice(0, maxChars) + "\n… (diff tronqué)" : out;
}

/** Fusionne une branche dans la branche courante du dépôt principal. */
export async function mergeBranch(repo: string, branch: string, message: string): Promise<{ ok: true; sha: string } | { ok: false; error: string }> {
  const r = await run(`git -c core.autocrlf=false merge --no-ff -m ${q(message)} ${q(branch)}`, { cwd: repo, env: gitEnv() });
  if (r.code !== 0) {
    await run("git merge --abort", { cwd: repo, env: gitEnv() });
    return { ok: false, error: r.output.trim().slice(-2000) };
  }
  return { ok: true, sha: await headSha(repo) };
}

export async function deleteBranch(repo: string, branch: string) {
  await run(`git branch -D ${q(branch)}`, { cwd: repo, env: gitEnv() });
}

export interface TreeEntry { path: string; type: "blob" | "tree"; size: number | null }

export async function listTree(repo: string, ref: string): Promise<TreeEntry[]> {
  const out = await git(repo, `ls-tree -r -t -l ${q(ref)}`);
  const entries: TreeEntry[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^\d+ (blob|tree) [0-9a-f]+\s+(-|\d+)\t(.+)$/);
    if (m) entries.push({ type: m[1] as "blob" | "tree", size: m[2] === "-" ? null : Number(m[2]), path: m[3]! });
  }
  return entries;
}

export async function readFileAt(repo: string, ref: string, file: string): Promise<string> {
  if (file.includes("..")) throw new Error("chemin invalide");
  return git(repo, `show ${q(`${ref}:${file.replace(/\\/g, "/")}`)}`);
}

export interface Commit { sha: string; author: string; date: string; subject: string }

export async function log(repo: string, ref: string, limit = 50): Promise<Commit[]> {
  const out = await git(repo, `log ${q(ref)} -n ${limit} --pretty=format:%H%x1f%an%x1f%aI%x1f%s`);
  return out.split(/\r?\n/).filter(Boolean).map((l) => {
    const [sha, author, date, subject] = l.split("\x1f");
    return { sha: sha!, author: author!, date: date!, subject: subject! };
  });
}

/** Les commits de `from` (exclu) à `to` ; `from` null : depuis le début. */
export async function logRange(repo: string, from: string | null, to: string, limit = 200): Promise<Commit[]> {
  const range = from ? `${from}..${to}` : to;
  const out = await git(repo, `log ${q(range)} -n ${limit} --no-merges --pretty=format:%H%x1f%an%x1f%aI%x1f%s`);
  return out.split(/\r?\n/).filter(Boolean).map((l) => {
    const [sha, author, date, subject] = l.split("\x1f");
    return { sha: sha!, author: author!, date: date!, subject: subject! };
  });
}

/** Un tag annoté (une release). */
export async function tagCommit(repo: string, name: string, sha: string, message: string) {
  await git(repo, `tag -a ${q(name)} ${q(sha)} -m ${q(message.slice(0, 4000))}`);
}

/** Les fichiers changés entre deux commits. */
export async function changedFiles(repo: string, from: string, to: string): Promise<string[]> {
  const out = await git(repo, `diff --name-only ${q(from)} ${q(to)}`);
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

/** L'archive d'une révision (zip) ou tout l'historique (bundle git), dans un fichier. */
export async function exportRepo(repo: string, ref: string, format: "zip" | "bundle", file: string) {
  if (format === "zip") await git(repo, `archive --format=zip -o ${q(file)} ${q(ref)}`);
  else await git(repo, `bundle create ${q(file)} --all`);
}
