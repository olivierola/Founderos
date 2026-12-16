// Les vues de synthèse : le travail de chaque agent de l'équipe, le fil
// d'activité d'une application, et ce qui attend une décision humaine dans
// tout l'espace de travail (tâches à valider, déploiements à approuver).

import { runningTaskIds } from "./agents.ts";
import { admin } from "./store.ts";

export async function teamStats(appId: string) {
  const [{ data: team }, { data: tasks }] = await Promise.all([
    admin().from("cl_app_agents").select("agent_id, role, agent:internal_agents(id, name, avatar_emoji, avatar_url, accent_color, description)").eq("app_id", appId),
    admin().from("cl_tasks").select("id, title, agent_id, status, cost_usd, attempts, ai_review, started_at, finished_at").eq("app_id", appId).order("created_at", { ascending: false }).limit(1000),
  ]);
  const rows = (tasks ?? []) as Array<{ id: string; title: string; agent_id: string | null; status: string; cost_usd: number; attempts: number; ai_review: { verdict?: string } | null; started_at: string | null; finished_at: string | null }>;
  const live = new Set(runningTaskIds());
  return ((team ?? []) as unknown as Array<{ agent_id: string; role: string; agent: Record<string, unknown> | null }>).map((m) => {
    const mine = rows.filter((t) => t.agent_id === m.agent_id);
    const done = mine.filter((t) => ["merged", "rejected"].includes(t.status));
    const merged = mine.filter((t) => t.status === "merged");
    const reviewed = mine.filter((t) => t.ai_review?.verdict);
    const durations = mine.filter((t) => t.started_at && t.finished_at).map((t) => new Date(t.finished_at!).getTime() - new Date(t.started_at!).getTime());
    const current = mine.find((t) => live.has(t.id) || ["running", "checking"].includes(t.status));
    return {
      agent_id: m.agent_id, role: m.role, agent: m.agent,
      tasks: mine.length, merged: merged.length, failed: mine.filter((t) => t.status === "failed").length,
      merge_rate: done.length ? Math.round((merged.length / done.length) * 100) : null,
      first_pass: reviewed.length ? Math.round((reviewed.filter((t) => t.ai_review?.verdict === "approve" && !t.attempts).length / reviewed.length) * 100) : null,
      cost_usd: Number(mine.reduce((a, t) => a + Number(t.cost_usd || 0), 0).toFixed(4)),
      median_minutes: durations.length ? Math.round(durations.sort((a, b) => a - b)[Math.floor(durations.length / 2)]! / 60_000) : null,
      current: current ? { id: current.id, title: current.title, status: current.status } : null,
    };
  });
}

export interface ActivityItem { at: string; kind: "task" | "ci" | "deploy" | "release" | "scan"; title: string; status: string; ref_id: string; detail?: string }

export async function activity(appId: string, limit = 40): Promise<ActivityItem[]> {
  const { data: taskRows } = await admin().from("cl_tasks").select("id, title, status").eq("app_id", appId).order("updated_at", { ascending: false }).limit(200);
  const taskById = new Map(((taskRows ?? []) as Array<{ id: string; title: string; status: string }>).map((t) => [t.id, t]));
  const [events, runs, deps, rels, scans] = await Promise.all([
    taskById.size
      ? admin().from("cl_task_events").select("at, kind, text, task_id").in("task_id", [...taskById.keys()]).in("kind", ["status", "review", "error"]).order("id", { ascending: false }).limit(limit)
      : Promise.resolve({ data: [] }),
    admin().from("cl_ci_runs").select("id, ref, status, trigger, created_at, finished_at").eq("app_id", appId).order("created_at", { ascending: false }).limit(15),
    admin().from("cl_deployments").select("id, environment_id, status, sha, created_at, finished_at, env:cl_environments(name)").eq("app_id", appId).order("created_at", { ascending: false }).limit(15),
    admin().from("cl_releases").select("id, version, created_at").eq("app_id", appId).order("created_at", { ascending: false }).limit(10),
    admin().from("cl_scans").select("id, status, summary, created_at").eq("app_id", appId).order("created_at", { ascending: false }).limit(5),
  ]);
  const out: ActivityItem[] = [];
  for (const raw of (events.data ?? []) as Array<{ at: string; kind: string; text: string; task_id: string }>) {
    const e = { ...raw, task: taskById.get(raw.task_id) ?? null };
    out.push({ at: e.at, kind: "task", title: e.task?.title ?? "Tâche", status: e.kind === "error" ? "failed" : e.kind === "review" ? "review" : e.task?.status ?? "", ref_id: e.task_id, detail: e.text.slice(0, 240) });
  }
  for (const r of (runs.data ?? []) as Array<{ id: string; ref: string; status: string; trigger: string; created_at: string; finished_at: string | null }>) {
    out.push({ at: r.finished_at ?? r.created_at, kind: "ci", title: `CI ${r.ref}`, status: r.status, ref_id: r.id, detail: r.trigger === "push" ? "après fusion" : r.trigger === "task" ? "branche d'agent" : "manuelle" });
  }
  for (const d of (deps.data ?? []) as unknown as Array<{ id: string; status: string; sha: string | null; created_at: string; finished_at: string | null; env: { name: string } | null }>) {
    out.push({ at: d.finished_at ?? d.created_at, kind: "deploy", title: `Déploiement ${d.env?.name ?? ""}`.trim(), status: d.status, ref_id: d.id, detail: d.sha?.slice(0, 7) });
  }
  for (const r of (rels.data ?? []) as Array<{ id: string; version: string; created_at: string }>) out.push({ at: r.created_at, kind: "release", title: `Release ${r.version}`, status: "live", ref_id: r.id });
  for (const s of (scans.data ?? []) as Array<{ id: string; status: string; created_at: string }>) out.push({ at: s.created_at, kind: "scan", title: "Analyse de sécurité", status: s.status, ref_id: s.id });
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/** Ce qui attend une personne, dans toutes les applications de l'espace de travail. */
export async function inbox(workspaceId: string) {
  const { data: apps } = await admin().from("cl_apps").select("id, name").eq("workspace_id", workspaceId).neq("status", "archived");
  const list = (apps ?? []) as Array<{ id: string; name: string }>;
  if (!list.length) return { tasks: [], deployments: [], specs: [] };
  const ids = list.map((a) => a.id);
  const name = new Map(list.map((a) => [a.id, a.name]));
  const [tasks, deps, specs] = await Promise.all([
    admin().from("cl_tasks").select("id, app_id, title, role, insertions, deletions, ai_review, locked_violations, destructive_migrations, finished_at").in("app_id", ids).eq("status", "review").order("finished_at", { ascending: false }).limit(50),
    admin().from("cl_deployments").select("id, app_id, sha, destructive, created_at, env:cl_environments(name)").in("app_id", ids).eq("status", "awaiting_approval").order("created_at", { ascending: false }).limit(50),
    admin().from("cl_specs").select("id, app_id, brief, created_at").in("app_id", ids).eq("status", "ready").order("created_at", { ascending: false }).limit(20),
  ]);
  return {
    tasks: ((tasks.data ?? []) as Array<Record<string, unknown> & { app_id: string }>).map((t) => ({ ...t, app_name: name.get(t.app_id) })),
    deployments: ((deps.data ?? []) as Array<Record<string, unknown> & { app_id: string }>).map((d) => ({ ...d, app_name: name.get(d.app_id) })),
    specs: ((specs.data ?? []) as Array<Record<string, unknown> & { app_id: string }>).map((s) => ({ ...s, app_name: name.get(s.app_id) })),
  };
}
