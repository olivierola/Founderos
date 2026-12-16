// Le Gitea intégré : chaque application a son dépôt dans l'organisation
// GITEA_OWNER. Sans GITEA_URL/GITEA_TOKEN, les dépôts restent locaux et
// Cyberlogie fonctionne pareil (pas de remote).
import { cfg } from "./config.ts";
import { cleanEnv, must, q } from "./exec.ts";

async function api(method: string, p: string, body?: unknown): Promise<Response> {
  const g = cfg.gitea();
  if (!g) throw new Error("Gitea n'est pas configuré");
  return fetch(`${g.url}/api/v1${p}`, {
    method,
    headers: { authorization: `token ${g.token}`, "content-type": "application/json", accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
}

export async function giteaStatus(): Promise<{ configured: boolean; reachable: boolean; version?: string; url?: string; error?: string }> {
  const g = cfg.gitea();
  if (!g) return { configured: false, reachable: false };
  try {
    const r = await api("GET", "/version");
    if (!r.ok) return { configured: true, reachable: false, url: g.url, error: `HTTP ${r.status}` };
    return { configured: true, reachable: true, url: g.url, version: ((await r.json()) as { version?: string }).version };
  } catch (e) {
    return { configured: true, reachable: false, url: g.url, error: e instanceof Error ? e.message : String(e) };
  }
}

async function ensureOwner(owner: string) {
  const r = await api("GET", `/orgs/${encodeURIComponent(owner)}`);
  if (r.ok) return;
  const c = await api("POST", "/orgs", { username: owner, visibility: "private" });
  if (!c.ok && c.status !== 422) throw new Error(`Gitea : organisation ${owner} (HTTP ${c.status})`);
}

/** Crée le dépôt de l'application ; rend ses adresses (sans jeton). */
export async function createGiteaRepo(name: string, description: string): Promise<{ cloneUrl: string; webUrl: string }> {
  const g = cfg.gitea()!;
  await ensureOwner(g.owner);
  const r = await api("POST", `/orgs/${encodeURIComponent(g.owner)}/repos`, { name, description: description.slice(0, 250), private: true, auto_init: false, default_branch: "main" });
  if (!r.ok && r.status !== 409) throw new Error(`Gitea : dépôt ${name} (HTTP ${r.status} ${await r.text()})`);
  return { cloneUrl: `${g.url}/${g.owner}/${name}.git`, webUrl: `${g.url}/${g.owner}/${name}` };
}

/** Pousse une branche vers Gitea ; le jeton passe en en-tête, jamais dans la config du dépôt. */
export async function pushToGitea(repoDir: string, remote: string, branch: string) {
  const g = cfg.gitea();
  if (!g) return;
  const header = `Authorization: Basic ${Buffer.from(`cyberlogie:${g.token}`).toString("base64")}`;
  await must(`git -c ${q(`http.extraHeader=${header}`)} push ${q(remote)} ${q(`${branch}:${branch}`)} --force`, {
    cwd: repoDir, env: cleanEnv({ GIT_TERMINAL_PROMPT: "0" }), timeoutMs: 120_000,
  });
}

/** Pousse un tag (release) vers Gitea. */
export async function pushTagToGitea(repoDir: string, remote: string, tag: string) {
  const g = cfg.gitea();
  if (!g) return;
  const header = `Authorization: Basic ${Buffer.from(`cyberlogie:${g.token}`).toString("base64")}`;
  await must(`git -c ${q(`http.extraHeader=${header}`)} push ${q(remote)} ${q(`refs/tags/${tag}`)}`, {
    cwd: repoDir, env: cleanEnv({ GIT_TERMINAL_PROMPT: "0" }), timeoutMs: 120_000,
  });
}

export async function deleteGiteaRepo(name: string) {
  const g = cfg.gitea();
  if (!g) return;
  await api("DELETE", `/repos/${encodeURIComponent(g.owner)}/${encodeURIComponent(name)}`).catch(() => {});
}
