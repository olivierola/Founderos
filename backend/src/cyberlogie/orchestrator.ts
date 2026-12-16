// L'orchestrateur de Cyberlogie : l'agent qui mène l'équipe.
//
// Une demande large devient une MISSION : un objectif, des étapes confiées aux
// agents selon leur rôle, avec leurs dépendances (le schéma avant les pages,
// les pages avant les tests). Les étapes indépendantes partent en parallèle.
//
// Pendant la mission, l'orchestrateur :
//   · donne à chaque agent le contexte commun : l'objectif, qui fait quoi, ce
//     que les étapes déjà fusionnées ont posé (leurs résumés), les images de
//     référence décrites par la vision ;
//   · suit chaque étape et rend compte dans la discussion (prête à valider,
//     fusionnée, terminée) ;
//   · intervient quand une étape échoue : il lit l'erreur, la CI, la relecture,
//     puis renvoie l'étape avec des consignes, la remplace par une autre, ou
//     dit à la personne ce qu'il faut décider.
// Ce qui reste humain ne change pas : valider (fusionner), publier en production.

import { assetContext } from "./assets.ts";
import { admin, getApp, getCiRun, getTask, insert, updateTask, type AppRow, type TaskRow } from "./store.ts";

export interface MissionRow {
  id: string; app_id: string; title: string; goal: string;
  status: "running" | "blocked" | "review" | "done" | "failed" | "cancelled";
  agent_id: string | null; asset_ids: string[]; notes: Array<{ at: string; text: string; key?: string }>; summary: string | null;
  created_by: string | null; created_at: string; updated_at: string; finished_at: string | null;
}

export interface PlanStep { key: string; title: string; role: string; prompt: string; depends_on?: string[]; refs?: string[]; agent?: string }

const WORK_ROLES = ["product", "architect", "frontend", "backend", "fullstack", "qa", "devops", "reviewer"];
const FINAL = new Set(["merged", "rejected", "cancelled"]);

export async function getMission(id: string): Promise<MissionRow> {
  const { data } = await admin().from("cl_missions").select("*").eq("id", id).maybeSingle();
  if (!data) throw new Error("mission introuvable");
  return data as MissionRow;
}

async function patchMission(id: string, v: Partial<MissionRow>) {
  await admin().from("cl_missions").update({ ...v, updated_at: new Date().toISOString() }).eq("id", id);
}

async function note(m: MissionRow, text: string, key?: string) {
  const fresh = await getMission(m.id);
  const notes = [...(fresh.notes ?? []), { at: new Date().toISOString(), text: text.slice(0, 600), ...(key ? { key } : {}) }].slice(-80);
  await patchMission(m.id, { notes });
  m.notes = notes;
}

const hasNote = (m: MissionRow, key: string) => (m.notes ?? []).some((n) => n.key === key);

async function missionTasks(missionId: string): Promise<TaskRow[]> {
  const { data } = await admin().from("cl_tasks").select("*").eq("mission_id", missionId).order("created_at");
  return (data ?? []) as TaskRow[];
}

/** Un compte rendu de l'orchestrateur dans la discussion. */
async function postUpdate(m: MissionRow, text: string) {
  await insert("cl_messages", { app_id: m.app_id, role: "assistant", kind: "update", content: text.slice(0, 4000), mission_id: m.id, agent_id: m.agent_id }).catch((e) => console.warn("[cyberlogie] orchestrateur :", e instanceof Error ? e.message : e));
}

// ── Créer une mission ──────────────────────────────────────────────────────

/** Les étapes dans l'ordre de leurs dépendances ; une erreur lisible si le plan ne tient pas. */
export function orderSteps(steps: PlanStep[]): PlanStep[] {
  if (!steps.length) throw new Error("une mission a au moins une étape");
  if (steps.length > 14) throw new Error("14 étapes au plus : regroupez, ou faites deux missions");
  const keys = new Set<string>();
  for (const s of steps) {
    if (!s.key || keys.has(s.key)) throw new Error(`clé d'étape absente ou en double : « ${s.key} »`);
    keys.add(s.key);
    if (!s.title?.trim() || !s.prompt?.trim()) throw new Error(`l'étape « ${s.key} » demande un titre et des consignes`);
  }
  for (const s of steps) for (const d of s.depends_on ?? []) if (!keys.has(d)) throw new Error(`l'étape « ${s.key} » dépend d'une étape inconnue : « ${d} »`);
  const out: PlanStep[] = [];
  const done = new Set<string>();
  while (out.length < steps.length) {
    const next = steps.filter((s) => !done.has(s.key) && (s.depends_on ?? []).every((d) => done.has(d)));
    if (!next.length) throw new Error("les dépendances du plan forment une boucle");
    for (const s of next) { out.push(s); done.add(s.key); }
  }
  return out;
}

export async function createMission(app: AppRow, input: { title: string; goal: string; steps: PlanStep[]; assetIds: string[]; agentId: string | null; userId: string | null }): Promise<{ mission: MissionRow; tasks: TaskRow[] }> {
  const steps = orderSteps(input.steps.map((s) => ({ ...s, key: String(s.key ?? "").trim(), depends_on: (s.depends_on ?? []).map(String) })));
  const { data: teamRows } = await admin().from("cl_app_agents").select("agent_id, role, agent:internal_agents(name)").eq("app_id", app.id);
  const team = (teamRows ?? []) as unknown as Array<{ agent_id: string; role: string; agent: { name: string } | null }>;
  const mission = await insert<MissionRow>("cl_missions", {
    app_id: app.id, title: input.title.trim().slice(0, 160) || "Mission", goal: input.goal.trim().slice(0, 8000),
    agent_id: input.agentId, asset_ids: input.assetIds, created_by: input.userId, status: "running",
    notes: [{ at: new Date().toISOString(), text: `Plan : ${steps.length} étape(s)` }],
  });
  const ids = new Map<string, string>();
  const tasks: TaskRow[] = [];
  let position = 0;
  for (const s of steps) {
    const role = WORK_ROLES.includes(s.role) ? s.role : "fullstack";
    const named = s.agent ? team.find((t) => t.agent_id === s.agent || t.agent?.name.toLowerCase() === String(s.agent).toLowerCase()) : undefined;
    const refs = (s.refs?.length ? s.refs.filter((r) => input.assetIds.includes(r)) : input.assetIds);
    const task = await insert<TaskRow>("cl_tasks", {
      app_id: app.id, mission_id: mission.id, step_key: s.key, title: s.title.trim().slice(0, 200), prompt: s.prompt.trim().slice(0, 8000),
      role, agent_id: named?.agent_id ?? null, kind: "feature", status: "queued", position: position++, created_by: input.userId,
      depends_on: (s.depends_on ?? []).map((d) => ids.get(d)!).filter(Boolean), asset_ids: refs,
    });
    ids.set(s.key, task.id);
    tasks.push(task);
  }
  const { enqueueTask } = await import("./agents.ts");
  for (const t of tasks) enqueueTask(t.id);
  return { mission, tasks };
}

// ── Le contexte commun donné aux agents ────────────────────────────────────

/** Ce qu'un agent reçoit en plus de sa tâche : la mission et les images. */
export async function taskContext(task: TaskRow): Promise<string> {
  const parts: string[] = [];
  if (task.mission_id) {
    const m = await getMission(task.mission_id).catch(() => null);
    if (m) {
      const siblings = await missionTasks(m.id);
      const { data: agents } = await admin().from("internal_agents").select("id, name").in("id", siblings.map((t) => t.agent_id).filter(Boolean) as string[]);
      const nameOf = (id: string | null) => ((agents ?? []) as Array<{ id: string; name: string }>).find((a) => a.id === id)?.name;
      const STATUS: Record<string, string> = { draft: "en attente", queued: "en file", running: "en cours", checking: "en CI", review: "à valider", merged: "fusionnée", failed: "en échec", rejected: "rejetée", cancelled: "annulée" };
      const lines = siblings.map((t) => {
        const who = nameOf(t.agent_id) ? `, ${nameOf(t.agent_id)}` : "";
        const head = `- ${t.id === task.id ? "[TOI] " : ""}${t.title} (${t.role}${who}) : ${STATUS[t.status] ?? t.status}`;
        const sum = t.id !== task.id && (t.status === "merged" || t.status === "review") && t.summary ? `\n  Ce qu'elle a posé : ${t.summary.replace(/\s+/g, " ").slice(0, 500)}` : "";
        return head + sum;
      });
      parts.push([
        `## La mission « ${m.title} »`,
        `L'objectif d'ensemble, fixé par l'orchestrateur :\n${m.goal.slice(0, 3000)}`,
        `Les étapes et qui les fait :\n${lines.join("\n")}`,
        "Tu fais ta part seulement. Les étapes fusionnées sont déjà dans main : réutilise ce qu'elles ont posé (tables, noms, composants), ne le refais pas. Si une autre étape doit faire quelque chose dont tu as besoin, ne la fais pas à sa place : dis-le dans ton résumé.",
      ].join("\n\n"));
    }
  }
  if (task.asset_ids?.length) {
    const ctx = await assetContext(task.asset_ids, { wait: true });
    if (ctx) parts.push(`## Les images de référence\nLa personne a joint ces images ; un modèle de vision les a décrites pour toi. Suis-les fidèlement (mise en page, textes, couleurs) quand ta tâche les concerne.\n\n${ctx}`);
  }
  return parts.join("\n\n");
}

// ── Le suivi ───────────────────────────────────────────────────────────────

export type TaskChange = "review" | "merged" | "failed" | "rejected" | "cancelled";

const chains = new Map<string, Promise<void>>();

/** Une étape a changé d'état : l'orchestrateur suit (une mission à la fois, dans l'ordre). */
export function onTaskChange(taskId: string, what: TaskChange) {
  void (async () => {
    const task = await getTask(taskId).catch(() => null);
    if (!task?.mission_id) return;
    const key = task.mission_id;
    const prev = chains.get(key) ?? Promise.resolve();
    const next = prev.then(() => handle(task.id, what)).catch((e) => console.warn("[cyberlogie] orchestrateur :", e instanceof Error ? e.message : e));
    chains.set(key, next);
    void next.finally(() => { if (chains.get(key) === next) chains.delete(key); });
  })();
}

function statusOf(tasks: TaskRow[]): MissionRow["status"] {
  if (tasks.length && tasks.every((t) => t.status === "merged")) return "done";
  if (tasks.some((t) => ["queued", "running", "checking"].includes(t.status))) return "running";
  if (tasks.some((t) => t.status === "review")) return "review";
  if (tasks.some((t) => ["failed", "rejected", "cancelled", "draft"].includes(t.status))) return "blocked";
  return "running";
}

/** Les étapes qui comptent : sans celles que l'orchestrateur a remplacées. */
const current = (m: MissionRow, tasks: TaskRow[]) => tasks.filter((t) => !hasNote(m, `replaced:${t.id}`));

async function handle(taskId: string, what: TaskChange) {
  const task = await getTask(taskId);
  const m = await getMission(task.mission_id!);
  if (m.status === "cancelled" || m.status === "done") return;
  if (hasNote(m, `replaced:${task.id}`)) return;
  const app = await getApp(m.app_id);
  const tasks = current(m, await missionTasks(m.id));
  const merged = tasks.filter((t) => t.status === "merged").length;

  if (what === "review") {
    const ci = task.ci_run_id ? await getCiRun(task.ci_run_id).catch(() => null) : null;
    if (ci && ci.status !== "passed") {
      await intervene(app, m, task, "La CI est restée rouge après les reprises automatiques.");
    } else {
      const review = task.ai_review ? (task.ai_review.verdict === "approve" ? ", relecture favorable" : ", la relecture demande encore des changements") : "";
      await postUpdate(m, `« ${task.title} » est prête : CI verte${review}. À vous de la valider sur sa carte.`);
    }
  } else if (what === "merged") {
    if (merged < tasks.length) {
      const next = tasks.filter((t) => t.status !== "merged" && (t.depends_on ?? []).includes(task.id)).map((t) => `« ${t.title} »`);
      await postUpdate(m, `« ${task.title} » est fusionnée (${merged}/${tasks.length}).${next.length ? ` Je lance la suite : ${next.join(", ")}.` : ""}`);
    }
  } else if (what === "failed") {
    await intervene(app, m, task, "L'étape a échoué.");
  } else {
    const blocked = tasks.filter((t) => (t.depends_on ?? []).includes(task.id) && !FINAL.has(t.status)).map((t) => `« ${t.title} »`);
    await postUpdate(m, `« ${task.title} » est ${what === "rejected" ? "rejetée" : "annulée"}.${blocked.length ? ` ${blocked.join(", ")} en dépend${blocked.length > 1 ? "ent" : ""} : dites-moi s'il faut la refaire autrement, ou annuler la mission.` : ""}`);
  }

  const fresh = current(await getMission(m.id), await missionTasks(m.id));
  const status = statusOf(fresh);
  if (status === "done") {
    const lines = fresh.map((t) => `- ${t.title}`).join("\n");
    await patchMission(m.id, { status: "done", finished_at: new Date().toISOString(), summary: `Toutes les étapes sont fusionnées :\n${lines}` });
    await postUpdate(m, `Mission « ${m.title} » terminée : les ${fresh.length} étapes sont fusionnées dans main. L'aperçu les montre déjà ; staging suit si son déploiement automatique est actif.`);
  } else if (status !== m.status) {
    await patchMission(m.id, { status });
  }
}

// ── L'intervention sur un échec ────────────────────────────────────────────

const ORCH_TOOLS = [
  { name: "revise_task", description: "Renvoie l'étape à son agent avec des consignes précises (ce qui a échoué, quoi faire autrement).", parameters: { type: "object", properties: { note: { type: "string" } }, required: ["note"] } },
  {
    name: "replace_task", description: "Remplace l'étape par une nouvelle (autre découpage, autre rôle) ; les étapes qui en dépendaient attendront la nouvelle.",
    parameters: { type: "object", properties: { title: { type: "string" }, prompt: { type: "string" }, role: { type: "string", enum: WORK_ROLES } }, required: ["title", "prompt", "role"] },
  },
  { name: "ask_human", description: "Rien d'automatique ne convient : explique à la personne ce qui bloque et ce qu'elle doit décider.", parameters: { type: "object", properties: { message: { type: "string" } }, required: ["message"] } },
];

async function intervene(app: AppRow, m: MissionRow, task: TaskRow, why: string) {
  const key = `intervened:${task.id}`;
  if (hasNote(m, key)) {
    await postUpdate(m, `« ${task.title} » bloque encore après mon intervention. ${why} Regardez sa carte : la renvoyer avec vos consignes, ou la rejeter.`);
    return;
  }
  await note(m, `Intervention sur « ${task.title} » : ${why}`, key);
  const ci = task.ci_run_id ? await getCiRun(task.ci_run_id).catch(() => null) : null;
  const failed = ci?.steps?.find((s) => s.status === "failed");
  const { data: events } = await admin().from("cl_task_events").select("kind, text").eq("task_id", task.id).order("id", { ascending: false }).limit(12);
  const siblings = await missionTasks(m.id);
  const situation = [
    `Mission « ${m.title} » : ${m.goal.slice(0, 1500)}`,
    `Les étapes :\n${siblings.map((t) => `- ${t.title} (${t.role}) : ${t.status}`).join("\n")}`,
    `L'étape en difficulté : « ${task.title} » (${task.role}, ${task.attempts} reprise(s) automatique(s)). ${why}`,
    `Ses consignes :\n${task.prompt.slice(0, 2000)}`,
    task.error ? `Erreur : ${task.error.slice(0, 1200)}` : "",
    failed ? `CI en échec à « ${failed.name} » (\`${failed.run}\`) :\n${String(failed.output ?? "").slice(-2500)}` : "",
    task.ai_review ? `Relecture : ${task.ai_review.verdict}. ${task.ai_review.summary}\n${task.ai_review.comments.filter((c) => c.severity !== "minor").map((c) => `- ${c.file ?? ""} ${c.comment}`).join("\n")}` : "",
    task.summary ? `Le résumé de l'agent :\n${task.summary.slice(0, 1500)}` : "",
    `Le fil récent :\n${((events ?? []) as Array<{ kind: string; text: string }>).reverse().map((e) => `${e.kind} : ${e.text.slice(0, 200)}`).join("\n")}`,
  ].filter(Boolean).join("\n\n");

  let acted = "";
  try {
    const { ephemeral } = await import("../harness/ephemeral.ts");
    const { reviseTask } = await import("./agents.ts");
    const r = await ephemeral({
      family: "cyberlogie-orchestrator",
      tier: "standard",
      maxSteps: 5,
      timeoutMs: 3 * 60_000,
      system: [
        "Tu es l'orchestrateur d'une équipe d'agents qui construit une application web (Next.js, Drizzle, template Cyber Base). Une étape de ta mission est en difficulté.",
        "Diagnostique la cause probable en une ou deux phrases, puis agis avec UN outil : revise_task (le plus souvent : consignes précises tirées de l'erreur), replace_task (si l'étape était mal découpée ou confiée au mauvais rôle), ou ask_human (si une décision humaine est nécessaire, par exemple toucher au noyau verrouillé).",
        "Termine par un message court pour la personne : ce qui s'est passé et ce que tu as fait. Français, phrases courtes, sans tirets longs.",
      ].join("\n"),
      messages: [{ role: "user", content: situation }],
      tools: ORCH_TOOLS,
      executor: async (name, args) => {
        if (acted) return "ERROR: une seule action par intervention.";
        if (name === "revise_task") {
          const fresh = await getTask(task.id);
          if (!["review", "failed"].includes(fresh.status)) return `ERROR: l'étape est « ${fresh.status} ».`;
          await reviseTask(task.id, `Consignes de l'orchestrateur :\n${String(args.note ?? "").slice(0, 3500)}`);
          acted = "revise";
          return "Étape renvoyée à son agent.";
        }
        if (name === "replace_task") {
          const t = await replaceTask(m, task, { title: String(args.title ?? ""), prompt: String(args.prompt ?? ""), role: String(args.role ?? "fullstack") });
          acted = "replace";
          return `Étape remplacée par « ${t.title} ».`;
        }
        if (name === "ask_human") { acted = "ask"; return "Message transmis."; }
        return `ERROR: outil inconnu ${name}`;
      },
      usage: { workspaceId: app.workspace_id, projectId: app.project_id, feature: "cyberlogie_orchestrator", metadata: { app_id: app.id, mission_id: m.id, task_id: task.id } },
    });
    const text = r.content.trim();
    await postUpdate(m, text || (acted ? `J'ai repris « ${task.title} ».` : `« ${task.title} » est en difficulté : ${why} Regardez sa carte.`));
    await note(m, `Intervention : ${acted || "aucune action"}`);
  } catch (e) {
    await postUpdate(m, `« ${task.title} » est en difficulté (${why}) et je n'ai pas pu analyser l'échec : ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}. Regardez sa carte.`);
  }
}

/** Remplace une étape : la nouvelle hérite de ses dépendances, ses dépendantes l'attendent. */
async function replaceTask(m: MissionRow, old: TaskRow, s: { title: string; prompt: string; role: string }): Promise<TaskRow> {
  if (!s.title.trim() || !s.prompt.trim()) throw new Error("un titre et des consignes sont requis");
  await note(m, `Remplacement de « ${old.title} » par « ${s.title} »`, `replaced:${old.id}`);
  const task = await insert<TaskRow>("cl_tasks", {
    app_id: old.app_id, mission_id: m.id, step_key: old.step_key, title: s.title.trim().slice(0, 200), prompt: s.prompt.trim().slice(0, 8000),
    role: WORK_ROLES.includes(s.role) ? s.role : "fullstack", kind: old.kind === "fix" ? "fix" : "feature", status: "queued",
    position: old.position, created_by: old.created_by, depends_on: old.depends_on, asset_ids: old.asset_ids,
  });
  const { cancelTask, enqueueTask } = await import("./agents.ts");
  for (const t of await missionTasks(m.id)) {
    if (!(t.depends_on ?? []).includes(old.id)) continue;
    const deps = t.depends_on.map((d) => (d === old.id ? task.id : d));
    await updateTask(t.id, { depends_on: deps, ...(t.status === "draft" ? { status: "queued" as const } : {}) });
    if (t.status === "draft" || t.status === "queued") enqueueTask(t.id);
  }
  if (!FINAL.has(old.status)) await cancelTask(old.id).catch(() => {});
  enqueueTask(task.id);
  return task;
}

// ── Lire, annuler ──────────────────────────────────────────────────────────

export async function listMissions(appId: string, limit = 20) {
  const { data } = await admin().from("cl_missions").select("*").eq("app_id", appId).order("created_at", { ascending: false }).limit(limit);
  const missions = (data ?? []) as MissionRow[];
  if (!missions.length) return [];
  const { data: tasks } = await admin().from("cl_tasks").select("id, mission_id, title, status, role, agent_id, depends_on, step_key, position, ai_review").in("mission_id", missions.map((m) => m.id)).order("position");
  type Step = { id: string; mission_id: string; title: string; status: string; role: string; agent_id: string | null; depends_on: string[]; step_key: string | null; position: number; ai_review: unknown };
  return missions.map((m) => ({ ...m, tasks: ((tasks ?? []) as Step[]).filter((t) => t.mission_id === m.id) }));
}

export async function cancelMission(id: string) {
  const m = await getMission(id);
  if (m.status === "done" || m.status === "cancelled") return m;
  await patchMission(m.id, { status: "cancelled", finished_at: new Date().toISOString() });
  const { cancelTask } = await import("./agents.ts");
  for (const t of await missionTasks(m.id)) if (!FINAL.has(t.status) && t.status !== "review") await cancelTask(t.id).catch(() => {});
  await postUpdate(m, `Mission « ${m.title} » annulée. Les étapes déjà fusionnées restent dans main ; celles en revue attendent toujours votre décision.`);
  return getMission(m.id);
}

/** Les missions en cours, pour le contexte de l'orchestrateur dans la discussion. */
export async function activeMissionsText(appId: string): Promise<string> {
  const list = (await listMissions(appId, 6)).filter((m) => !["done", "cancelled"].includes(m.status));
  if (!list.length) return "aucune";
  return list.map((m) => `« ${m.title} » (${m.id}, ${m.status}) : ${m.tasks.map((t) => `${t.title} [${t.status}]`).join(" ; ")}`).join("\n");
}
