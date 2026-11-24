// Les suites à donner qu'un agent note pendant une conversation (outil
// create_task), rangées dans le suivi : un item de la mission « Suites à
// donner » de son espace, créée au premier besoin.
//
// Avant, elles allaient dans agent_tasks, qu'aucun écran ne lisait : l'agent
// annonçait « tâche créée », personne ne la voyait, et il la recréait (la même
// suite notée quatre fois en septembre 2026). Une suite déjà notée et encore
// ouverte n'est pas recréée.

import type { SupabaseClient } from "@supabase/supabase-js";

export const TODO_PROJECT_NAME = "Suites à donner";
const TODO_IDENTIFIER = "SUIVI";

export interface TodoAt {
  workspaceId: string;
  projectId: string;
  dashboardId: string | null;
  agentId: string | null;
  userId: string | null;
}

export interface TodoInput {
  title: string;
  detail?: string | null;
  priority?: string | null;
  dueAt?: string | null;
  assignee?: string | null;
}

/** Les mots qui portent le sens d'un titre (4 lettres et plus, sans accents). */
export function titleWords(title: string): Set<string> {
  return new Set(
    title.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
      .split(/[^a-z0-9_]+/).filter((w) => w.length >= 4),
  );
}

/** Deux titres disent la même chose : 60 % de mots en commun (Jaccard). */
export function sameTodo(a: string, b: string): boolean {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let common = 0;
  for (const w of x) if (y.has(w)) common++;
  return common / (x.size + y.size - common) >= 0.6;
}

const PRIORITIES = new Set(["low", "medium", "high", "urgent"]);

function isoDay(raw: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw ?? "").trim());
  return m ? m[1] : null;
}

/** La mission « Suites à donner » de l'espace (ou du projet), créée au besoin. */
async function todoProject(admin: SupabaseClient, at: TodoAt): Promise<{ id: string; identifier: string } | string> {
  let q = admin.from("pj_projects").select("id, identifier")
    .eq("project_id", at.projectId).eq("name", TODO_PROJECT_NAME).is("archived_at", null);
  q = at.dashboardId ? q.eq("dashboard_id", at.dashboardId) : q.is("dashboard_id", null);
  const { data: found } = await q.order("created_at", { ascending: true }).limit(1).maybeSingle();
  if (found) return found as { id: string; identifier: string };

  // L'identifiant est unique dans le projet : SUIVI, puis SUIVI2, SUIVI3…
  for (let n = 1; n <= 9; n++) {
    const identifier = n === 1 ? TODO_IDENTIFIER : `${TODO_IDENTIFIER}${n}`;
    const { data, error } = await admin.from("pj_projects").insert({
      workspace_id: at.workspaceId, project_id: at.projectId, dashboard_id: at.dashboardId,
      name: TODO_PROJECT_NAME, identifier,
      description: "Ce que les agents ont noté pendant les conversations : des suites à donner, souvent pour une personne.",
      created_by: at.userId,
    }).select("id, identifier").single();
    if (data) return data as { id: string; identifier: string };
    if (!/duplicate|unique/i.test(error?.message ?? "")) return `ERROR: suivi indisponible (${error?.message ?? "création impossible"}).`;
  }
  return "ERROR: suivi indisponible (identifiants SUIVI pris).";
}

/** Quelqu'un de l'organisation, par son nom ou son e-mail. */
async function findMember(admin: SupabaseClient, workspaceId: string, ref: string): Promise<string | null> {
  const r = ref.trim().toLowerCase();
  if (!r) return null;
  const { data } = await admin.from("workspace_members").select("user_id").eq("workspace_id", workspaceId).limit(80);
  const ids = ((data ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
  if (!ids.length) return null;
  const { data: profs } = await admin.from("profiles").select("id, full_name").in("id", ids);
  const people = ((profs ?? []) as Array<{ id: string; full_name: string | null }>);
  const byName = people.find((p) => (p.full_name ?? "").toLowerCase() === r)
    ?? people.find((p) => r.length >= 3 && (p.full_name ?? "").toLowerCase().includes(r));
  if (byName) return byName.id;
  if (!r.includes("@")) return null;
  for (const id of ids.slice(0, 40)) {
    try {
      const { data: u } = await admin.auth.admin.getUserById(id);
      if ((u?.user?.email ?? "").toLowerCase() === r) return id;
    } catch { /* un compte illisible n'empêche pas de noter la suite */ }
  }
  return null;
}

/** Note une suite à donner dans le suivi. Rend la phrase destinée à l'agent. */
export async function fileTodo(admin: SupabaseClient, at: TodoAt, input: TodoInput): Promise<string> {
  const title = input.title.trim().slice(0, 200);
  if (!title) return "ERROR: title is required.";
  const project = await todoProject(admin, at);
  if (typeof project === "string") return project;

  const { data: open } = await admin.from("pj_issues").select("id, name, sequence_id")
    .eq("pj_project_id", project.id).is("completed_at", null).is("archived_at", null)
    .order("created_at", { ascending: false }).limit(100);
  const twin = ((open ?? []) as Array<{ id: string; name: string; sequence_id: number }>).find((i) => sameTodo(i.name, title));
  if (twin) {
    return `Déjà noté et encore ouvert : ${project.identifier}-${twin.sequence_id} « ${twin.name} » (issue_id: ${twin.id}). `
      + "Rien de recréé ; pour compléter, commente cet item.";
  }

  const assigneeRef = String(input.assignee ?? "").trim();
  const assignee = assigneeRef ? await findMember(admin, at.workspaceId, assigneeRef) : null;
  const detail = [
    String(input.detail ?? "").trim(),
    assigneeRef && !assignee ? `Pour : ${assigneeRef}` : "",
  ].filter(Boolean).join("\n\n");

  const { data: state } = await admin.from("pj_states").select("id")
    .eq("pj_project_id", project.id).eq("is_default", true).maybeSingle();
  const { data: row, error } = await admin.from("pj_issues").insert({
    pj_project_id: project.id, workspace_id: at.workspaceId,
    name: title, description_text: detail, description_html: detail,
    priority: PRIORITIES.has(String(input.priority ?? "")) ? String(input.priority) : "medium",
    state_id: (state as { id: string } | null)?.id ?? null,
    target_date: isoDay(input.dueAt),
    planned_by_agent: at.agentId,
    created_by: at.userId,
  }).select("id, sequence_id").single();
  if (error || !row) return `ERROR creating task: ${error?.message ?? "not created"}`;
  const created = row as { id: string; sequence_id: number };

  let assigned = "";
  if (assignee) {
    const { error: aErr } = await admin.from("pj_issue_assignees").insert({
      issue_id: created.id, user_id: assignee, pj_project_id: project.id, workspace_id: at.workspaceId,
    });
    assigned = aErr ? ` (assignation à ${assigneeRef} impossible : ${aErr.message})` : `, assigné à ${assigneeRef}`;
  }
  return `Noté dans le suivi : ${project.identifier}-${created.sequence_id} « ${title} » (issue_id: ${created.id}), `
    + `dans la mission « ${TODO_PROJECT_NAME} »${assigned}.`;
}
