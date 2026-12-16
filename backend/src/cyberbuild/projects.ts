// Les projets de Cyberbuild : leur ligne, leur équipe, la demande de l'accueil
// envoyée au directeur artistique dès la création, la suppression.

import { rm } from "node:fs/promises";
import path from "node:path";
import { attachAssets, ownedAssets } from "./assets.ts";
import { DISCIPLINES, ROLES } from "./disciplines.ts";
import { admin, cbCfg, getProject, insert, slugify, updateProject, type AssetRow, type Discipline, type ProjectRow } from "./store.ts";

async function uniqueSlug(workspaceId: string, base: string): Promise<string> {
  const { data } = await admin().from("cb_projects").select("slug").eq("workspace_id", workspaceId).like("slug", `${base}%`);
  const taken = new Set(((data ?? []) as Array<{ slug: string }>).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  throw new Error("nom déjà pris");
}

export async function setTeam(projectId: string, agents: Array<{ agent_id: string; role: string }>) {
  await admin().from("cb_project_agents").delete().eq("project_id", projectId);
  const seen = new Set<string>();
  const rows = agents.filter((a) => a.agent_id && (ROLES as readonly string[]).includes(a.role) && !seen.has(a.agent_id) && seen.add(a.agent_id)).map((a) => ({ project_id: projectId, agent_id: a.agent_id, role: a.role }));
  if (rows.length) {
    const { error } = await admin().from("cb_project_agents").insert(rows);
    if (error) throw new Error(error.message);
  }
}

export async function createProject(input: {
  workspaceId: string; projectId?: string | null; name: string; description?: string; discipline?: string; userId: string;
  agents?: Array<{ agent_id: string; role: string }>; brief?: string; briefMode?: "build" | "plan"; briefAssets?: string[];
}): Promise<ProjectRow> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("un nom est requis");
  const discipline: Discipline = input.discipline && input.discipline in DISCIPLINES ? input.discipline as Discipline : "mixed";
  const project = await insert<ProjectRow>("cb_projects", {
    workspace_id: input.workspaceId, project_id: input.projectId ?? null, name, slug: await uniqueSlug(input.workspaceId, slugify(name)),
    description: input.description?.trim().slice(0, 2000) || null, discipline, created_by: input.userId,
    settings: input.brief?.trim() ? { brief: input.brief.trim().slice(0, 8000), brief_mode: input.briefMode === "plan" ? "plan" : "build" } : {},
  });
  if (input.agents?.length) await setTeam(project.id, input.agents);
  const assets = await ownedAssets(input.workspaceId, input.briefAssets);
  if (assets.length) await attachAssets(project.id, assets);
  // La demande de l'accueil part tout de suite : l'atelier n'a rien à préparer.
  if (input.brief?.trim()) {
    const { startChat } = await import("./assistant.ts");
    await updateProject(project.id, { settings: { ...project.settings, brief_sent: true } });
    await startChat(project.id, input.userId, input.brief, input.briefMode === "plan" ? "plan" : "build", assets.map((a) => a.id))
      .catch((e) => console.warn("[cyberbuild] premier message :", e instanceof Error ? e.message : e));
  }
  return getProject(project.id);
}

export async function deleteProject(id: string) {
  const p = await getProject(id);
  const { cancelJob } = await import("./jobs.ts");
  const { data: jobs } = await admin().from("cb_jobs").select("id").eq("project_id", p.id).in("status", ["queued", "running"]);
  for (const j of (jobs ?? []) as Array<{ id: string }>) await cancelJob(j.id).catch(() => {});
  const { data: assets } = await admin().from("cb_assets").select("file").eq("project_id", p.id);
  for (const a of (assets ?? []) as Array<Pick<AssetRow, "file">>) await rm(path.join(cbCfg.dataDir(), a.file), { force: true }).catch(() => {});
  const { error } = await admin().from("cb_projects").delete().eq("id", p.id);
  if (error) throw new Error(error.message);
}
