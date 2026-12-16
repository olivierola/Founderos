// Les tables cl_* (migration 0332), lues et écrites avec la clé de service.
// Les routes vérifient les droits avant d'appeler ces fonctions.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "../shared/supabase.ts";

export const admin = (): SupabaseClient => createServiceClient();

export interface AppRow {
  id: string; workspace_id: string; project_id: string | null; name: string; slug: string; description: string | null;
  template: string; template_version: string; status: "creating" | "ready" | "error" | "archived"; status_detail: string | null;
  default_branch: string; git_provider: "local" | "gitea"; git_remote: string | null; git_web_url: string | null;
  formula: "cloud" | "self_hosted"; target_id: string | null; settings: Record<string, unknown>; created_by: string | null; created_at: string;
}

export type TaskStatus = "draft" | "queued" | "running" | "checking" | "review" | "merged" | "failed" | "rejected" | "cancelled";

export interface TaskRow {
  id: string; app_id: string; spec_id: string | null; title: string; prompt: string; role: string; agent_id: string | null;
  status: TaskStatus; position: number; branch: string | null; base_sha: string | null; head_sha: string | null; summary: string | null;
  files_changed: number; insertions: number; deletions: number; locked_violations: string[]; ci_run_id: string | null;
  model: string | null; cost_usd: number; error: string | null; review_note: string | null; created_by: string | null;
  started_at: string | null; finished_at: string | null; created_at: string;
  kind: "feature" | "fix" | "upgrade"; depends_on: string[]; attempts: number; ai_review: AiReview | null;
  destructive_migrations: string[]; template_version: string | null;
  mission_id: string | null; step_key: string | null; asset_ids: string[];
}

export interface AiReview {
  verdict: "approve" | "changes"; summary: string; agent_id: string | null; agent_name: string; at: string;
  comments: Array<{ file?: string; line?: number; severity: "blocker" | "major" | "minor"; comment: string }>;
}

export interface EnvRow {
  id: string; app_id: string; kind: "preview" | "staging" | "production"; name: string; branch: string;
  status: "stopped" | "starting" | "running" | "deploying" | "failed"; url: string | null; port: number | null;
  current_deployment_id: string | null; target_id: string | null; auto_deploy: boolean; requires_approval: boolean;
  settings: Record<string, unknown>; created_at: string;
}

export interface DeploymentRow {
  id: string; app_id: string; environment_id: string; sha: string | null; ref: string | null;
  status: "awaiting_approval" | "queued" | "building" | "migrating" | "starting" | "live" | "failed" | "superseded" | "cancelled";
  log: string; url: string | null; rollback_of: string | null; requested_by: string | null; approved_by: string | null;
  started_at: string | null; finished_at: string | null; created_at: string;
  release_id: string | null; backup_file: string | null; destructive: string[];
}

export interface CiStep { name: string; run: string; status: "pending" | "running" | "passed" | "failed" | "skipped"; duration_ms?: number; output?: string; cached?: boolean }

export interface CiRunRow {
  id: string; app_id: string; task_id: string | null; ref: string; sha: string | null; trigger: string;
  status: "queued" | "running" | "passed" | "failed" | "cancelled"; steps: CiStep[]; started_at: string | null; finished_at: string | null; created_at: string;
}

async function one<T>(table: string, id: string): Promise<T> {
  const { data, error } = await admin().from(table).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`${table} : ${error.message}`);
  if (!data) throw new NotFound(`${table} ${id} introuvable`);
  return data as T;
}

async function patch(table: string, id: string, values: Record<string, unknown>) {
  const { error } = await admin().from(table).update(values).eq("id", id);
  if (error) throw new Error(`${table} : ${error.message}`);
}

export class NotFound extends Error {}

export const getApp = (id: string) => one<AppRow>("cl_apps", id);
export const updateApp = (id: string, v: Partial<AppRow>) => patch("cl_apps", id, { ...v, updated_at: new Date().toISOString() });
export const getTask = (id: string) => one<TaskRow>("cl_tasks", id);
export const updateTask = (id: string, v: Partial<TaskRow>) => patch("cl_tasks", id, { ...v, updated_at: new Date().toISOString() });
export const getEnv = (id: string) => one<EnvRow>("cl_environments", id);
export const updateEnv = (id: string, v: Partial<EnvRow>) => patch("cl_environments", id, v);
export const getDeployment = (id: string) => one<DeploymentRow>("cl_deployments", id);
export const updateDeployment = (id: string, v: Partial<DeploymentRow>) => patch("cl_deployments", id, v);
export const getCiRun = (id: string) => one<CiRunRow>("cl_ci_runs", id);
export const updateCiRun = (id: string, v: Partial<CiRunRow>) => patch("cl_ci_runs", id, v);

export async function listEnvs(appId: string): Promise<EnvRow[]> {
  const { data, error } = await admin().from("cl_environments").select("*").eq("app_id", appId).order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as EnvRow[];
}

export async function insert<T>(table: string, values: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin().from(table).insert(values).select("*").single();
  if (error) throw new Error(`${table} : ${error.message}`);
  return data as T;
}

/** Une ligne du fil d'une tâche. Jamais bloquant. */
export async function taskEvent(taskId: string, kind: "info" | "status" | "text" | "tool" | "error" | "review", text: string, data?: Record<string, unknown>) {
  const { error } = await admin().from("cl_task_events").insert({ task_id: taskId, kind, text: text.slice(0, 4000), data: data ?? null });
  if (error) console.error("[cyberlogie] événement :", error.message);
}

/** Le journal d'un déploiement, écrit au fil de l'eau. */
export class DeployLog {
  private text = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly id: string, initial = "") { this.text = initial; }
  line(s: string) {
    this.text += `[${new Date().toISOString().slice(11, 19)}] ${s}\n`;
    if (this.text.length > 300_000) this.text = this.text.slice(-300_000);
    this.timer ??= setTimeout(() => { this.timer = null; void this.flush(); }, 700);
  }
  output(s: string) {
    const tail = s.trim().split(/\r?\n/).slice(-60).join("\n");
    if (tail) this.line(tail);
  }
  async flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    await updateDeployment(this.id, { log: this.text }).catch(() => {});
  }
}
