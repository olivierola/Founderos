// Les releases : une version nommée de la branche principale (tag git annoté
// « v1.4.0 »), avec ses notes. Les notes sont écrites par l'agent produit de
// l'équipe à partir des commits depuis la release précédente (à défaut : la
// liste des commits). Une release se déploie dans un environnement comme un
// commit, et la production garde la trace de la version servie.

import { appPaths } from "./config.ts";
import { compareVersions } from "./manifest.ts";
import { headSha, logRange, tagCommit } from "./git.ts";
import { pushTagToGitea } from "./gitea.ts";
import { closeAgentRun, newTally, openAgentRun } from "./pilot.ts";
import { requestDeploy } from "./envs.ts";
import { admin, getApp, insert, type AppRow, type DeploymentRow } from "./store.ts";

export interface ReleaseRow { id: string; app_id: string; version: string; sha: string; notes: string | null; created_by: string | null; created_at: string }

export async function listReleases(appId: string): Promise<ReleaseRow[]> {
  const { data } = await admin().from("cl_releases").select("*").eq("app_id", appId).order("created_at", { ascending: false }).limit(100);
  return (data ?? []) as ReleaseRow[];
}

export function bump(version: string | null, level: "major" | "minor" | "patch"): string {
  if (!version) return level === "major" ? "1.0.0" : level === "minor" ? "0.1.0" : "0.0.1";
  const [a = 0, b = 0, c = 0] = version.replace(/^v/, "").split(".").map((x) => Number.parseInt(x, 10) || 0);
  if (level === "major") return `${a + 1}.0.0`;
  if (level === "minor") return `${a}.${b + 1}.0`;
  return `${a}.${b}.${c + 1}`;
}

async function productAgent(app: AppRow): Promise<{ id: string | null; name: string }> {
  const { data } = await admin().from("cl_app_agents").select("agent_id, role, agent:internal_agents(name)").eq("app_id", app.id);
  const team = (data ?? []) as unknown as Array<{ agent_id: string; role: string; agent: { name: string } | null }>;
  const pick = team.find((t) => t.role === "product") ?? team.find((t) => t.role === "architect") ?? team[0];
  return pick ? { id: pick.agent_id, name: pick.agent?.name ?? "Agent" } : { id: null, name: "Cyberlogie" };
}

/** Ce que contiendrait la prochaine release : version proposée et commits. */
export async function releaseDraft(appId: string) {
  const app = await getApp(appId);
  const repo = appPaths(app.id).repo;
  const last = (await listReleases(app.id))[0] ?? null;
  const sha = await headSha(repo, app.default_branch);
  const commits = await logRange(repo, last?.sha ?? null, sha);
  const breaking = commits.some((c) => /!:|breaking|cassant/i.test(c.subject));
  const feature = commits.some((c) => /^(feat|fusion)/i.test(c.subject));
  return { last, sha, commits, suggested: bump(last?.version ?? null, breaking ? "major" : feature || !last ? "minor" : "patch") };
}

async function writeNotes(app: AppRow, version: string, all: Array<{ subject: string; author: string }>): Promise<string> {
  // Les commits de Cyberlogie (création, noyau du template, verrou npm) ne disent
  // rien à l'utilisateur : seuls ceux des agents et des humains, une fois chacun.
  const commits = all.filter((c, i) => c.author !== "Cyberlogie" && all.findIndex((x) => x.subject === c.subject) === i);
  if (!commits.length) return all.some((c) => /Création depuis le template/.test(c.subject)) ? "## Nouveautés\n- Première version." : "## Améliorations\n- Mises à jour techniques.";
  const fallback = commits.map((c) => `- ${c.subject}`).join("\n");
  const agent = await productAgent(app);
  const runId = await openAgentRun(app, agent.id, `Notes de la version ${version}`, null);
  const tally = newTally();
  try {
    const { ephemeral } = await import("../harness/ephemeral.ts");
    const r = await ephemeral({
      family: "cyberlogie-release",
      tier: "light",
      maxSteps: 2,
      timeoutMs: 90_000,
      system: `Tu es ${agent.name}, agent produit de l'application « ${app.name} ». Tu écris les notes de version pour ses utilisateurs : en markdown, des sections courtes (Nouveautés, Améliorations, Corrections) avec des puces concrètes, sans jargon technique ni noms de fichiers. N'écris une section que si elle a du contenu. Un passage à une nouvelle version du template se dit « mise à jour technique et de sécurité ». Français, sans tirets longs. Rends uniquement les notes.`,
      messages: [{ role: "user", content: `Version ${version}. Les changements fusionnés :\n${commits.map((c) => `- ${c.subject}`).join("\n").slice(0, 12_000)}` }],
      usage: { workspaceId: app.workspace_id, projectId: app.project_id, feature: "cyberlogie_release", metadata: { app_id: app.id, agent_id: agent.id } },
    });
    tally.cost = r.costUsd; tally.tokensIn = r.usage.prompt_tokens; tally.tokensOut = r.usage.completion_tokens;
    const notes = r.content.trim();
    await closeAgentRun(runId, { ok: !!notes, tally, output: notes });
    return notes || fallback;
  } catch (e) {
    await closeAgentRun(runId, { ok: false, tally, error: e instanceof Error ? e.message : String(e) });
    return fallback;
  }
}

export async function createRelease(appId: string, opts: { version?: string; notes?: string; userId: string }): Promise<ReleaseRow> {
  const app = await getApp(appId);
  const draft = await releaseDraft(app.id);
  const version = String(opts.version || draft.suggested).replace(/^v/, "").trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("une version de la forme 1.2.3");
  if (draft.last && compareVersions(version, draft.last.version) <= 0) throw new Error(`la version doit dépasser ${draft.last.version}`);
  if (draft.last && draft.last.sha === draft.sha) throw new Error("rien de nouveau sur main depuis la dernière release");
  const notes = opts.notes?.trim() || await writeNotes(app, version, draft.commits);
  const repo = appPaths(app.id).repo;
  await tagCommit(repo, `v${version}`, draft.sha, `${app.name} ${version}\n\n${notes}`);
  if (app.git_provider === "gitea" && app.git_remote) await pushTagToGitea(repo, app.git_remote, `v${version}`).catch((e) => console.warn("[cyberlogie] tag Gitea :", e instanceof Error ? e.message : e));
  return insert<ReleaseRow>("cl_releases", { app_id: app.id, version, sha: draft.sha, notes, created_by: opts.userId });
}

/** Déploie une release dans un environnement (staging ou production, avec ses règles de validation). */
export async function deployRelease(releaseId: string, envId: string, userId: string): Promise<DeploymentRow> {
  const { data } = await admin().from("cl_releases").select("*").eq("id", releaseId).maybeSingle();
  const rel = data as ReleaseRow | null;
  if (!rel) throw new Error("release introuvable");
  return requestDeploy(envId, { sha: rel.sha, userId, releaseId: rel.id });
}
