import { useQuery } from "@tanstack/react-query";
import { functionsBaseUrl } from "@/lib/edge";
import { supabase } from "@/lib/supabase";
import type { SuiteAsset } from "@/features/suite/attachments";

// Cyberlogie : l'API /cyberlogie/v1 du backend (backend/src/cyberlogie).

export type AppStatus = "creating" | "ready" | "error" | "archived";
export type TaskStatus = "draft" | "queued" | "running" | "checking" | "review" | "merged" | "failed" | "rejected" | "cancelled";
export type Role = "orchestrator" | "product" | "architect" | "frontend" | "backend" | "fullstack" | "qa" | "devops" | "reviewer";

export interface ClApp {
  id: string; workspace_id: string; name: string; slug: string; description: string | null; template: string; template_version: string;
  status: AppStatus; status_detail: string | null; default_branch: string; git_provider: "local" | "gitea"; git_remote: string | null;
  git_web_url: string | null; formula: "cloud" | "self_hosted"; target_id: string | null; created_at: string;
  environments?: Array<{ kind: string; status: string; url: string | null }>;
  tasks?: Record<string, number>;
  settings?: { brief?: string; brief_mode?: "build" | "plan"; brief_sent?: boolean } & Record<string, unknown>;
}

export interface AgentRef { id: string; name: string; avatar_emoji: string | null; avatar_url?: string | null; accent_color: string | null; description: string | null }
export interface TeamMember { agent_id: string; role: Role; agent: AgentRef | null }

export interface AiReview {
  verdict: "approve" | "changes"; summary: string; agent_id: string | null; agent_name: string; at: string;
  comments: Array<{ file?: string; line?: number; severity: "blocker" | "major" | "minor"; comment: string }>;
}

export interface ClTask {
  id: string; app_id: string; spec_id: string | null; title: string; prompt: string; role: Role; agent_id: string | null; status: TaskStatus;
  position: number; branch: string | null; base_sha: string | null; head_sha: string | null; summary: string | null; files_changed: number;
  insertions: number; deletions: number; locked_violations: string[]; ci_run_id: string | null; model: string | null; cost_usd: number;
  error: string | null; review_note: string | null; started_at: string | null; finished_at: string | null; created_at: string;
  kind: "feature" | "fix" | "upgrade"; depends_on: string[]; attempts: number; ai_review: AiReview | null;
  destructive_migrations: string[]; template_version: string | null; run_id: string | null;
  mission_id?: string | null; step_key?: string | null; asset_ids?: string[];
}

export interface TaskEvent { id: number; at: string; kind: "info" | "status" | "text" | "tool" | "error" | "review"; text: string }

export interface CiStep { name: string; run: string; status: "pending" | "running" | "passed" | "failed" | "skipped"; duration_ms?: number; output?: string; cached?: boolean }
export interface CiRun { id: string; app_id: string; task_id: string | null; ref: string; sha: string | null; trigger: string; status: "queued" | "running" | "passed" | "failed" | "cancelled"; steps?: CiStep[]; started_at: string | null; finished_at: string | null; created_at: string }

export interface Deployment { id: string; environment_id: string; sha: string | null; ref: string | null; status: string; url: string | null; rollback_of: string | null; started_at: string | null; finished_at: string | null; created_at: string; log?: string; release_id?: string | null; backup_file?: string | null; destructive?: string[] }
export interface ClEnv {
  id: string; app_id: string; kind: "preview" | "staging" | "production"; name: string; branch: string; status: string; url: string | null; port: number | null;
  current_deployment_id: string | null; target_id: string | null; auto_deploy: boolean; requires_approval: boolean;
  settings?: { resources?: { replicas?: number; cpu?: string; memory?: string }; last_error?: string };
  runtime: { running: boolean; port: number | null; slot: string | null }; deployments: Deployment[];
}

export interface Spec { id: string; brief: string; content: string | null; status: "drafting" | "ready" | "approved" | "failed"; error: string | null; created_at: string; approved_at?: string | null }
export interface Domain { id: string; environment_id: string; hostname: string; status: "pending" | "verified" | "failed"; verification_token: string; last_error: string | null; dns: { txt: { name: string; value: string }; local: string | null } }
export interface EnvVar { id: string; environment_id: string | null; key: string; is_secret: boolean; value: string | null; updated_at: string }
export interface Target { id: string; name: string; kind: "local" | "kubernetes" | "compose"; formula: "cloud" | "self_hosted"; config: Record<string, string>; has_secret: boolean }
export interface Template { id: string; name: string; version: string; framework?: string; description: string }

export interface Release { id: string; app_id: string; version: string; sha: string; notes: string | null; created_at: string }
export interface Finding { check: "dependencies" | "secrets" | "core" | "variables" | "migrations"; severity: "critical" | "high" | "medium" | "low" | "info"; title: string; detail?: string; file?: string }
export interface Scan { id: string; sha: string | null; status: "running" | "passed" | "warning" | "failed"; findings: Finding[]; summary: Record<string, number>; created_at: string; finished_at: string | null }
export interface ChatMessage {
  id: number; role: "user" | "assistant"; content: string; actions: Array<{ name: string; args: Record<string, unknown>; result: string }>; agent_id: string | null; created_at: string;
  pending?: boolean; asset_ids?: string[]; kind?: "reply" | "update"; mission_id?: string | null;
}
export type ClAsset = SuiteAsset & { app_id: string | null; kind: "reference" | "screenshot" };
export type MissionStatus = "running" | "blocked" | "review" | "done" | "failed" | "cancelled";
export interface MissionStep { id: string; mission_id: string; title: string; status: TaskStatus; role: Role; agent_id: string | null; depends_on: string[]; step_key: string | null; position: number; ai_review: AiReview | null }
export interface Mission {
  id: string; app_id: string; title: string; goal: string; status: MissionStatus; agent_id: string | null; asset_ids: string[];
  notes: Array<{ at: string; text: string; key?: string }>; summary: string | null; created_at: string; updated_at: string; finished_at: string | null; tasks: MissionStep[];
}
export type ChatMode = "build" | "chat" | "plan";
export interface LiveTurn { user_message_id: number; started_at: string; agent_id: string | null; agent_name: string; mode: ChatMode; actions: ChatMessage["actions"] }
export interface Autopilot { auto_start: boolean; fix_attempts: number; ai_review: boolean; revise_on_review: boolean; auto_merge: boolean; scan_after_merge: boolean }
export interface TemplateState { template: string; current: string; latest: string; upgradable: boolean; changes: Array<{ version: string; date: string | null; notes: string }> }
export interface TeamStat {
  agent_id: string; role: Role; agent: AgentRef | null; tasks: number; merged: number; failed: number; merge_rate: number | null; first_pass: number | null;
  cost_usd: number; median_minutes: number | null; current: { id: string; title: string; status: TaskStatus } | null;
}
export interface ActivityItem { at: string; kind: "task" | "ci" | "deploy" | "release" | "scan"; title: string; status: string; ref_id: string; detail?: string }
export interface TrafficBucket { t: number; n: number; s2: number; s3: number; s4: number; s5: number; ms: number; max: number }
export interface Observability {
  host: string; runtime: { running: boolean; port: number | null };
  traffic: { minutes: number; series: TrafficBucket[]; total: { requests: number; errors4xx: number; errors5xx: number; avgMs: number | null } };
  health: { uptime: number | null; checks: number; last: { t: number; ok: boolean; ms: number; status: number } | null; series: Array<{ t: number; ok: boolean; ms: number }> };
  errors: Array<{ message: string; count: number; sample: string }>;
  latency?: { p50: number | null; p95: number | null; max: number | null };
  incidents?: Array<{ start: number; end: number | null; checks: number; status: number }>;
}

export type DoraLevel = "elite" | "high" | "medium" | "low" | null;
export interface Delivery {
  window: number; target: string | null;
  dora: {
    frequency: { per_week: number; total: number; level: DoraLevel };
    lead_time: { hours: number | null; samples: number; level: DoraLevel };
    change_failure: { percent: number | null; failures: number; total: number; level: DoraLevel };
    restore: { minutes: number | null; samples: number; level: DoraLevel };
  };
  deploys: Array<{ day: string; count: number }>;
  ci: {
    total: number; passed: number; failed: number; success_rate: number | null; median_seconds: number | null; flaky: number;
    series: Array<{ day: string; passed: number; failed: number }>;
    steps: Array<{ name: string; runs: number; failures: number; avg_seconds: number | null; cached: number }>;
  };
  tasks: { merged: number; first_pass: number | null; cycle_hours: number | null };
  flow: { head: string | null; envs: Array<{ env: string; kind: string; status: string; sha: string | null; since: string | null; behind: number | null; pending: Array<{ sha: string; subject: string }> }> };
}

export type WatchSeverity = "critical" | "high" | "medium" | "low" | "unknown";
export interface Watch {
  checked_at: string; sha: string;
  packages: { total: number; direct: number; production: number };
  advisories: Array<{ id: string; aliases: string[]; summary: string; severity: WatchSeverity; published: string | null; modified: string | null; url: string; packages: Array<{ name: string; version: string; fixed: string | null; dev: boolean; direct: boolean }> }>;
  advisories_error: string | null;
  outdated: Array<{ name: string; current: string; latest: string; gap: "major" | "minor" | "patch"; dev: boolean; deprecated: string | null }>;
  outdated_error: string | null;
  runtime: { name: string; eol: string | null; days_left: number | null } | null;
  template: { current: string; latest: string; upgradable: boolean };
}

export interface Hardening {
  env: string; url: string; status: number; ms: number; score: number | null; checked_at: string;
  checks: Array<{ id: string; label: string; status: "pass" | "warn" | "fail" | "na"; value: string | null; advice: string; weight: number }>;
}

export type CellState = "env" | "global" | "generated" | "auto" | "missing";
export interface SecretsMatrix {
  envs: Array<{ id: string; name: string; kind: ClEnv["kind"]; status: string }>;
  rows: Array<{
    key: string; about: string | null; kind: "required" | "generated" | "optional" | "custom"; secret: boolean; generated: boolean; auto: boolean;
    global: { var_id: string; updated_at: string; age_days: number } | null;
    cells: Record<string, { state: CellState; var_id: string | null; updated_at: string | null; age_days: number | null; by: string | null }>;
  }>;
  stats: { total: number; missing_production: number; stale: number; leaks: number };
  leaks: Array<{ title: string; file: string | null }>;
  last_scan: string | null;
}
export interface Revenue {
  currency: string; mrr: number; paying: number; past_due: number; cancelling: number; organizations: number;
  users: { total: number; new30: number; banned: number };
  plans: Array<{ id: string; name: string; price_monthly: number; organizations: number; mrr: number }>;
  signups: Array<{ day: string; count: number }>;
}
export interface Inbox {
  tasks: Array<{ id: string; app_id: string; app_name: string; title: string; role: Role; insertions: number; deletions: number; ai_review: AiReview | null; locked_violations: string[]; destructive_migrations: string[]; finished_at: string | null }>;
  deployments: Array<{ id: string; app_id: string; app_name: string; sha: string | null; destructive: string[]; created_at: string; env: { name: string } | null }>;
  specs: Array<{ id: string; app_id: string; app_name: string; brief: string; created_at: string }>;
}

export const ROLE_LABEL: Record<Role, string> = {
  orchestrator: "Orchestrateur", product: "Produit", architect: "Architecte", frontend: "Front", backend: "Back", fullstack: "Full-stack", qa: "QA", devops: "DevOps", reviewer: "Relecture",
};

export const MISSION_LABEL: Record<MissionStatus, string> = {
  running: "En cours", blocked: "Bloquée", review: "À valider", done: "Terminée", failed: "Échec", cancelled: "Annulée",
};

export const TASK_LABEL: Record<TaskStatus, string> = {
  draft: "Brouillon", queued: "En file", running: "En cours", checking: "CI", review: "À valider", merged: "Fusionnée", failed: "Échec", rejected: "Rejetée", cancelled: "Annulée",
};

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? "";
}

export const clBase = () => `${functionsBaseUrl("cyberlogie")}/cyberlogie/v1`;

export async function cl<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${clBase()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error || `erreur ${res.status}`);
  return data as T;
}

export async function downloadBackup(envId: string, file: string) {
  const res = await fetch(`${clBase()}/environments/${envId}/backups/${encodeURIComponent(file)}`, { headers: { Authorization: `Bearer ${await token()}` } });
  if (!res.ok) throw new Error(`erreur ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = file; a.click();
  URL.revokeObjectURL(url);
}

const ACTIVE: TaskStatus[] = ["queued", "running", "checking"];

export function useApps(workspaceId: string | null) {
  return useQuery({
    queryKey: ["cl", "apps", workspaceId],
    enabled: !!workspaceId,
    queryFn: () => cl<{ apps: ClApp[] }>("GET", `/apps?workspace_id=${workspaceId}`).then((r) => r.apps),
    refetchInterval: (q) => (q.state.data ?? []).some((a) => a.status === "creating") ? 2500 : false,
  });
}

export function useApp(appId: string | undefined) {
  return useQuery({
    queryKey: ["cl", "app", appId],
    enabled: !!appId,
    queryFn: () => cl<{ app: ClApp; team: TeamMember[] }>("GET", `/apps/${appId}`),
    refetchInterval: (q) => q.state.data?.app.status === "creating" ? 2000 : false,
  });
}

export function useTasks(appId: string | undefined) {
  return useQuery({
    queryKey: ["cl", "tasks", appId],
    enabled: !!appId,
    queryFn: () => cl<{ tasks: ClTask[] }>("GET", `/apps/${appId}/tasks`).then((r) => r.tasks),
    refetchInterval: (q) => (q.state.data ?? []).some((t) => ACTIVE.includes(t.status)) ? 2500 : 10_000,
  });
}

export function useTask(taskId: string | undefined) {
  return useQuery({
    queryKey: ["cl", "task", taskId],
    enabled: !!taskId,
    queryFn: () => cl<{ task: ClTask; events: TaskEvent[]; ci: CiRun | null; preview: { running: boolean; logs: string[] } }>("GET", `/tasks/${taskId}`),
    refetchInterval: (q) => q.state.data && ACTIVE.includes(q.state.data.task.status) ? 2000 : 8000,
  });
}

export function useEnvs(appId: string | undefined) {
  return useQuery({
    queryKey: ["cl", "envs", appId],
    enabled: !!appId,
    queryFn: () => cl<{ environments: ClEnv[] }>("GET", `/apps/${appId}/environments`).then((r) => r.environments),
    refetchInterval: (q) => (q.state.data ?? []).some((e) => ["starting", "deploying"].includes(e.status) || e.deployments.some((d) => ["queued", "building", "migrating", "starting"].includes(d.status))) ? 2000 : 8000,
  });
}

export function useCiRuns(appId: string | undefined) {
  return useQuery({
    queryKey: ["cl", "ci", appId],
    enabled: !!appId,
    queryFn: () => cl<{ runs: CiRun[] }>("GET", `/apps/${appId}/ci`).then((r) => r.runs),
    refetchInterval: (q) => (q.state.data ?? []).some((r) => r.status === "queued" || r.status === "running") ? 2500 : 10_000,
  });
}

export function useStatus() {
  return useQuery({
    queryKey: ["cl", "status"],
    queryFn: () => cl<{ harness: boolean; gitea: { configured: boolean; reachable: boolean; url?: string; version?: string; error?: string }; proxy: { port: number; domain: string }; agents: { running: number; queued: number; max: number } }>("GET", "/status"),
    staleTime: 30_000,
  });
}

export function useAutopilot(appId: string) {
  return useQuery({ queryKey: ["cl", "autopilot", appId], queryFn: () => cl<{ autopilot: Autopilot }>("GET", `/apps/${appId}/autopilot`).then((r) => r.autopilot) });
}

export function useTeamStats(appId: string) {
  return useQuery({ queryKey: ["cl", "team-stats", appId], queryFn: () => cl<{ members: TeamStat[] }>("GET", `/apps/${appId}/team/stats`).then((r) => r.members), refetchInterval: 8000 });
}

export function useActivity(appId: string) {
  return useQuery({ queryKey: ["cl", "activity", appId], queryFn: () => cl<{ items: ActivityItem[] }>("GET", `/apps/${appId}/activity`).then((r) => r.items), refetchInterval: 6000 });
}

export function useTemplate(appId: string) {
  return useQuery({ queryKey: ["cl", "template", appId], queryFn: () => cl<TemplateState>("GET", `/apps/${appId}/template`), staleTime: 60_000 });
}

export function useInbox(workspaceId: string | null) {
  return useQuery({ queryKey: ["cl", "inbox", workspaceId], enabled: !!workspaceId, queryFn: () => cl<Inbox>("GET", `/inbox?workspace_id=${workspaceId}`), refetchInterval: 10_000 });
}

export function useReleases(appId: string) {
  return useQuery({ queryKey: ["cl", "releases", appId], queryFn: () => cl<{ releases: Release[] }>("GET", `/apps/${appId}/releases`).then((r) => r.releases) });
}

export function useChat(appId: string, fast = false) {
  return useQuery({
    queryKey: ["cl", "chat", appId],
    queryFn: () => cl<{ messages: ChatMessage[]; live: LiveTurn | null; assets: Record<string, ClAsset> }>("GET", `/apps/${appId}/chat`),
    refetchInterval: (q) => (q.state.data?.live || (fast && !q.state.data?.messages.length) ? 1200 : 15_000),
  });
}

export function useMissions(appId: string | undefined) {
  return useQuery({
    queryKey: ["cl", "missions", appId],
    enabled: !!appId,
    queryFn: () => cl<{ missions: Mission[] }>("GET", `/apps/${appId}/missions`).then((r) => r.missions),
    refetchInterval: (q) => ((q.state.data ?? []).some((m) => m.status === "running" || m.status === "blocked") ? 3000 : 15_000),
  });
}

/** Envoie une image (data URL) : le backend la fait décrire pour les agents. */
export function uploadClAsset(workspaceId: string, appId: string | null, input: { name: string; data: string }) {
  return cl<{ asset: ClAsset }>("POST", "/assets", { workspace_id: workspaceId, app_id: appId, ...input }).then((r) => r.asset);
}

export function useDelivery(appId: string, days = 30) {
  return useQuery({ queryKey: ["cl", "delivery", appId, days], queryFn: () => cl<Delivery>("GET", `/apps/${appId}/delivery?days=${days}`), refetchInterval: 30_000 });
}

export function useScans(appId: string) {
  return useQuery({
    queryKey: ["cl", "scans", appId],
    queryFn: () => cl<{ scans: Scan[] }>("GET", `/apps/${appId}/scans`).then((r) => r.scans),
    refetchInterval: (q) => ((q.state.data ?? []).some((x) => x.status === "running") ? 2500 : false),
  });
}

/** Crée une tâche de correction pour un agent (depuis une erreur, un avis, un contrôle). */
export function fixTask(appId: string, title: string, prompt: string, role: Role = "fullstack") {
  return cl<{ task: ClTask }>("POST", `/apps/${appId}/tasks`, { title: title.slice(0, 200), prompt, role, kind: "fix", start: true });
}

export async function downloadExport(appId: string, slug: string, format: "zip" | "bundle") {
  const res = await fetch(`${clBase()}/apps/${appId}/export?format=${format}`, { headers: { Authorization: `Bearer ${await token()}` } });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `erreur ${res.status}`);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = `${slug}.${format}`; a.click();
  URL.revokeObjectURL(url);
}

export const money = (n: number, currency = "EUR") => new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);

export const shortSha = (s: string | null | undefined) => (s ? s.slice(0, 7) : "");

export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}
