// Le directeur artistique orchestre : une demande devient une MISSION, des
// travaux confiés aux agents selon leur rôle (le logo avant la carte de
// visite, les visuels avant leurs déclinaisons), en parallèle quand rien ne
// les lie. Chaque agent reçoit l'intention commune, les œuvres déjà produites
// par les autres (pour s'y accorder) et les références décrites par la vision.
// Le directeur rend compte dans la discussion et reprend un travail qui échoue.

import { referencesText } from "./assets.ts";
import { PRESETS } from "./disciplines.ts";
import { admin, getJob, insert, type ArtifactRow, type JobRow, type ProjectRow } from "./store.ts";

export interface MissionRow {
  id: string; project_id: string; title: string; goal: string; status: "running" | "blocked" | "review" | "done" | "failed" | "cancelled";
  agent_id: string | null; asset_ids: string[]; notes: Array<{ at: string; text: string; key?: string }>; summary: string | null;
  created_by: string | null; created_at: string; updated_at: string; finished_at: string | null;
}

export interface Step {
  key: string; title: string; role: string; prompt: string; depends_on?: string[]; refs?: string[]; agent?: string;
  /** L'œuvre à reprendre, ou celle à créer (nom, format, préset). */
  artifact_id?: string; name?: string; format?: string; preset?: string;
}

const FINAL = new Set(["approved", "rejected", "cancelled"]);

export async function getMission(id: string): Promise<MissionRow> {
  const { data } = await admin().from("cb_missions").select("*").eq("id", id).maybeSingle();
  if (!data) throw new Error("mission introuvable");
  return data as MissionRow;
}

const patchMission = (id: string, v: Partial<MissionRow>) => admin().from("cb_missions").update({ ...v, updated_at: new Date().toISOString() }).eq("id", id).then(() => {});

async function note(m: MissionRow, text: string, key?: string) {
  const fresh = await getMission(m.id);
  m.notes = [...(fresh.notes ?? []), { at: new Date().toISOString(), text: text.slice(0, 500), ...(key ? { key } : {}) }].slice(-80);
  await patchMission(m.id, { notes: m.notes });
}
const hasNote = (m: MissionRow, key: string) => (m.notes ?? []).some((n) => n.key === key);

async function missionJobs(id: string): Promise<JobRow[]> {
  const { data } = await admin().from("cb_jobs").select("*").eq("mission_id", id).order("created_at");
  return (data ?? []) as JobRow[];
}

export async function postUpdate(projectId: string, missionId: string | null, agentId: string | null, text: string) {
  await insert("cb_messages", { project_id: projectId, role: "assistant", kind: "update", content: text.slice(0, 4000), mission_id: missionId, agent_id: agentId }).catch((e) => console.warn("[cyberbuild] compte rendu :", e instanceof Error ? e.message : e));
}

export function orderSteps(steps: Step[]): Step[] {
  if (!steps.length) throw new Error("une mission a au moins une étape");
  if (steps.length > 16) throw new Error("16 étapes au plus");
  const keys = new Set<string>();
  for (const s of steps) {
    if (!s.key || keys.has(s.key)) throw new Error(`clé d'étape absente ou en double : « ${s.key} »`);
    keys.add(s.key);
    if (!s.title?.trim() || !s.prompt?.trim()) throw new Error(`l'étape « ${s.key} » demande un titre et des consignes`);
    if (!s.artifact_id && !s.format && !s.preset) throw new Error(`l'étape « ${s.key} » doit viser une œuvre : artifact_id, ou format et préset pour en créer une`);
    if (s.preset && !PRESETS[s.preset]) throw new Error(`préset inconnu « ${s.preset} » (${Object.keys(PRESETS).join(", ")})`);
  }
  for (const s of steps) for (const d of s.depends_on ?? []) if (!keys.has(d)) throw new Error(`l'étape « ${s.key} » dépend d'une étape inconnue « ${d} »`);
  const out: Step[] = [];
  const done = new Set<string>();
  while (out.length < steps.length) {
    const next = steps.filter((s) => !done.has(s.key) && (s.depends_on ?? []).every((d) => done.has(d)));
    if (!next.length) throw new Error("les dépendances du plan forment une boucle");
    for (const s of next) { out.push(s); done.add(s.key); }
  }
  return out;
}

export async function createMission(project: ProjectRow, input: { title: string; goal: string; steps: Step[]; assetIds: string[]; agentId: string | null; userId: string | null }) {
  const steps = orderSteps(input.steps.map((s) => ({ ...s, key: String(s.key ?? "").trim(), depends_on: (s.depends_on ?? []).map(String) })));
  const { data: teamRows } = await admin().from("cb_project_agents").select("agent_id, role, agent:internal_agents(name)").eq("project_id", project.id);
  const team = (teamRows ?? []) as unknown as Array<{ agent_id: string; role: string; agent: { name: string } | null }>;
  const mission = await insert<MissionRow>("cb_missions", {
    project_id: project.id, title: input.title.trim().slice(0, 160) || "Mission", goal: input.goal.trim().slice(0, 8000),
    agent_id: input.agentId, asset_ids: input.assetIds, created_by: input.userId, notes: [{ at: new Date().toISOString(), text: `Plan : ${steps.length} étape(s)` }],
  });
  const { createJob } = await import("./jobs.ts");
  const ids = new Map<string, string>();
  const jobs: JobRow[] = [];
  for (const s of steps) {
    const named = s.agent ? team.find((t) => t.agent_id === s.agent || t.agent?.name.toLowerCase() === String(s.agent).toLowerCase()) : undefined;
    const job = await createJob(project, {
      title: s.title, prompt: s.prompt, role: s.role, artifactId: s.artifact_id ?? null, name: s.name || s.title, format: s.format, preset: s.preset,
      assetIds: s.refs?.length ? s.refs.filter((r) => input.assetIds.includes(r)) : input.assetIds, dependsOn: (s.depends_on ?? []).map((d) => ids.get(d)!).filter(Boolean),
      agentId: named?.agent_id ?? null, missionId: mission.id, stepKey: s.key, userId: input.userId,
    });
    ids.set(s.key, job.id);
    jobs.push(job);
  }
  return { mission, jobs };
}

/** Ce qu'un agent reçoit de sa mission : l'intention, les autres travaux, les œuvres déjà produites. */
export async function jobContext(job: JobRow): Promise<string> {
  if (!job.mission_id) return "";
  const m = await getMission(job.mission_id).catch(() => null);
  if (!m) return "";
  const jobs = await missionJobs(m.id);
  const artifactIds = jobs.map((j) => j.artifact_id).filter(Boolean) as string[];
  const { data: arts } = artifactIds.length ? await admin().from("cb_artifacts").select("id, name, format, version").in("id", artifactIds) : { data: [] };
  const art = (id: string | null) => ((arts ?? []) as Array<{ id: string; name: string; format: string; version: number }>).find((a) => a.id === id);
  const STATUS: Record<string, string> = { draft: "en attente", queued: "en file", running: "en cours", review: "produite, à valider", approved: "validée", failed: "en échec", rejected: "rejetée", cancelled: "annulée" };
  const lines = jobs.map((j) => {
    const a = art(j.artifact_id);
    return `- ${j.id === job.id ? "[TOI] " : ""}${j.title} (${j.role}) : ${STATUS[j.status] ?? j.status}${a ? `, œuvre « ${a.name} » ${a.id} (${a.format}, v${a.version})` : ""}`;
  });
  const deps = jobs.filter((j) => job.depends_on.includes(j.id) && j.artifact_id);
  return [
    `## La mission « ${m.title} »`,
    `L'intention commune, fixée par le directeur artistique :\n${m.goal.slice(0, 3000)}`,
    `Les travaux de la mission :\n${lines.join("\n")}`,
    deps.length ? `Ton travail part de : ${deps.map((d) => `« ${art(d.artifact_id)?.name ?? d.title} » (${d.artifact_id})`).join(", ")}. Lis-les avec read_artifact et reste cohérent avec elles (couleurs, typographies, formes, textes).` : "",
    "Tu fais ta part seulement ; l'ensemble doit former une famille cohérente.",
  ].filter(Boolean).join("\n\n");
}

export type JobChange = "review" | "approved" | "failed" | "rejected" | "cancelled";
const chains = new Map<string, Promise<void>>();

export function onJobChange(jobId: string, what: JobChange) {
  void (async () => {
    const job = await getJob(jobId).catch(() => null);
    if (!job?.mission_id) return;
    const key = job.mission_id;
    const next = (chains.get(key) ?? Promise.resolve()).then(() => handle(job.id, what)).catch((e) => console.warn("[cyberbuild] mission :", e instanceof Error ? e.message : e));
    chains.set(key, next);
    void next.finally(() => { if (chains.get(key) === next) chains.delete(key); });
  })();
}

async function handle(jobId: string, what: JobChange) {
  const job = await getJob(jobId);
  const m = await getMission(job.mission_id!);
  if (m.status === "cancelled" || m.status === "done") return;
  const jobs = await missionJobs(m.id);
  const produced = jobs.filter((j) => j.status === "review" || j.status === "approved").length;
  if (what === "review") {
    const score = job.critique ? ` (critique : ${job.critique.score}/10)` : "";
    if (produced === jobs.length && !hasNote(m, "all-produced")) {
      await note(m, "Toutes les œuvres produites", "all-produced");
      await postUpdate(m.project_id, m.id, m.agent_id, `Mission « ${m.title} » : les ${jobs.length} œuvres sont prêtes${score && jobs.length === 1 ? score : ""}. Validez-les sur leur carte, ou demandez des retouches.`);
    } else if (produced < jobs.length) {
      await postUpdate(m.project_id, m.id, m.agent_id, `« ${job.title} » est prête${score} (${produced}/${jobs.length}).`);
    }
  } else if (what === "failed") {
    const key = `retried:${job.id}`;
    if (!hasNote(m, key)) {
      await note(m, `Reprise de « ${job.title} »`, key);
      const { reviseJob } = await import("./jobs.ts");
      await reviseJob(job.id, `L'essai précédent a échoué : ${(job.error ?? "").slice(0, 800)}\nReprends en simplifiant : moins d'éléments, un contenu plus court, et vérifie le format avant d'écrire.`).catch(() => {});
      await postUpdate(m.project_id, m.id, m.agent_id, `« ${job.title} » a échoué (${(job.error ?? "").slice(0, 160)}). Je la relance avec des consignes simplifiées.`);
    } else {
      await postUpdate(m.project_id, m.id, m.agent_id, `« ${job.title} » échoue encore. Regardez sa carte : la reprendre avec vos consignes, ou l'abandonner.`);
    }
  } else if (what === "rejected" || what === "cancelled") {
    const blocked = jobs.filter((j) => j.depends_on.includes(job.id) && !FINAL.has(j.status));
    await postUpdate(m.project_id, m.id, m.agent_id, `« ${job.title} » est ${what === "rejected" ? "rejetée" : "annulée"}.${blocked.length ? ` ${blocked.map((j) => `« ${j.title} »`).join(", ")} en dépend : dites-moi comment repartir.` : ""}`);
  }
  const fresh = await missionJobs(m.id);
  const status: MissionRow["status"] = fresh.every((j) => j.status === "approved") ? "done"
    : fresh.some((j) => ["queued", "running"].includes(j.status)) ? "running"
      : fresh.some((j) => j.status === "review") ? "review" : "blocked";
  if (status === "done") {
    await patchMission(m.id, { status, finished_at: new Date().toISOString(), summary: fresh.map((j) => `- ${j.title}`).join("\n") });
    await postUpdate(m.project_id, m.id, m.agent_id, `Mission « ${m.title} » terminée : les ${fresh.length} œuvres sont validées. Elles sont dans la galerie, prêtes à exporter.`);
  } else if (status !== m.status) await patchMission(m.id, { status });
}

export async function listMissions(projectId: string, limit = 20) {
  const { data } = await admin().from("cb_missions").select("*").eq("project_id", projectId).order("created_at", { ascending: false }).limit(limit);
  const missions = (data ?? []) as MissionRow[];
  if (!missions.length) return [];
  const { data: jobs } = await admin().from("cb_jobs").select("id, mission_id, title, status, role, agent_id, artifact_id, depends_on, step_key, critique").in("mission_id", missions.map((m) => m.id)).order("created_at");
  type J = { id: string; mission_id: string; title: string; status: string; role: string; agent_id: string | null; artifact_id: string | null; depends_on: string[]; step_key: string | null; critique: { score?: number } | null };
  return missions.map((m) => ({ ...m, jobs: ((jobs ?? []) as J[]).filter((j) => j.mission_id === m.id) }));
}

export async function cancelMission(id: string) {
  const m = await getMission(id);
  if (m.status === "done" || m.status === "cancelled") return m;
  await patchMission(m.id, { status: "cancelled", finished_at: new Date().toISOString() });
  const { cancelJob } = await import("./jobs.ts");
  for (const j of await missionJobs(m.id)) if (["draft", "queued", "running"].includes(j.status)) await cancelJob(j.id).catch(() => {});
  await postUpdate(m.project_id, m.id, m.agent_id, `Mission « ${m.title} » annulée. Les œuvres déjà produites restent dans la galerie.`);
  return getMission(m.id);
}

export async function activeMissionsText(projectId: string): Promise<string> {
  const list = (await listMissions(projectId, 6)).filter((m) => !["done", "cancelled"].includes(m.status));
  if (!list.length) return "aucune";
  return list.map((m) => `« ${m.title} » (${m.id}, ${m.status}) : ${m.jobs.map((j) => `${j.title} [${j.status}]`).join(" ; ")}`).join("\n");
}

/** Les références d'une mission, pour la discussion. */
export const missionReferences = (projectId: string, ids: string[]) => referencesText(projectId, ids);

/** Décliner une œuvre en d'autres formats : une mission, une étape par préset, chacune repart de la source. */
export async function declineArtifact(project: ProjectRow, src: ArtifactRow, input: { presets: string[]; instructions?: string | null; agentId: string | null; userId: string | null }) {
  const presets = [...new Set(input.presets.map(String))].filter((k) => PRESETS[k]);
  if (!presets.length) throw new Error("au moins un format connu");
  const steps: Step[] = presets.map((k) => ({
    key: k, title: `Décliner « ${src.name} » en ${PRESETS[k]!.label}`, role: src.format === "scene3d" ? "modeler" : "designer", name: `${src.name} · ${PRESETS[k]!.label}`, preset: k, format: PRESETS[k]!.format,
    prompt: `Décline l'œuvre « ${src.name} » (${src.id}, lis-la avec read_artifact) au format ${PRESETS[k]!.label} (${PRESETS[k]!.width}×${PRESETS[k]!.height} ${PRESETS[k]!.unit}). Garde l'identité (couleurs, typographies, formes, textes) et recompose pour ce format, sans étirer.${input.instructions ? `\n${String(input.instructions).slice(0, 2000)}` : ""}\n[source:${src.id}]`,
  }));
  return createMission(project, { title: `Déclinaisons de « ${src.name} »`, goal: `Décliner « ${src.name} » en ${presets.length} format(s), en gardant son identité.`, steps, assetIds: [], agentId: input.agentId, userId: input.userId });
}
