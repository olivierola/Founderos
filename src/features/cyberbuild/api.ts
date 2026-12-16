import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { functionsBaseUrl } from "@/lib/edge";
import { supabase } from "@/lib/supabase";
import type { SuiteAsset } from "@/features/suite/attachments";
import type { AgentRef } from "@/features/cyberlogie/api";

// Cyberbuild : l'API /cyberbuild/v1 du backend (backend/src/cyberbuild).

export type Discipline = "graphic" | "technical" | "marketing" | "poster" | "diagram" | "3d" | "illustration" | "mixed";
export type Format = "svg" | "html" | "diagram" | "scene3d" | "image";
export type Role = "director" | "designer" | "illustrator" | "drafter" | "marketer" | "copywriter" | "modeler" | "critic";
export type JobStatus = "draft" | "queued" | "running" | "review" | "approved" | "failed" | "rejected" | "cancelled";
export type ArtifactStatus = "draft" | "review" | "approved" | "archived";

export interface Brand {
  colors?: Array<{ name: string; hex: string }>;
  fonts?: { heading?: string; body?: string };
  logo_asset_id?: string | null;
  tone?: string;
  rules?: string;
}

export interface Artifact {
  id: string; project_id: string; name: string; format: Format; discipline: string; width: number | null; height: number | null;
  unit: "px" | "mm"; preset: string | null; status: ArtifactStatus; version: number; parent_id: string | null; position: number;
  created_at: string; updated_at: string; content?: string | null;
}

export interface Project {
  id: string; workspace_id: string; project_id: string | null; name: string; slug: string; description: string | null;
  discipline: Discipline; brand: Brand; settings: { brief?: string; brief_mode?: "build" | "plan"; autopilot?: Autopilot } & Record<string, unknown>;
  status: "ready" | "archived"; created_at: string; updated_at: string;
  cover?: Artifact | null; artifacts?: number; jobs?: Partial<Record<JobStatus, number>>;
}

export interface Critique {
  score: number; verdict: "approve" | "changes"; summary: string; agent_name: string; at: string; artifact_id?: string;
  comments: Array<{ severity: "blocker" | "major" | "minor"; comment: string; where?: string }>;
}

export interface Job {
  id: string; project_id: string; mission_id: string | null; step_key: string | null; title: string; prompt: string; role: Role;
  agent_id: string | null; artifact_id: string | null; status: JobStatus; depends_on: string[]; asset_ids: string[];
  outputs: Array<{ artifact_id: string; version: number }>; summary: string | null; error: string | null; critique: Critique | null;
  review_note: string | null; attempts: number; model: string | null; cost_usd: number; started_at: string | null; finished_at: string | null; created_at: string;
}

export interface JobEvent { id: number; at: string; kind: "info" | "status" | "text" | "tool" | "error" | "review"; text: string; data?: Record<string, unknown> }

export interface Version { id: number; version: number; note: string | null; job_id: string | null; agent_id: string | null; user_id: string | null; created_at: string; agent?: { name: string } | null; content?: string }

export interface Comment { id: string; artifact_id: string; version: number; x: number | null; y: number | null; target: string | null; text: string; resolved: boolean; created_at: string }

export type MissionStatus = "running" | "blocked" | "review" | "done" | "failed" | "cancelled";
export interface MissionJob { id: string; mission_id: string; title: string; status: JobStatus; role: Role; agent_id: string | null; artifact_id: string | null; depends_on: string[]; step_key: string | null; critique: { score?: number } | null }
export interface Mission {
  id: string; project_id: string; title: string; goal: string; status: MissionStatus; agent_id: string | null; asset_ids: string[];
  notes: Array<{ at: string; text: string }>; summary: string | null; created_at: string; finished_at: string | null; jobs: MissionJob[];
}

export interface ChatMessage {
  id: number; role: "user" | "assistant"; kind: "reply" | "update"; content: string; actions: Array<{ name: string; args: Record<string, unknown>; result: string }>;
  asset_ids: string[]; mission_id: string | null; agent_id: string | null; created_at: string;
}
export type ChatMode = "build" | "chat" | "plan";
export interface LiveTurn { user_message_id: number; started_at: string; agent_id: string | null; agent_name: string; mode: ChatMode; actions: ChatMessage["actions"] }

export type CbAsset = SuiteAsset & { project_id: string | null; kind: "reference" | "logo" | "generated" | "render" | "snapshot"; model?: string | null };
export interface TeamMember { agent_id: string; role: Role; agent: AgentRef | null }
export interface Autopilot { critique: boolean; revise_on_critique: boolean; min_score: number; max_revisions: number; self_check: boolean }

export interface Preset { label: string; width: number; height: number; unit: "px" | "mm"; format: Format }
export interface DisciplineInfo { label: string; blurb: string; formats: Format[]; presets: string[]; roles: Role[]; ideas: string[] }
export interface Catalog { disciplines: Record<Discipline, DisciplineInfo>; presets: Record<string, Preset>; roles: Role[]; work_roles: Role[]; role_labels: Record<Role, string> }

export const ROLE_LABEL: Record<Role, string> = {
  director: "Direction artistique", designer: "Graphisme", illustrator: "Illustration", drafter: "Dessin technique",
  marketer: "Marketing", copywriter: "Rédaction", modeler: "Modélisation 3D", critic: "Critique",
};
export const FORMAT_LABEL: Record<Format, string> = { svg: "Vectoriel", html: "Mise en page", diagram: "Schéma", scene3d: "3D", image: "Image" };
export const JOB_LABEL: Record<JobStatus, string> = {
  draft: "Brouillon", queued: "En file", running: "En cours", review: "À valider", approved: "Validé", failed: "Échec", rejected: "Rejeté", cancelled: "Annulé",
};
export const ARTIFACT_LABEL: Record<ArtifactStatus, string> = { draft: "Brouillon", review: "À valider", approved: "Validée", archived: "Archivée" };
export const MISSION_LABEL: Record<MissionStatus, string> = { running: "En cours", blocked: "Bloquée", review: "À valider", done: "Terminée", failed: "Échec", cancelled: "Annulée" };
export const DISCIPLINE_ORDER: Discipline[] = ["graphic", "marketing", "poster", "illustration", "diagram", "technical", "3d", "mixed"];

async function token(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? "";
}

export const cbBase = () => `${functionsBaseUrl("cyberbuild")}/cyberbuild/v1`;

export async function cb<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${cbBase()}${path}`, {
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

/** Un fichier rendu par le serveur (export PNG ou PDF). */
export async function cbBlob(path: string): Promise<Blob> {
  const res = await fetch(`${cbBase()}${path}`, { headers: { Authorization: `Bearer ${await token()}` } });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `erreur ${res.status}`);
  return res.blob();
}

/** Une action qui appelle l'API, montre l'erreur, et rafraîchit les données de Cyberbuild. */
export function useCbAction() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  async function act<T>(key: string, fn: () => Promise<T>, done?: string): Promise<T | undefined> {
    setBusy(key);
    try {
      const r = await fn();
      if (done) toast.success(done);
      await qc.invalidateQueries({ queryKey: ["cb"] });
      return r;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(null);
    }
  }
  return { act, busy };
}

const ACTIVE: JobStatus[] = ["queued", "running"];

export function useCatalog() {
  return useQuery({ queryKey: ["cb", "catalog"], queryFn: () => cb<Catalog>("GET", "/catalog"), staleTime: Infinity });
}

export function useCbStatus() {
  return useQuery({
    queryKey: ["cb", "status"],
    queryFn: () => cb<{ harness: boolean; render: { available: boolean | null; reason: string | null }; images: boolean; images_reason?: string | null; agents: { running: number; queued: number; max: number } }>("GET", "/status"),
    staleTime: 30_000,
  });
}

export function useCbAgents(workspaceId: string | null) {
  return useQuery({
    queryKey: ["cb", "agents", workspaceId], enabled: !!workspaceId,
    queryFn: () => cb<{ agents: AgentRef[] }>("GET", `/agents?workspace_id=${workspaceId}`).then((r) => r.agents), staleTime: 60_000,
  });
}

export function useProjects(workspaceId: string | null) {
  return useQuery({
    queryKey: ["cb", "projects", workspaceId], enabled: !!workspaceId,
    queryFn: () => cb<{ projects: Project[]; assets?: Record<string, string> }>("GET", `/projects?workspace_id=${workspaceId}`),
    refetchInterval: (q) => ((q.state.data?.projects ?? []).some((p) => (p.jobs?.running ?? 0) + (p.jobs?.queued ?? 0) > 0) ? 4000 : 20_000),
  });
}

export function useProject(projectId: string | undefined) {
  return useQuery({
    queryKey: ["cb", "project", projectId], enabled: !!projectId,
    queryFn: () => cb<{ project: Project; team: TeamMember[]; logo: CbAsset | null; autopilot: Autopilot }>("GET", `/projects/${projectId}`),
  });
}

export function useArtifacts(projectId: string | undefined, fast = false) {
  return useQuery({
    queryKey: ["cb", "artifacts", projectId], enabled: !!projectId,
    queryFn: () => cb<{ artifacts: Artifact[]; assets: Record<string, string> }>("GET", `/projects/${projectId}/artifacts`),
    refetchInterval: fast ? 3000 : 15_000,
  });
}

export function useArtifact(artifactId: string | null | undefined) {
  return useQuery({
    queryKey: ["cb", "artifact", artifactId], enabled: !!artifactId,
    queryFn: () => cb<{ artifact: Artifact; versions: Version[]; content: string | null; assets: Record<string, string> }>("GET", `/artifacts/${artifactId}`),
  });
}

export function useVersion(artifactId: string | null | undefined, version: number | null) {
  return useQuery({
    queryKey: ["cb", "version", artifactId, version], enabled: !!artifactId && !!version,
    queryFn: () => cb<{ version: Version & { content: string }; assets: Record<string, string> }>("GET", `/artifacts/${artifactId}/versions/${version}`),
    staleTime: Infinity,
  });
}

export function useComments(artifactId: string | null | undefined) {
  return useQuery({
    queryKey: ["cb", "comments", artifactId], enabled: !!artifactId,
    queryFn: () => cb<{ comments: Comment[] }>("GET", `/artifacts/${artifactId}/comments`).then((r) => r.comments),
  });
}

export function useJobs(projectId: string | undefined) {
  return useQuery({
    queryKey: ["cb", "jobs", projectId], enabled: !!projectId,
    queryFn: () => cb<{ jobs: Job[] }>("GET", `/projects/${projectId}/jobs`).then((r) => r.jobs),
    refetchInterval: (q) => ((q.state.data ?? []).some((j) => ACTIVE.includes(j.status)) ? 2500 : 12_000),
  });
}

export function useJob(jobId: string | undefined, active = false) {
  return useQuery({
    queryKey: ["cb", "job", jobId], enabled: !!jobId,
    queryFn: () => cb<{ job: Job; events: JobEvent[] }>("GET", `/jobs/${jobId}`),
    refetchInterval: active ? 2000 : false,
  });
}

export function useMissions(projectId: string | undefined) {
  return useQuery({
    queryKey: ["cb", "missions", projectId], enabled: !!projectId,
    queryFn: () => cb<{ missions: Mission[] }>("GET", `/projects/${projectId}/missions`).then((r) => r.missions),
    refetchInterval: (q) => ((q.state.data ?? []).some((m) => m.status === "running" || m.status === "blocked") ? 3000 : 15_000),
  });
}

export function useCbChat(projectId: string, fast = false) {
  return useQuery({
    queryKey: ["cb", "chat", projectId],
    queryFn: () => cb<{ messages: ChatMessage[]; live: LiveTurn | null; assets: Record<string, CbAsset> }>("GET", `/projects/${projectId}/chat`),
    refetchInterval: (q) => (q.state.data?.live || (fast && !q.state.data?.messages.length) ? 1200 : 10_000),
  });
}

export function useCbAssets(projectId: string | undefined, kind?: string) {
  return useQuery({
    queryKey: ["cb", "assets", projectId, kind ?? ""], enabled: !!projectId,
    queryFn: () => cb<{ assets: CbAsset[] }>("GET", `/projects/${projectId}/assets${kind ? `?kind=${kind}` : ""}`).then((r) => r.assets),
    refetchInterval: (q) => ((q.state.data ?? []).some((a) => a.status === "analyzing") ? 2500 : false),
  });
}

export function useCbInbox(workspaceId: string | null) {
  return useQuery({
    queryKey: ["cb", "inbox", workspaceId], enabled: !!workspaceId,
    queryFn: () => cb<{ jobs: Array<{ id: string; project_id: string; project_name: string; title: string; role: Role; artifact_id: string | null; critique: Critique | null; finished_at: string | null }> }>("GET", `/inbox?workspace_id=${workspaceId}`).then((r) => r.jobs),
    refetchInterval: 15_000,
  });
}

/** Envoie une image (data URL) : le backend la fait décrire pour les agents. */
export function uploadCbAsset(workspaceId: string, projectId: string | null, input: { name: string; data: string; kind?: "reference" | "logo" }) {
  return cb<{ asset: CbAsset }>("POST", "/assets", { workspace_id: workspaceId, project_id: projectId, ...input }).then((r) => r.asset);
}

/** La taille d'une œuvre en pixels d'écran (1 mm = 96/25,4 px). */
type Sized = Pick<Artifact, "width" | "height" | "unit"> & { format?: Format };

/** La taille d'une œuvre, avec les défauts du serveur (sizeOf) quand elle n'en a pas. */
export function sizeOf(a: Sized): { width: number; height: number } {
  const wide = a.format === "diagram" || a.format === "scene3d";
  return { width: Number(a.width) || (wide ? 1600 : 1080), height: Number(a.height) || (wide ? 1000 : 1080) };
}

export function pixelSize(a: Sized): { w: number; h: number } {
  const k = a.unit === "mm" ? 96 / 25.4 : 1;
  const s = sizeOf(a);
  return { w: Math.max(1, Math.round(s.width * k)), h: Math.max(1, Math.round(s.height * k)) };
}

export const sizeLabel = (a: Sized) => { const s = sizeOf(a); return `${s.width} × ${s.height} ${a.unit || "px"}`; };

export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const fileName = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-") || "oeuvre";
