
// Room orchestrator — the assistant as the room's conductor.
//
// A service dashboard's rooms used to be flat: the human wrote, the mentioned
// agent (or the default responder) answered the whole request alone. Anything
// needing two specialists in a given order had to be hand-routed message by
// message.
//
// This module makes the room's assistant the CENTRAL NODE instead. On every
// unaddressed turn it decides one of four things:
//
//   answer   — it can handle this itself; reply directly.
//   route    — one teammate is clearly the right hands for it; hand the prompt
//              over, with the reason stated in the room.
//   mission  — this is real multi-agent work; decompose it into MILESTONES
//              holding TASKS, assign each task to the best-fitting agent,
//              declare what each task depends on, then DRIVE it.
//   staff    — nobody in the room fits; create the specialist first (from the
//              user's plain-language description), then route or plan.
//
// Driving a mission is the part that matters. `advanceRoomMission` runs the
// frontier: it dispatches exactly the tasks whose dependencies are satisfied,
// pauses on the rest, and is re-entered when a task's run finishes — at which
// point the finished task's RESULT is folded into the briefs of the tasks that
// were waiting on it, the kanban card moves, the outcome is written to the
// agents' shared memory, and the next frontier goes out. When nothing is left,
// the orchestrator posts the mission's closing report in the room.
//
// Everything an agent does inside a mission runs on the SAME engine as a normal
// room turn (the OpenCode harness, harness/runs.ts), so a task that takes twenty
// minutes is handled exactly like a chat turn.

import type { SupabaseClient } from "@supabase/supabase-js";
import { callAi, safeParseJson, type ChatMessage } from "./ai.ts";
import { resolveProvider, cheapProvider } from "./model-router.ts";
import { judge, choice, readChoice, qid } from "./typesafe.ts";
import { deriveContract } from "./agent-loop.ts";

type Admin = SupabaseClient;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

export interface RoomRef {
  id: string;
  dashboard_id: string;
  workspace_id: string;
  project_id: string;
  title: string;
}

export interface RosterAgent {
  id: string;
  name: string;
  persona: string | null;
  instructions: string | null;
  /** The other two files (0210) — who it is, and what its user prefers. */
  soul?: string | null;
  preferences?: string | null;
  role?: string | null;
  /** Provider/model pin from the agent's settings — see resolveProvider. */
  model?: string | null;
  is_orchestrator: boolean | null;
  temperature?: number | null;
  created_by?: string | null;
  swarm_enabled?: boolean | null;
  swarm_max_concurrency?: number | null;
  service_dashboard_id?: string | null;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export interface PlannedTask {
  ref: string;                 // planner-local id ("t1"), used to express deps
  title: string;
  brief: string;
  agent: string;               // agent NAME as written by the planner
  milestone: string;           // milestone ref ("m1")
  depends_on: string[];        // planner-local task refs
}

export interface PlannedMilestone {
  ref: string;                 // "m1"
  title: string;
  description?: string;
  /** Relative planning window in days from the mission start — the timeline
   *  needs something to draw before anything has run. */
  day_start?: number;
  day_end?: number;
}

export interface NewAgentSpec {
  name: string;
  role: string;
  instructions: string;
}

export interface RouteDecision {
  mode: "answer" | "route" | "mission";
  /** Chosen agent NAME for "route". */
  agent?: string;
  /** One short sentence, shown in the room. */
  reason: string;
  /** Agents to create before executing (any mode). */
  new_agents?: NewAgentSpec[];
  mission?: {
    title: string;
    objective: string;
    rationale: string;
    milestones: PlannedMilestone[];
    tasks: PlannedTask[];
  };
}

/** The decomposition contract, shared by the router and the explicit
 *  "plan me a mission" path so both produce the same shape. */
const MISSION_SHAPE = [
  `POUR UNE MISSION :`,
  `- "milestones" = les JALONS, dans l'ordre chronologique (3 à 6). Chacun a un "ref" ("m1", "m2"…), un titre court, et une fenêtre indicative en jours depuis le départ ("day_start", "day_end", entiers ≥ 0).`,
  `- "tasks" = les TÂCHES (3 à 12). Chacune : "ref" ("t1"…), "title" court, "brief" (consigne complète et autonome donnée à l'agent : quoi produire, avec quoi, comment vérifier), "agent" (NOM EXACT d'un agent de la liste ou d'un new_agent), "milestone" (ref du jalon) et "depends_on" (refs des tâches dont elle a besoin — vide si elle peut démarrer tout de suite).`,
  `- LE PARALLÉLISME EST GRATUIT : deux tâches qui n'ont pas besoin l'une de l'autre doivent avoir des depends_on vides ou disjoints — elles partiront en même temps. Ne chaîne QUE ce qui est réellement séquentiel.`,
  `- La dernière tâche est en général une synthèse/consolidation qui dépend des autres.`,
].join("\n");

/** How the roster is described to the router — name, role, and what it is for. */
function rosterCard(a: RosterAgent): string {
  const bits = [a.role, a.persona].filter(Boolean).join(" — ");
  const how = a.instructions ? ` Instructions: ${String(a.instructions).replace(/\s+/g, " ").slice(0, 220)}` : "";
  return `- ${a.name}${a.is_orchestrator ? " (l'assistant — toi)" : ""}: ${bits || "(pas de rôle décrit)"}.${how}`;
}

/**
 * Decide what happens to this turn. Deliberately ONE call: routing must be
 * cheap enough to run on every unaddressed message, or the room gets slow and
 * people go back to @mentioning by hand.
 *
 * The router is told to prefer the *smallest* thing that works — answering
 * beats routing, routing beats a mission — because a mission that should have
 * been a sentence is the most annoying failure mode of an orchestrator.
 */
export async function routeTurn(opts: {
  room: RoomRef;
  dashboardName: string;
  assistant: RosterAgent;
  roster: RosterAgent[];
  thread: Array<{ who: string; text: string }>;
  userText: string;
  /** Missions already running in this room — a follow-up usually belongs to one. */
  openMissions: Array<{ id: string; title: string }>;
  /**
   * The human explicitly asked for a mission (the "Nouvelle mission" form), so
   * the routing question is settled — only the DECOMPOSITION is still open.
   * Skipping the answer/route branches here matters: asked to plan, the router
   * would otherwise sometimes decide the brief was "just a question".
   */
  forceMission?: boolean;
  /** Le client de service, pour le jugement rapide. Absent = routage génératif,
   *  comme avant. */
  admin?: Admin;
}): Promise<RouteDecision> {
  const roster = opts.roster.filter((a) => !a.is_orchestrator);

  // ── Le chemin rapide ──────────────────────────────────────────────────────
  //
  // Router coûte aujourd'hui un appel génératif de 2 200 tokens sur CHAQUE
  // message non adressé d'une room. Or la question est un classement : « je
  // réponds, je passe à quelqu'un, ou c'est un chantier ? » puis « à qui ? ».
  //
  // Une planification de mission n'y passe jamais : elle demande d'ÉCRIRE un
  // découpage, ce qu'un modèle System One ne fait pas. Et un doute, ici, coûte
  // cher — un message routé au mauvais agent se voit — donc on n'agit qu'au
  // dessus du seuil de confiance, sinon on laisse le routeur génératif trancher.
  if (!opts.forceMission && opts.admin) {
    const fast = await fastRoute(opts.admin, opts, roster).catch(() => null);
    if (fast) return normalizeDecision(fast, roster, false);
  }
  const system = opts.forceMission ? [
    `Tu es « ${opts.assistant.name} », l'assistant-chef d'orchestre du service « ${opts.dashboardName} ».`,
    `Un humain te demande de PLANIFIER une mission collective. Tu ne fais pas le travail : tu le DÉCOUPES et tu le RÉPARTIS.`,
    ``,
    `AGENTS DISPONIBLES DANS LA ROOM :`,
    roster.length ? roster.map(rosterCard).join("\n") : "(aucun agent spécialisé — seulement toi)",
    ``,
    `SI PERSONNE NE CONVIENT pour une partie du travail : ajoute dans "new_agents" le ou les agents à créer (nom court, rôle en une ligne, instructions opérationnelles précises) puis utilise leur nom dans les tâches. Max 3.`,
    ``,
    MISSION_SHAPE,
    ``,
    `Réponds en JSON STRICT, sans prose ni fence :`,
    `{"mode":"mission","reason":"une phrase, en français","new_agents":[{"name":"","role":"","instructions":""}],`,
    ` "mission":{"title":"","objective":"","rationale":"pourquoi ce découpage, 2 phrases","milestones":[{"ref":"m1","title":"","description":"","day_start":0,"day_end":2}],`,
    `  "tasks":[{"ref":"t1","title":"","brief":"","agent":"","milestone":"m1","depends_on":[]}]}}`,
    `Omets "new_agents" quand il n'y en a pas. "mode" vaut TOUJOURS "mission".`,
  ].join("\n") : [
    `Tu es « ${opts.assistant.name} », l'assistant-chef d'orchestre du service « ${opts.dashboardName} ».`,
    `Tu reçois chaque message d'une room et tu décides QUI fait QUOI. Tu ne fais pas le travail ici : tu ORIENTES.`,
    ``,
    `AGENTS DISPONIBLES DANS LA ROOM :`,
    roster.length ? roster.map(rosterCard).join("\n") : "(aucun agent spécialisé — seulement toi)",
    opts.openMissions.length
      ? `\nMISSIONS DÉJÀ EN COURS DANS CETTE ROOM : ${opts.openMissions.map((m) => `"${m.title}"`).join(", ")}\n` +
        `⚠️ Si le message est un SUIVI de l'une d'elles (question sur l'avancement, correction, précision, relance), NE crée PAS une nouvelle mission : réponds toi-même ("answer") ou route vers l'agent concerné ("route"). On ne crée une mission que pour du travail NOUVEAU.`
      : "",
    ``,
    `CHOISIS LE PLUS PETIT MODE QUI SUFFIT — dans cet ordre :`,
    `1. "answer" — question, information, avis, précision, salutation, ou tâche courte que tu fais toi-même. C'est le cas LE PLUS FRÉQUENT : n'invente pas de projet là où on te pose une question.`,
    `2. "route" — un seul agent de la liste est manifestement le bon exécutant (une seule compétence, un seul livrable). Donne son NOM EXACT dans "agent".`,
    `3. "mission" — le travail demande PLUSIEURS interventions (plusieurs compétences, ou des étapes qui dépendent les unes des autres, ou un vrai livrable composite). Découpe-le.`,
    ``,
    `SI PERSONNE NE CONVIENT : ajoute dans "new_agents" le ou les agents à créer (nom court, rôle en une ligne, instructions opérationnelles précises) puis utilise leur nom dans "agent" / dans les tâches. Ne crée un agent que si aucun agent existant ne peut raisonnablement faire le travail. Max 3.`,
    ``,
    MISSION_SHAPE,
    ``,
    `Réponds en JSON STRICT, sans prose ni fence :`,
    `{"mode":"answer"|"route"|"mission","reason":"une phrase, en français","agent":"Nom exact (mode route)","new_agents":[{"name":"","role":"","instructions":""}],`,
    ` "mission":{"title":"","objective":"","rationale":"pourquoi ce découpage, 2 phrases","milestones":[{"ref":"m1","title":"","description":"","day_start":0,"day_end":2}],`,
    `  "tasks":[{"ref":"t1","title":"","brief":"","agent":"","milestone":"m1","depends_on":[]}]}}`,
    `Omets "mission" hors du mode mission, et "new_agents" quand il n'y en a pas.`,
  ].filter(Boolean).join("\n");

  const thread = opts.thread.slice(-12).map((m) => `[${m.who}] ${m.text.slice(0, 600)}`).join("\n");
  const res = await callAi({
    task: "classification",
    provider: cheapProvider(),
    jsonMode: true,
    maxTokens: 2200,
    temperature: 0.2,
    systemPrompt: system,
    userPrompt: opts.forceMission
      ? `# Mission à planifier\n${opts.userText.slice(0, 4000)}${thread ? `\n\n# Contexte de la room\n${thread}` : ""}`
      : `# Fil de la room\n${thread || "(vide)"}\n\n# Message à traiter\n${opts.userText.slice(0, 3000)}`,
  });
  const parsed = safeParseJson<RouteDecision>(res.content);
  if (!parsed?.mode) {
    return opts.forceMission
      ? { mode: "answer", reason: "Planification indisponible." }
      : { mode: "answer", reason: "Routage indisponible — je réponds moi-même." };
  }
  if (opts.forceMission) parsed.mode = "mission";
  return normalizeDecision(parsed, roster, opts.forceMission === true);
}

/**
 * Le routage en une passe typée : le mode, et le destinataire.
 *
 * Les deux questions partent ensemble — c'est le même état, et une seule
 * requête. Le mode « mission » n'est jamais tranché ici : s'il ressort, on rend
 * la main au routeur génératif, seul capable d'écrire le découpage qui doit
 * suivre.
 */
async function fastRoute(
  admin: Admin,
  opts: {
    room: RoomRef; dashboardName: string; assistant: RosterAgent;
    thread: Array<{ who: string; text: string }>; userText: string;
    openMissions: Array<{ id: string; title: string }>;
  },
  roster: RosterAgent[],
): Promise<RouteDecision | null> {
  const byQid = new Map<string, RosterAgent>();
  const agentCriteria: Record<string, string | null> = {};
  for (const a of roster.slice(0, 100)) {
    const key = qid(a.name);
    if (agentCriteria[key] !== undefined) continue;
    agentCriteria[key] = [a.role, a.persona].filter(Boolean).join(" — ").slice(0, 180) || null;
    byQid.set(key, a);
  }

  // Les trois modes se ressemblent — c'est précisément le cas où la
  // documentation demande de dire ce que chaque option NE couvre PAS, et de
  // donner des exemples. Sans `not_for`, « répondre » et « router » se
  // disputent chaque message un peu technique.
  const questions: Record<string, ReturnType<typeof choice>> = {
    mode: choice("Que faut-il faire de ce message ?", {
      answer: {
        what: "L'assistant répond lui-même : question, information, avis, précision, salutation, ou suivi d'un travail déjà lancé.",
        not_for: "Un vrai travail à produire, même court, qui appartient à un spécialiste de l'équipe.",
        examples: [
          "Où en est la mission sur le catalogue ?",
          "Merci, c'est parfait.",
          "Qu'est-ce que tu me conseilles entre les deux ?",
        ],
      },
      route: {
        what: "Un seul agent spécialisé de l'équipe est manifestement le bon exécutant, pour un seul livrable.",
        not_for: "Une question à laquelle l'assistant peut répondre, ou un travail qui demande plusieurs compétences.",
        examples: [
          "Rédige la fiche produit de la nouvelle référence.",
          "Analyse les tickets de la semaine et sors les trois irritants principaux.",
        ],
      },
      mission: {
        what: "Le travail demande plusieurs interventions, plusieurs compétences, ou des étapes qui dépendent les unes des autres.",
        not_for: "Une demande qu'un seul agent traite d'un bout à l'autre.",
        examples: [
          "Lance le plan de lancement du produit pour septembre.",
          "Refais toute la documentation client et mets à jour le site.",
        ],
      },
    }),
  };
  if (byQid.size > 0) {
    questions.agent = choice("Quel agent de l'équipe est le bon exécutant ?", agentCriteria);
  }

  const verdict = await judge(
    { admin, workspaceId: opts.room.workspace_id, projectId: opts.room.project_id },
    "agent_choice",
    {
      service: opts.dashboardName,
      fil: opts.thread.slice(-8).map((m) => `[${m.who}] ${m.text.slice(0, 400)}`),
      missions_en_cours: opts.openMissions.map((m) => m.title),
      message: opts.userText.slice(0, 2000),
    },
    questions,
    { subject: `room ${opts.room.title}` },
  );
  if (!verdict?.apply) return null;

  const mode = readChoice(verdict, "mode");
  if (!mode || mode.confidence < verdict.threshold) return null;
  // Un chantier se DÉCOUPE, et ça s'écrit. Ce modèle ne rédige pas : la main
  // repasse au routeur génératif, qui fera les deux d'un coup.
  if (mode.choice === "mission") return null;

  if (mode.choice === "answer") {
    return { mode: "answer", reason: `Question directe (confiance ${mode.confidence.toFixed(2)}).` };
  }

  const who = readChoice(verdict, "agent");
  const target = who ? byQid.get(who.choice) : null;
  // Router sans savoir vers qui n'est pas router : on répond soi-même plutôt
  // que d'envoyer le message au hasard.
  if (!target || !who || who.confidence < verdict.threshold) return null;
  return {
    mode: "route",
    agent: target.name,
    reason: `${target.name} est le bon exécutant (confiance ${who.confidence.toFixed(2)}).`,
  };
}

/** Trust nothing the model wrote about names, refs or dependencies — a bad ref
 *  here would deadlock a mission forever. */
function normalizeDecision(d: RouteDecision, roster: RosterAgent[], forceMission = false): RouteDecision {
  const out: RouteDecision = {
    mode: d.mode === "mission" || d.mode === "route" ? d.mode : "answer",
    reason: str(d.reason).slice(0, 300) || "—",
    new_agents: (d.new_agents ?? []).filter((a) => str(a?.name).trim()).slice(0, 3).map((a) => ({
      name: str(a.name).trim().slice(0, 60),
      role: str(a.role).trim().slice(0, 200),
      instructions: str(a.instructions).trim().slice(0, 4000),
    })),
  };
  const known = new Set([...roster.map((a) => a.name), ...(out.new_agents ?? []).map((a) => a.name)]);
  if (out.mode === "route") {
    const wanted = str(d.agent).trim();
    const match = [...known].find((n) => n.toLowerCase() === wanted.toLowerCase())
      ?? [...known].find((n) => wanted && n.toLowerCase().includes(wanted.toLowerCase()));
    if (!match) return { ...out, mode: "answer", reason: out.reason };
    out.agent = match;
    return out;
  }
  if (out.mode !== "mission") return out;

  const m = d.mission;
  const milestones = (m?.milestones ?? []).filter((x) => str(x?.title).trim()).slice(0, 8)
    .map((x, i) => ({
      ref: str(x.ref).trim() || `m${i + 1}`,
      title: str(x.title).trim().slice(0, 160),
      description: str(x.description).slice(0, 600),
      day_start: Number.isFinite(Number(x.day_start)) ? Math.max(0, Math.round(Number(x.day_start))) : i,
      day_end: Number.isFinite(Number(x.day_end)) ? Math.max(0, Math.round(Number(x.day_end))) : i + 1,
    }));
  const msRefs = new Set(milestones.map((x) => x.ref));

  const rawTasks = (m?.tasks ?? []).filter((t) => str(t?.title).trim()).slice(0, 16);
  const taskRefs = new Set(rawTasks.map((t, i) => str(t.ref).trim() || `t${i + 1}`));
  const tasks: PlannedTask[] = rawTasks.map((t, i) => {
    const ref = str(t.ref).trim() || `t${i + 1}`;
    const wanted = str(t.agent).trim();
    const agent = [...known].find((n) => n.toLowerCase() === wanted.toLowerCase())
      ?? [...known].find((n) => wanted && n.toLowerCase().includes(wanted.toLowerCase()))
      ?? "";
    return {
      ref,
      title: str(t.title).trim().slice(0, 160),
      brief: str(t.brief).trim().slice(0, 4000) || str(t.title),
      agent,
      milestone: msRefs.has(str(t.milestone).trim()) ? str(t.milestone).trim() : (milestones[0]?.ref ?? ""),
      // Drop unknown refs and self-references — either would make the task
      // permanently unready, which is a silent hang rather than an error.
      depends_on: (Array.isArray(t.depends_on) ? t.depends_on : [])
        .map(String).filter((r) => r !== ref && taskRefs.has(r)).slice(0, 8),
    };
  });
  // A mission with fewer than two real tasks is not a mission — downgrade it
  // rather than ceremonially tracking a single step. Unless the human asked
  // for one explicitly: then their intent outranks the heuristic.
  if (tasks.length < 2 && !forceMission) {
    return { ...out, mode: tasks.length === 1 && tasks[0].agent ? "route" : "answer", agent: tasks[0]?.agent, reason: out.reason };
  }
  out.mission = {
    title: str(m?.title).trim().slice(0, 160) || "Mission",
    objective: str(m?.objective).trim().slice(0, 2000),
    rationale: str(m?.rationale).trim().slice(0, 1200),
    milestones: milestones.length ? milestones : [{ ref: "m1", title: "Exécution", day_start: 0, day_end: 3 }],
    tasks,
  };
  return out;
}

// ---------------------------------------------------------------------------
// Staffing — the orchestrator can hire
// ---------------------------------------------------------------------------

/** Create the agents the router asked for, add them to the room, and return a
 *  name → id map. Failures are skipped, never fatal: a mission with one
 *  unstaffed task is still worth running. */
export async function ensureAgents(
  admin: Admin, room: RoomRef, specs: NewAgentSpec[], createdBy: string | null,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const spec of specs) {
    const { data, error } = await admin.from("internal_agents").insert({
      workspace_id: room.workspace_id, project_id: room.project_id,
      service_dashboard_id: room.dashboard_id,
      name: spec.name, role: spec.role || null, instructions: spec.instructions || null,
      chat_enabled: true, mission_enabled: true, created_by: createdBy,
    }).select("id, name").single();
    if (error || !data) continue;
    const id = (data as { id: string }).id;
    out.set(spec.name, id);
    await admin.from("service_room_agents").insert({ room_id: room.id, agent_id: id }).then(() => {}, () => {});
  }
  return out;
}

// ---------------------------------------------------------------------------
// Mission persistence — a room mission IS a tracker mission (0326)
// ---------------------------------------------------------------------------
//
// The mission is a pj_projects row (room_id, execution_status), its milestones
// are pj_modules, its tasks pj_issues (agent in pj_issue_agents, milestone in
// pj_module_issues, dependencies as blocked_by relations, execution state in
// run_status). The frontier below works on the TaskRow shape; the helpers in
// this section are the only code that knows the tables.

interface MissionRow {
  id: string; room_id: string; dashboard_id: string; workspace_id: string; project_id: string;
  title: string; objective: string | null; status: string; orchestrator_agent_id: string | null;
}

const MISSION_COLS = "id, room_id, dashboard_id, workspace_id, project_id, name, brief, execution_status, planning_lead_agent_id";

export async function loadMission(admin: Admin, missionId: string): Promise<MissionRow | null> {
  const { data } = await admin.from("pj_projects").select(MISSION_COLS).eq("id", missionId).maybeSingle();
  const r = data as {
    id: string; room_id: string | null; dashboard_id: string | null; workspace_id: string; project_id: string;
    name: string; brief: string | null; execution_status: string | null; planning_lead_agent_id: string | null;
  } | null;
  if (!r || !r.room_id || !r.execution_status) return null;
  return {
    id: r.id, room_id: r.room_id, dashboard_id: r.dashboard_id ?? "", workspace_id: r.workspace_id, project_id: r.project_id,
    title: r.name, objective: r.brief, status: r.execution_status, orchestrator_agent_id: r.planning_lead_agent_id,
  };
}

async function setMissionState(admin: Admin, missionId: string, patch: { status?: string; completed_at?: string }) {
  await admin.from("pj_projects").update({
    ...(patch.status ? { execution_status: patch.status } : {}),
    ...(patch.completed_at ? { completed_at: patch.completed_at } : {}),
    updated_at: new Date().toISOString(),
  }).eq("id", missionId);
}

const TASK_COLS = "id, pj_project_id, name, agent_brief, run_status, sort_order, run_id, result_summary, run_started_at, "
  + "pj_issue_agents(agent_id), pj_module_issues(module_id)";

interface TaskDbRow {
  id: string; pj_project_id: string; name: string; agent_brief: string | null; run_status: string; sort_order: number;
  run_id: string | null; result_summary: string | null; run_started_at: string | null;
  pj_issue_agents: Array<{ agent_id: string }> | null; pj_module_issues: Array<{ module_id: string }> | null;
}

/** The mission's tasks, in plan order, with their agent, milestone and dependencies. */
export async function loadTasks(admin: Admin, missionId: string): Promise<TaskRow[]> {
  const { data } = await admin.from("pj_issues").select(TASK_COLS)
    .eq("pj_project_id", missionId).not("run_status", "is", null).is("archived_at", null)
    .order("sort_order", { ascending: true });
  const rows = (data ?? []) as unknown as TaskDbRow[];
  if (!rows.length) return [];
  const { data: rels } = await admin.from("pj_issue_relations").select("issue_id, related_id")
    .in("issue_id", rows.map((r) => r.id)).eq("relation_type", "blocked_by");
  const deps = new Map<string, string[]>();
  for (const r of (rels ?? []) as Array<{ issue_id: string; related_id: string }>) {
    deps.set(r.issue_id, [...(deps.get(r.issue_id) ?? []), r.related_id]);
  }
  return rows.map((r) => ({
    id: r.id, mission_id: r.pj_project_id,
    milestone_id: r.pj_module_issues?.[0]?.module_id ?? null,
    agent_id: r.pj_issue_agents?.[0]?.agent_id ?? null,
    title: r.name, description: r.agent_brief, status: r.run_status, position: r.sort_order,
    depends_on: deps.get(r.id) ?? [], run_id: r.run_id, result_summary: r.result_summary,
  }));
}

export async function loadTask(admin: Admin, taskId: string): Promise<(TaskRow & { workspace_id: string }) | null> {
  const { data } = await admin.from("pj_issues").select(`${TASK_COLS}, workspace_id`).eq("id", taskId).maybeSingle();
  const r = data as unknown as (TaskDbRow & { workspace_id: string }) | null;
  if (!r || !r.run_status) return null;
  return {
    id: r.id, mission_id: r.pj_project_id, workspace_id: r.workspace_id,
    milestone_id: r.pj_module_issues?.[0]?.module_id ?? null, agent_id: r.pj_issue_agents?.[0]?.agent_id ?? null,
    title: r.name, description: r.agent_brief, status: r.run_status, position: r.sort_order,
    depends_on: [], run_id: r.run_id, result_summary: r.result_summary,
  };
}

interface TaskPatch {
  status?: string; result_summary?: string | null; description?: string | null;
  run_id?: string | null; message_id?: string | null; started_at?: string | null; finished_at?: string | null;
  agent_id?: string | null;
}

/**
 * Write a task. `onlyIf` makes it a claim: the update applies only while the
 * task is still in that state, and the return value says whether it did (two
 * deliveries racing for the same task cannot both win).
 */
export async function patchTask(admin: Admin, taskId: string, patch: TaskPatch, onlyIf?: string): Promise<boolean> {
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.status !== undefined) row.run_status = patch.status;
  if (patch.result_summary !== undefined) row.result_summary = patch.result_summary;
  if (patch.description !== undefined) row.agent_brief = patch.description;
  if (patch.run_id !== undefined) row.run_id = patch.run_id;
  if (patch.message_id !== undefined) row.run_message_id = patch.message_id;
  if (patch.started_at !== undefined) row.run_started_at = patch.started_at;
  if (patch.finished_at !== undefined) row.run_finished_at = patch.finished_at;
  let q = admin.from("pj_issues").update(row).eq("id", taskId);
  if (onlyIf) q = q.eq("run_status", onlyIf);
  const { data } = await q.select("id, workspace_id").maybeSingle();
  if (!data) return false;
  if (patch.agent_id !== undefined) {
    // One task, one agent: the assignment is replaced, never stacked.
    await admin.from("pj_issue_agents").delete().eq("issue_id", taskId);
    if (patch.agent_id) {
      await admin.from("pj_issue_agents").insert({
        issue_id: taskId, agent_id: patch.agent_id, workspace_id: (data as { workspace_id: string }).workspace_id,
      });
    }
  }
  return true;
}

/** A readable identifier free in the project (« Plan de lancement » : PDL, PDL2…). */
async function missionIdentifier(admin: Admin, projectId: string, title: string): Promise<string> {
  const { data } = await admin.rpc("pj_identifier_for", { p_project: projectId, p_name: title });
  return typeof data === "string" && data ? data : `M${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

/** The mission row itself, retried once if two missions race for the same identifier. */
async function insertMission(
  admin: Admin, room: RoomRef, orchestratorId: string | null,
  input: { title: string; objective: string; rationale: string }, createdBy: string | null,
): Promise<{ id: string; workspace_id: string } | null> {
  const now = new Date();
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await admin.from("pj_projects").insert({
      workspace_id: room.workspace_id, project_id: room.project_id, dashboard_id: room.dashboard_id,
      name: input.title.slice(0, 160), identifier: await missionIdentifier(admin, room.project_id, input.title),
      description: input.objective.slice(0, 2000) || null, brief: input.objective.slice(0, 2000) || null,
      planning_status: "executing", planning_summary: input.rationale || null, planning_lead_agent_id: orchestratorId,
      room_id: room.id, execution_status: "planning", started_at: now.toISOString(), start_date: now.toISOString().slice(0, 10),
      created_by: createdBy,
    }).select("id, workspace_id").single();
    if (data) return data as { id: string; workspace_id: string };
    if (!/duplicate|unique/i.test(error?.message ?? "")) return null;
  }
  return null;
}

async function insertMilestone(
  admin: Admin, missionId: string, workspaceId: string,
  ms: { title: string; description?: string | null; position: number; startsAt: number; endsAt: number },
): Promise<string | null> {
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  const { data } = await admin.from("pj_modules").insert({
    pj_project_id: missionId, workspace_id: workspaceId, name: ms.title.slice(0, 160), description: ms.description ?? "",
    status: "planned", start_date: day(ms.startsAt), target_date: day(ms.endsAt), sort_order: ms.position,
  }).select("id").single();
  return (data as { id: string } | null)?.id ?? null;
}

/** A task: the item, its agent (and the mission's crew), its milestone. */
export async function insertTask(
  admin: Admin, mission: { id: string; workspace_id: string },
  t: { title: string; brief: string; agentId: string | null; milestoneId: string | null; position: number },
): Promise<string | null> {
  const { data } = await admin.from("pj_issues").insert({
    pj_project_id: mission.id, workspace_id: mission.workspace_id,
    name: t.title.slice(0, 160), description_text: "", description_html: "",
    agent_brief: t.brief.slice(0, 4000) || t.title, priority: "none", sort_order: t.position, run_status: "todo",
  }).select("id").single();
  const id = (data as { id: string } | null)?.id ?? null;
  if (!id) return null;
  if (t.agentId) {
    await admin.from("pj_issue_agents").insert({ issue_id: id, agent_id: t.agentId, workspace_id: mission.workspace_id });
    await admin.from("pj_project_agents").upsert(
      { pj_project_id: mission.id, agent_id: t.agentId, workspace_id: mission.workspace_id, role: "contributor" },
      { onConflict: "pj_project_id,agent_id", ignoreDuplicates: true },
    );
  }
  if (t.milestoneId) {
    await admin.from("pj_module_issues").insert({ module_id: t.milestoneId, issue_id: id, workspace_id: mission.workspace_id });
  }
  return id;
}

export async function createMission(
  admin: Admin,
  room: RoomRef,
  assistant: RosterAgent,
  plan: NonNullable<RouteDecision["mission"]>,
  agentIdByName: Map<string, string>,
  createdBy: string | null,
): Promise<string | null> {
  const mission = await insertMission(admin, room, assistant.id,
    { title: plan.title, objective: plan.objective, rationale: plan.rationale }, createdBy);
  if (!mission) return null;
  const missionId = mission.id;

  const day0 = Date.now();
  const DAY = 24 * 3600 * 1000;
  const msIdByRef = new Map<string, string>();
  for (let i = 0; i < plan.milestones.length; i++) {
    const ms = plan.milestones[i];
    const id = await insertMilestone(admin, missionId, mission.workspace_id, {
      title: ms.title, description: ms.description ?? null, position: i,
      startsAt: day0 + (ms.day_start ?? i) * DAY,
      endsAt: day0 + Math.max((ms.day_end ?? i + 1), (ms.day_start ?? i) + 1) * DAY,
    });
    if (id) msIdByRef.set(ms.ref, id);
  }

  // Every task first, to get real ids; then the dependencies between them.
  const taskIdByRef = new Map<string, string>();
  for (let i = 0; i < plan.tasks.length; i++) {
    const t = plan.tasks[i];
    const id = await insertTask(admin, mission, {
      title: t.title, brief: t.brief, agentId: agentIdByName.get(t.agent) ?? null,
      milestoneId: msIdByRef.get(t.milestone) ?? null, position: i,
    });
    if (id) taskIdByRef.set(t.ref, id);
  }
  const relations = plan.tasks.flatMap((t) => {
    const id = taskIdByRef.get(t.ref);
    return id ? t.depends_on.map((r) => taskIdByRef.get(r)).filter((d): d is string => !!d)
      .map((d) => ({ issue_id: id, related_id: d, workspace_id: mission.workspace_id, relation_type: "blocked_by" })) : [];
  });
  if (relations.length) await admin.from("pj_issue_relations").insert(relations);

  await logMissionEvent(admin, missionId, {
    kind: "planned", agent_id: assistant.id,
    message: `Mission découpée en ${plan.milestones.length} jalon(s) et ${plan.tasks.length} tâche(s).`,
    payload: { rationale: plan.rationale },
  });
  return missionId;
}

/**
 * A mission the human will fill in themselves: title, objective, one default
 * milestone, no tasks. The board is then the authoring surface — add cards,
 * assign agents, hit "relancer". Deliberately NOT an LLM call: someone who
 * already knows the plan should not have to argue with a planner about it.
 */
export async function createEmptyMission(
  admin: Admin, room: RoomRef, assistant: RosterAgent | null,
  input: { title: string; objective: string }, createdBy: string | null,
): Promise<string | null> {
  const mission = await insertMission(admin, room, assistant?.id ?? null, {
    title: input.title, objective: input.objective,
    rationale: "Mission créée à la main — le plan est défini depuis le tableau.",
  }, createdBy);
  if (!mission) return null;
  const now = Date.now();
  await insertMilestone(admin, mission.id, mission.workspace_id, {
    title: "Exécution", position: 0, startsAt: now, endsAt: now + 3 * 24 * 3600 * 1000,
  });
  await logMissionEvent(admin, mission.id, {
    kind: "planned", message: "Mission créée manuellement — en attente de tâches.",
  });
  return mission.id;
}

export async function logMissionEvent(
  admin: Admin, missionId: string,
  e: { kind: string; message: string; task_id?: string | null; agent_id?: string | null; payload?: Record<string, unknown> },
) {
  await admin.from("pj_mission_events").insert({
    pj_project_id: missionId, pj_issue_id: e.task_id ?? null, agent_id: e.agent_id ?? null,
    kind: e.kind, message: e.message.slice(0, 1000), payload: e.payload ?? {},
  }).then(() => {}, () => {});
}

// ---------------------------------------------------------------------------
// Dispatch — one room turn, on the durable tick engine
// ---------------------------------------------------------------------------

export interface TaskRow {
  id: string; mission_id: string; milestone_id: string | null; agent_id: string | null;
  title: string; description: string | null; status: string; position: number;
  depends_on: string[]; run_id: string | null; result_summary: string | null;
}

/**
 * Confie une consigne à un agent, comme un tour de salle : le run, le message
 * « en réflexion » que montre le fil, puis le tour sur le harnais (runs.ts),
 * exactement comme un tour adressé par un humain. Une tâche de mission n'a pas
 * de chemin d'exécution à part.
 */
export async function dispatchRoomTurn(admin: Admin, opts: {
  room: RoomRef;
  agentId: string;
  /** The instruction handed to the agent. */
  brief: string;
  /** Extra grounding placed before the brief (upstream results, mission goal). */
  context?: string;
  missionId?: string | null;
  taskId?: string | null;
  /** Thread messages for continuity; omit for an isolated task brief. */
  thread?: ChatMessage[];
  dashboardName: string;
}): Promise<{ runId: string; messageId: string } | null> {
  const { data: agentRow } = await admin.from("internal_agents")
    .select("id, name, persona, instructions, soul, preferences, model, temperature, is_orchestrator, service_dashboard_id, created_by, swarm_enabled, swarm_max_concurrency")
    .eq("id", opts.agentId).maybeSingle();
  if (!agentRow) return null;
  const a = agentRow as RosterAgent;

  const { data: tr } = await admin.from("internal_agent_runs").insert({
    agent_id: a.id, workspace_id: opts.room.workspace_id, project_id: opts.room.project_id,
    run_kind: "primary", status: "running", started_at: new Date().toISOString(),
    triggered_by: a.created_by ?? null,
  }).select("id").single();
  const runId = (tr as { id: string } | null)?.id ?? null;
  if (!runId) return null;

  const { data: ph } = await admin.from("service_room_messages").insert({
    room_id: opts.room.id, workspace_id: opts.room.workspace_id, project_id: opts.room.project_id,
    author_kind: "agent", agent_id: a.id, content: "", status: "thinking",
    run_id: runId, mission_id: opts.missionId ?? null, task_id: opts.taskId ?? null,
  }).select("id").single();
  const messageId = (ph as { id: string } | null)?.id ?? null;
  if (!messageId) return null;

  const roomContext = buildRoomContext({
    agent: a, room: opts.room, dashboardName: opts.dashboardName,
    mission: opts.missionId ? { taskTitle: opts.brief.slice(0, 120) } : null,
  });
  // Le fil de la salle, pour la continuité, puis le contexte et la consigne.
  const thread = (opts.thread ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && String(m.content ?? "").trim())
    .map((m) => String(m.content).slice(0, 1500));
  const text = [
    thread.length ? `# Le fil de la salle (du plus ancien au plus récent)\n${thread.join("\n\n")}` : "",
    opts.context ? `# Contexte\n${opts.context}` : "",
    opts.brief,
  ].filter(Boolean).join("\n\n");

  // Une TÂCHE de mission a un contrat de succès ; un simple tour de salle non.
  // Sans lui, « j'ai produit le rapport » devenait une carte « done » sans rien
  // d'enregistré : le contrat vérifie en base que le livrable existe.
  const contract = opts.taskId
    ? await deriveContract({
        source: "mission",
        goal: opts.brief.slice(0, 800),
        doneWhen: opts.context?.slice(0, 400) ?? null,
        hasTodos: false,
      }).catch(() => null)
    : null;

  try {
    const { requireRuntime, startAgentRun } = await import("../../harness/runs.ts");
    await startAgentRun(await requireRuntime(), {
      agentId: a.id, kind: "room", runId, text, extraContext: roomContext,
      actingUserId: a.created_by ?? null, via: "room",
      meta: {
        room: { room_id: opts.room.id, placeholder_id: messageId },
        // La fin du run relit ceci et rend la main à l'orchestrateur avec le résultat.
        ...(opts.taskId ? { mission_task: { mission_id: opts.missionId, task_id: opts.taskId } } : {}),
        contract,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await admin.from("internal_agent_runs").update({ status: "failed", finished_at: new Date().toISOString(), error_message: msg.slice(0, 500) }).eq("id", runId);
    await admin.from("service_room_messages").update({ content: `⚠️ ${msg}`, status: "failed" }).eq("id", messageId);
    return null;
  }
  return { runId, messageId };
}

/** Tests seulement : la façon dont une tâche parvient à son agent (le harnais
 *  ne tourne pas dans les tests). */
let dispatchHook: typeof dispatchRoomTurn | null = null;
export function setRoomDispatchForTests(fn: typeof dispatchRoomTurn | null) { dispatchHook = fn; }
const dispatch: typeof dispatchRoomTurn = (admin, opts) => (dispatchHook ?? dispatchRoomTurn)(admin, opts);

/**
 * Ce qu'un tour de salle ajoute au contexte du run de l'agent : la salle, qui
 * parle, le rôle de chef d'orchestre s'il l'est, la tâche de mission. Son
 * identité, son entreprise, son âme, ses consignes et ses outils sont déjà dans
 * son prompt (harnais), comme dans son chat direct.
 */
export function buildRoomContext(opts: {
  agent: RosterAgent;
  room: RoomRef;
  dashboardName: string;
  mission?: { taskTitle: string } | null;
  extraContext?: string;
}): string {
  const parts: string[] = [
    `## La salle « ${opts.room.title} » (service « ${opts.dashboardName} »)`,
    "Des humains et d'autres agents y parlent ; chaque message commence par le nom de qui parle, entre [crochets]. Réponds EN TON NOM, directement et brièvement, sans reformuler la question ni te présenter. Ne réponds pas à la place des autres agents.",
    "- Pour des chiffres, tableaux ou graphiques, affiche de vrais blocs (outil interface, action render). Un RAPPORT ne s'écrit pas ici : fais l'analyse avec tes outils, puis confie la matière au rédacteur (outil report, action request), qui le publie en carte. Des données réelles seulement.",
    "- Ne pose une question de clarification que s'il est vraiment impossible d'avancer.",
  ];
  if (opts.agent.is_orchestrator) {
    parts.push(
      "",
      "## Tu es le chef d'orchestre de cette salle",
      "Tu es le nœud central du service : tu réponds, tu routes, tu organises, et tu peux construire l'espace de travail à la demande.",
      "- Crée un agent sur mesure (admin, target agents) dès qu'un besoin décrit n'est couvert par aucun agent existant : nom clair, rôle, consignes, et dans le même appel les connecteurs, skills et outils demandés. Il rejoint la salle tout de suite.",
      "- Planifie du récurrent ou du ponctuel avec l'outil mission (action create : planning, date, ou lancement immédiat sur l'agent le mieux placé).",
      "- Quand une mission de salle est en cours, tu en es responsable : tu suis l'avancement, tu synthétises les résultats des autres agents, et tu conclus.",
      "Confirme chaque action faite, en une phrase (« Agent X créé », « Brief quotidien planifié à 6 h »).",
    );
  }
  if (opts.mission) {
    parts.push(
      "",
      "## Tu exécutes UNE tâche d'une mission collective",
      `Tâche : ${opts.mission.taskTitle}`,
      "Traite EXACTEMENT cette tâche, ni plus (les autres tâches ont leurs agents), ni moins.",
      "Termine par un compte rendu court et factuel : ce que tu as produit, les chiffres et faits clés, ce qui bloque encore s'il y a lieu. Un autre agent va s'appuyer dessus : écris pour lui.",
    );
  }
  if (opts.extraContext) parts.push("", opts.extraContext);
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// The frontier — driving a mission
// ---------------------------------------------------------------------------

/** A task may start when every dependency is finished. `skipped` counts as
 *  finished (a dependency the orchestrator gave up on must not deadlock the
 *  rest); `failed` does NOT — the dependent work would be built on sand. */
/** A task claimed for this long with no run at all is a dispatch that never
 *  landed. Generous: a legitimate turn ticks for minutes. */
const ORPHAN_GRACE_MS = 20 * 60 * 1000;

/**
 * Close tasks whose run is already over.
 *
 * A task moves out of `in_progress` when its run's tick engine reports back.
 * Every terminal path in that engine does report — but a run can also die
 * OUTSIDE it: the edge worker is killed mid-turn and the SQL zombie reconciler
 * flips the run to `failed` from the database, where no TypeScript observes it.
 * The task then stays `in_progress` for ever, the frontier reads "something is
 * in flight", and the mission sits at "en cours" with nothing running — the
 * exact deadlock a human sees as "l'agent s'est arrêté".
 *
 * So the frontier verifies its own in-flight set on every pass: any task whose
 * run is terminal (or which never got a run) is closed here, with the room's
 * own reply as the result when there is one. Mutates `tasks` so the caller
 * continues on the healed shape.
 */
async function healOrphanedTasks(admin: Admin, missionId: string, tasks: TaskRow[]): Promise<boolean> {
  const inflight = tasks.filter((t) => ["in_progress", "waiting", "review"].includes(t.status));
  if (inflight.length === 0) return false;

  const runIds = inflight.map((t) => t.run_id).filter((id): id is string => !!id);
  const runById = new Map<string, { status: string; error_message: string | null }>();
  if (runIds.length > 0) {
    const { data } = await admin.from("internal_agent_runs")
      .select("id, status, error_message").in("id", runIds);
    for (const r of (data ?? []) as Array<{ id: string; status: string; error_message: string | null }>) {
      runById.set(r.id, { status: r.status, error_message: r.error_message });
    }
  }

  let healed = false;
  for (const t of inflight) {
    const run = t.run_id ? runById.get(t.run_id) : undefined;
    const missingRun = !t.run_id || (t.run_id && !run);
    const terminal = run && ["succeeded", "failed", "cancelled"].includes(run.status);
    if (!terminal && !missingRun) continue;
    // A task with no run row yet may simply have been claimed a second ago.
    if (missingRun) {
      const { data: fresh } = await admin.from("pj_issues")
        .select("run_started_at").eq("id", t.id).maybeSingle();
      const startedAt = (fresh as { run_started_at?: string | null } | null)?.run_started_at;
      if (!startedAt || Date.now() - +new Date(startedAt) < ORPHAN_GRACE_MS) continue;
    }

    // The agent may have answered in the room before its run was cut down; that
    // reply is the task's real result and must not be thrown away.
    const { data: msg } = await admin.from("service_room_messages")
      .select("content, status").eq("task_id", t.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const reply = ((msg as { content?: string } | null)?.content ?? "").trim();
    const replyFailed = (msg as { status?: string } | null)?.status === "failed";
    const ok = run?.status === "succeeded" && !replyFailed && reply.length > 0;

    const summary = ok
      ? condense(reply)
      : condense(reply || run?.error_message || "Le run de cette tâche s'est arrêté sans rendre de résultat (worker interrompu).");

    await patchTask(admin, t.id, { status: ok ? "done" : "failed", result_summary: summary, finished_at: new Date().toISOString() });
    t.status = ok ? "done" : "failed";
    t.result_summary = summary;
    healed = true;

    await logMissionEvent(admin, missionId, {
      kind: ok ? "completed" : "failed", task_id: t.id, agent_id: t.agent_id,
      message: ok
        ? `« ${t.title} » récupérée : le run s'était terminé sans notifier la mission.`
        : `« ${t.title} » abandonnée : son run s'est arrêté (${run?.status ?? "run introuvable"}) sans rendre de résultat.`,
    });
  }
  return healed;
}

function isReady(t: TaskRow, byId: Map<string, TaskRow>): boolean {
  if (t.status !== "todo") return false;
  if (!t.agent_id) return false;
  return t.depends_on.every((d) => {
    const dep = byId.get(d);
    return !dep || dep.status === "done" || dep.status === "skipped";
  });
}

/**
 * Push the mission one step forward.
 *
 * Called when a mission is created and again every time one of its tasks
 * finishes. Idempotent by construction: it only ever dispatches tasks still in
 * `todo`, and flips them to `in_progress` as it goes, so a double delivery
 * cannot double-dispatch.
 */
export async function advanceRoomMission(admin: Admin, missionId: string): Promise<void> {
  const mission = await loadMission(admin, missionId);
  if (!mission) return;
  // Only a HUMAN stop halts the frontier here. 'done'/'failed' must fall
  // through: the rollup trigger flips the mission the instant its last task
  // closes, so bailing on those statuses would swallow the closing report.
  // finishMission is idempotent, which is what makes that safe.
  if (["cancelled", "paused"].includes(mission.status)) return;

  const { data: roomRow } = await admin.from("service_rooms")
    .select("id, dashboard_id, workspace_id, project_id, title").eq("id", mission.room_id).maybeSingle();
  if (!roomRow) return;
  const room = roomRow as RoomRef;
  const { data: dash } = await admin.from("service_dashboards").select("name").eq("id", room.dashboard_id).maybeSingle();
  const dashboardName = (dash as { name?: string } | null)?.name ?? "workspace";

  const tasks = await loadTasks(admin, missionId);
  if (tasks.length === 0) return;

  // Verify the in-flight set before trusting it — see healOrphanedTasks. Without
  // this, one killed worker freezes the mission permanently: the branch below
  // would report "en attente de 1 tâche en cours" on every pass, for ever.
  await healOrphanedTasks(admin, missionId, tasks);
  const byId = new Map(tasks.map((t) => [t.id, t]));

  // ── Finished? Close it with the orchestrator's report ──────────────────────
  const open = tasks.filter((t) => !["done", "skipped", "failed"].includes(t.status));
  if (open.length === 0) {
    await finishMission(admin, room, mission, tasks, dashboardName);
    return;
  }

  // ── Dispatch the ready frontier ───────────────────────────────────────────
  const ready = tasks.filter((t) => isReady(t, byId));
  if (ready.length === 0) {
    const running = tasks.filter((t) => ["in_progress", "waiting", "review"].includes(t.status));
    if (running.length > 0) {
      // Normal pause: something is in flight and the rest depends on it.
      await logMissionEvent(admin, missionId, {
        kind: "waiting",
        message: `En attente de ${running.length} tâche(s) en cours avant de poursuivre : ${running.map((t) => t.title).join(", ")}.`,
      });
      return;
    }
    // Nothing running, nothing ready: everything left sits behind a FAILED
    // dependency, or a task has no assignee. A human orchestrator would not
    // give up here — it would look at what broke and route around it. So
    // before declaring the mission dead, REPLAN once.
    const replanned = await replanMission(admin, room, mission, tasks, dashboardName);
    if (replanned) {
      // The plan changed (a task was retried, reassigned or skipped) — re-enter
      // the frontier on the new shape.
      await advanceRoomMission(admin, missionId);
      return;
    }

    const stuck = tasks.filter((t) => t.status === "todo");
    for (const t of stuck) await patchTask(admin, t.id, { status: "blocked" });
    await setMissionState(admin, missionId, { status: "blocked" });
    await logMissionEvent(admin, missionId, {
      kind: "failed",
      message: stuck.some((t) => !t.agent_id)
        ? "Mission bloquée : une tâche n'a pas d'agent assigné."
        : "Mission bloquée : les tâches restantes dépendent d'une tâche en échec, et la replanification n'a rien trouvé.",
    });
    await postSystemMessage(admin, room, missionId,
      "⛔ Mission bloquée — les tâches restantes attendent un résultat qui n'arrivera pas, et je n'ai pas trouvé de contournement. Ouvrez la mission pour réassigner ou relancer.");
    return;
  }

  for (const t of ready) {
    // Claim it first: an update that changes 0 rows means another delivery got
    // there first, and we must not dispatch twice.
    const claimed = await patchTask(admin, t.id, { status: "in_progress", started_at: new Date().toISOString() }, "todo");
    if (!claimed) continue;

    const upstream = t.depends_on
      .map((d) => byId.get(d))
      .filter((d): d is TaskRow => Boolean(d?.result_summary))
      .map((d) => `### ${d.title} (par un autre agent)\n${d.result_summary}`)
      .join("\n\n");
    const context = [
      `Mission : ${mission.title}`,
      mission.objective ? `Objectif global : ${mission.objective}` : "",
      upstream ? `\nRésultats des tâches dont dépend la tienne — appuie-toi dessus, ne les refais pas :\n${upstream}` : "",
    ].filter(Boolean).join("\n");

    const sent = await dispatch(admin, {
      room, agentId: t.agent_id!, brief: t.description || t.title,
      context, missionId, taskId: t.id, dashboardName,
    });
    if (!sent) {
      await patchTask(admin, t.id, { status: "failed" });
      await logMissionEvent(admin, missionId, { kind: "failed", task_id: t.id, message: `Impossible de lancer « ${t.title} ».` });
      continue;
    }
    await patchTask(admin, t.id, { run_id: sent.runId, message_id: sent.messageId });
    await logMissionEvent(admin, missionId, {
      kind: "dispatched", task_id: t.id, agent_id: t.agent_id,
      message: `« ${t.title} » lancée.`, payload: { run_id: sent.runId },
    });
  }
  await setMissionState(admin, missionId, { status: "running" });
}

// ---------------------------------------------------------------------------
// Replanning — routing around a failure instead of dying on it
// ---------------------------------------------------------------------------

/** How many times one mission may be replanned. Two is enough to route around
 *  a bad task or a wrong assignee; past that the failure is structural and a
 *  human needs to look at it, not another LLM round. */
const MAX_REPLANS = 2;

interface ReplanAction {
  task_id: string;
  action: "retry" | "reassign" | "skip";
  /** For reassign: the NAME of the agent to hand it to. */
  agent?: string;
  /** For retry/reassign: a corrected brief that accounts for what went wrong. */
  brief?: string;
  reason?: string;
}

/**
 * The frontier stalled with work still open. Ask the orchestrator what to do
 * about the tasks that failed — the same decision a human lead makes when a
 * teammate comes back empty:
 *
 *   retry    — the brief was the problem; run it again with a better one.
 *   reassign — the agent was the problem; give it to someone else.
 *   skip     — it is not worth it; unblock whatever depended on it.
 *
 * Returns true when it actually changed something (the caller then re-enters
 * the frontier), false when the mission really is stuck.
 */
async function replanMission(
  admin: Admin, room: RoomRef,
  mission: { id: string; title: string; objective: string | null; orchestrator_agent_id: string | null },
  tasks: TaskRow[], dashboardName: string,
): Promise<boolean> {
  const { count } = await admin.from("pj_mission_events")
    .select("id", { count: "exact", head: true })
    .eq("pj_project_id", mission.id).eq("kind", "replanned");
  if ((count ?? 0) >= MAX_REPLANS) return false;

  const failed = tasks.filter((t) => t.status === "failed");
  const blocked = tasks.filter((t) => t.status === "todo");
  // Nothing to route around, or nothing left that would benefit — a task with
  // no assignee is a planning bug the LLM can fix, so that counts too.
  if (failed.length === 0 && !blocked.some((t) => !t.agent_id)) return false;

  const { data: roster } = await admin.from("internal_agents")
    .select("id, name, role, persona, is_orchestrator")
    .eq("service_dashboard_id", room.dashboard_id).eq("is_archived", false);
  const team = ((roster ?? []) as RosterAgent[]).filter((a) => !a.is_orchestrator);
  const byName = new Map(team.map((a) => [a.name.toLowerCase(), a.id]));

  const system = [
    `Tu es l'assistant-chef d'orchestre du service « ${dashboardName} ». Une mission que tu as planifiée est bloquée.`,
    `Des tâches ont ÉCHOUÉ, et tout ce qui en dépendait attend un résultat qui n'arrivera pas.`,
    ``,
    `Pour CHAQUE tâche en échec, choisis UNE action :`,
    `- "retry" : le problème venait du BRIEF (trop vague, mauvaise cible, information manquante). Réécris-le dans "brief" en corrigeant précisément ce qui a manqué.`,
    `- "reassign" : le problème venait de l'EXÉCUTANT (pas les bonnes compétences/outils). Donne le NOM EXACT d'un autre agent dans "agent", et un brief adapté à lui.`,
    `- "skip" : cette tâche n'est pas indispensable au résultat. Ce qui en dépendait pourra continuer sans elle.`,
    ``,
    `AGENTS DISPONIBLES :`,
    team.length ? team.map(rosterCard).join("\n") : "(aucun autre agent)",
    ``,
    `Sois honnête : si relancer à l'identique ne changerait rien, choisis "skip" ou "reassign". Ne relance pas deux fois la même chose en espérant un autre résultat.`,
    ``,
    `JSON STRICT, sans prose ni fence : {"actions":[{"task_id":"","action":"retry|reassign|skip","agent":"","brief":"","reason":"une phrase"}]}`,
  ].join("\n");

  const digest = tasks.map((t) =>
    `- [${t.status}] id=${t.id} « ${t.title} »${t.agent_id ? "" : " (AUCUN AGENT ASSIGNÉ)"}` +
    `${t.description ? `\n  brief: ${t.description.slice(0, 300)}` : ""}` +
    `${t.result_summary ? `\n  résultat/erreur: ${t.result_summary.slice(0, 400)}` : ""}`,
  ).join("\n");

  let actions: ReplanAction[] = [];
  try {
    const res = await callAi({
      task: "classification", provider: cheapProvider(), jsonMode: true,
      maxTokens: 1400, temperature: 0.2, systemPrompt: system,
      userPrompt: `# Mission\n${mission.title}${mission.objective ? `\n${mission.objective}` : ""}\n\n# État des tâches\n${digest}`,
    });
    actions = safeParseJson<{ actions?: ReplanAction[] }>(res.content)?.actions ?? [];
  } catch {
    return false;
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  let changed = 0;
  for (const a of actions.slice(0, 8)) {
    const task = byId.get(str(a?.task_id));
    // Only tasks that are actually stuck may be rewritten — a replan must never
    // reopen work that succeeded.
    if (!task || !["failed", "todo"].includes(task.status)) continue;
    const action = str(a?.action);
    const brief = str(a?.brief).trim().slice(0, 4000);

    if (action === "skip") {
      await patchTask(admin, task.id, { status: "skipped", result_summary: `Abandonnée à la replanification : ${str(a?.reason) || "non indispensable"}.` });
      changed++;
      continue;
    }
    if (action === "reassign") {
      const wanted = str(a?.agent).trim().toLowerCase();
      const newId = byName.get(wanted) ?? [...byName.entries()].find(([n]) => wanted && n.includes(wanted))?.[1];
      // An unknown name would silently produce an unassignable task — treat it
      // as a plain retry on the current assignee instead.
      if (newId && newId !== task.agent_id) {
        await patchTask(admin, task.id, {
          agent_id: newId, status: "todo", run_id: null, message_id: null, description: brief || task.description,
        });
        changed++;
        continue;
      }
    }
    // retry (and reassign fallbacks): back to todo with the corrected brief. A
    // retry with an IDENTICAL brief is refused — that is the loop we are here
    // to avoid.
    if (!brief || brief === (task.description ?? "")) continue;
    await patchTask(admin, task.id, { status: "todo", run_id: null, message_id: null, description: brief });
    changed++;
  }

  if (changed === 0) return false;

  const summary = actions.slice(0, 8)
    .map((a) => `${str(a?.action)} « ${byId.get(str(a?.task_id))?.title ?? "?"} »${a?.reason ? ` — ${str(a.reason)}` : ""}`)
    .join(" · ");
  await logMissionEvent(admin, mission.id, {
    kind: "replanned",
    message: `Replanification après échec : ${changed} tâche(s) ajustée(s). ${summary}`.slice(0, 900),
    payload: { actions },
  });
  await setMissionState(admin, mission.id, { status: "running" });
  await postSystemMessage(admin, room, mission.id,
    `🔄 Une étape a échoué — j'ai réorganisé la suite plutôt que d'arrêter la mission : ${summary}`.slice(0, 900));
  return true;
}

/**
 * A mission task's run just finished. Record the result, write it to the shared
 * team memory so the knowledge outlives the mission, then re-enter the frontier
 * — which is what makes the next agent start.
 */
export async function completeMissionTask(admin: Admin, opts: {
  missionId: string;
  taskId: string;
  ok: boolean;
  output: string;
}): Promise<void> {
  const task = await loadTask(admin, opts.taskId);
  if (!task) return;
  if (["done", "failed", "skipped"].includes(task.status)) return; // already reconciled

  // Stamp the summary with what the run actually persisted. The summary is the
  // agent's own prose — "j'ai produit le rapport" costs it nothing to write —
  // and it is what every downstream task and the closing report read. Recording
  // the real inventory next to it is what keeps the claim checkable.
  const { data: produced } = task.run_id
    ? await admin.from("internal_agent_deliverables").select("name, kind").eq("run_id", task.run_id)
    : { data: [] as Array<{ name: string; kind: string }> };
  const madeList = (produced ?? []) as Array<{ name: string; kind: string }>;
  const inventory = madeList.length
    ? `\n\n[Livrables enregistrés : ${madeList.map((d) => `« ${d.name} » (${d.kind})`).join(", ")}]`
    : "\n\n[Aucun livrable enregistré par cette tâche.]";
  const summary = condense(opts.output) + inventory;
  await patchTask(admin, opts.taskId, { status: opts.ok ? "done" : "failed", result_summary: summary, finished_at: new Date().toISOString() });

  await logMissionEvent(admin, opts.missionId, {
    kind: opts.ok ? "completed" : "failed", task_id: opts.taskId, agent_id: task.agent_id,
    message: opts.ok ? `« ${task.title} » terminée.` : `« ${task.title} » a échoué.`,
  });

  // The result becomes shared knowledge, not just a transcript line: the next
  // agents read the team memory, and the mission's findings should survive it.
  if (opts.ok && summary.length > 40) {
    const m = await loadMission(admin, opts.missionId);
    if (m) {
      await admin.from("internal_agent_team_memories").insert({
        workspace_id: m.workspace_id, project_id: m.project_id,
        author_agent: task.agent_id, source: "agent",
        // 'context' is the closest allowed kind: this is what the NEXT agents
        // need to know, not a durable fact about the world.
        kind: "context", importance: 3,
        content: `[Mission « ${m.title} » / ${task.title}] ${summary.slice(0, 900)}`,
      }).then(() => {}, () => {});
      await logMissionEvent(admin, opts.missionId, {
        kind: "memorised", task_id: opts.taskId,
        message: `Résultat de « ${task.title} » enregistré dans la mémoire d'équipe.`,
      });
    }
  }

  await advanceRoomMission(admin, opts.missionId);
}

/** Keep the head and the tail: an agent's report states its subject first and
 *  its conclusions last, so a head-only cut loses the answer. */
function condense(text: string): string {
  const clean = (text ?? "").replace(/\[\[ui:\d+\]\]/g, "").trim();
  if (clean.length <= 1400) return clean;
  return `${clean.slice(0, 900)}\n…\n${clean.slice(-400)}`;
}

async function finishMission(
  admin: Admin, room: RoomRef,
  mission: { id: string; title: string; objective: string | null; orchestrator_agent_id: string | null },
  tasks: TaskRow[], dashboardName: string,
): Promise<void> {
  // Idempotence: several tasks can finish within the same second, each
  // re-entering the frontier. The 'finished' event is the claim — without it
  // the room would get one closing report per straggler.
  const { data: already } = await admin.from("pj_mission_events")
    .select("id").eq("pj_project_id", mission.id).eq("kind", "finished").limit(1);
  if (already && already.length > 0) return;

  const done = tasks.filter((t) => t.status === "done");
  const failed = tasks.filter((t) => t.status === "failed");
  await setMissionState(admin, mission.id, {
    status: failed.length && !done.length ? "failed" : "done", completed_at: new Date().toISOString(),
  });
  await logMissionEvent(admin, mission.id, {
    kind: "finished", message: `Mission terminée : ${done.length} tâche(s) réussie(s), ${failed.length} en échec.`,
  });

  // The orchestrator writes the closing report itself, from the task results —
  // it is the only participant that saw the whole mission.
  if (!mission.orchestrator_agent_id) return;
  const digest = tasks.map((t) =>
    `- [${t.status}] ${t.title}${t.result_summary ? `\n  ${t.result_summary.replace(/\n/g, "\n  ").slice(0, 900)}` : ""}`,
  ).join("\n");

  // Ground the report in what was ACTUALLY persisted. A task summary is the
  // agent's own prose, and an agent that says "j'ai produit le rapport" without
  // having called create_deliverable would otherwise see that claim copied
  // verbatim into the closing report — the human then looks for a file that
  // does not exist. The list below is the record, not a claim.
  const runIds = tasks.map((t) => t.run_id).filter((id): id is string => !!id);
  const { data: delivRows } = runIds.length
    ? await admin.from("internal_agent_deliverables")
        .select("name, kind, created_at").in("run_id", runIds).order("created_at", { ascending: true })
    : { data: [] as Array<{ name: string; kind: string }> };
  const delivs = (delivRows ?? []) as Array<{ name: string; kind: string }>;
  const inventory = delivs.length
    ? delivs.map((d) => `- « ${d.name} » (${d.kind})`).join("\n")
    : "(aucun)";

  await dispatch(admin, {
    room, agentId: mission.orchestrator_agent_id, missionId: mission.id, dashboardName,
    brief: [
      `La mission « ${mission.title} » est terminée. Rédige le compte rendu final pour la discussion.`,
      `Structure : ce qui a été accompli, les résultats clés (chiffres/faits concrets tirés des tâches), ce qui reste ouvert ou a échoué, et la prochaine action recommandée.`,
      `Sois factuel : n'invente rien qui ne soit pas dans les résultats ci-dessus.`,
      `RÈGLE STRICTE sur les livrables : la seule liste qui fait foi est « Livrables réellement enregistrés » ci-dessous.`,
      delivs.length
        ? `Ne cite QUE ces livrables. Si un résumé de tâche en annonce un autre, écris explicitement qu'il n'a pas été enregistré.`
        : `Aucun livrable n'existe : ne dis PAS qu'un rapport a été produit. Si la matière est là, confie-la maintenant au Rédacteur avec request_report ; sinon dis clairement qu'il manque.`,
    ].join("\n"),
    context: [
      mission.objective ? `Objectif : ${mission.objective}` : "",
      `\nRésultats des tâches :\n${digest}`,
      `\nLivrables réellement enregistrés :\n${inventory}`,
    ].filter(Boolean).join("\n"),
  });
}

export async function postSystemMessage(
  admin: Admin, room: RoomRef, missionId: string | null, content: string,
): Promise<void> {
  await admin.from("service_room_messages").insert({
    room_id: room.id, workspace_id: room.workspace_id, project_id: room.project_id,
    author_kind: "system", content, status: "done", mission_id: missionId,
  }).then(() => {}, () => {});
  await admin.from("service_rooms").update({ updated_at: new Date().toISOString() }).eq("id", room.id);
}
