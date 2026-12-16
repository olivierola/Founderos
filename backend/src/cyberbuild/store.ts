// Cyberbuild : les tables cb_* (migration 0335), lues et écrites avec la clé de
// service, et où vivent les fichiers. Les routes vérifient les droits avant.
//
//   CYBERBUILD_DIR          racine des fichiers (défaut backend/.data/cyberbuild)
//   CYBERBUILD_MAX_AGENTS   les travaux d'agents en même temps (défaut 3)

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "../shared/supabase.ts";
import type { Critique } from "../suite/vision.ts";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const cbCfg = {
  dataDir: () => path.resolve(process.env.CYBERBUILD_DIR || path.join(backendDir, ".data", "cyberbuild")),
  maxAgents: () => Math.max(1, Number(process.env.CYBERBUILD_MAX_AGENTS) || 3),
};

export const admin = (): SupabaseClient => createServiceClient();

export type Discipline = "graphic" | "technical" | "marketing" | "poster" | "diagram" | "3d" | "illustration" | "mixed";
export type Format = "svg" | "html" | "diagram" | "scene3d" | "image";

export interface Brand {
  colors?: Array<{ name: string; hex: string }>;
  fonts?: { heading?: string; body?: string };
  logo_asset_id?: string | null;
  tone?: string;
  rules?: string;
}

export interface ProjectRow {
  id: string; workspace_id: string; project_id: string | null; name: string; slug: string; description: string | null;
  discipline: Discipline; brand: Brand; settings: Record<string, unknown>; status: "ready" | "archived";
  created_by: string | null; created_at: string; updated_at: string;
}

export interface ArtifactRow {
  id: string; project_id: string; name: string; format: Format; discipline: string; width: number | null; height: number | null;
  unit: "px" | "mm"; preset: string | null; status: "draft" | "review" | "approved" | "archived"; version: number;
  parent_id: string | null; position: number; created_by: string | null; created_at: string; updated_at: string;
}

export interface VersionRow { id: number; artifact_id: string; version: number; content: string; note: string | null; job_id: string | null; agent_id: string | null; user_id: string | null; created_at: string }

export type JobStatus = "draft" | "queued" | "running" | "review" | "approved" | "failed" | "rejected" | "cancelled";

export interface JobRow {
  id: string; project_id: string; mission_id: string | null; step_key: string | null; title: string; prompt: string; role: string;
  agent_id: string | null; artifact_id: string | null; status: JobStatus; depends_on: string[]; asset_ids: string[];
  outputs: Array<{ artifact_id: string; version: number }>; summary: string | null; error: string | null;
  critique: (Critique & { agent_name: string; at: string; artifact_id?: string }) | null; review_note: string | null; attempts: number;
  model: string | null; cost_usd: number; run_id: string | null; created_by: string | null;
  started_at: string | null; finished_at: string | null; created_at: string; updated_at: string;
}

export interface AssetRow {
  id: string; workspace_id: string; project_id: string | null; kind: "reference" | "logo" | "generated" | "render" | "snapshot";
  name: string; mime: string; size: number; width: number | null; height: number | null; file: string;
  status: "analyzing" | "ready" | "failed"; description: string | null; palette: string[]; prompt: string | null; model: string | null;
  created_by: string | null; created_at: string;
}

export class NotFound extends Error {}

async function one<T>(table: string, id: string, what: string): Promise<T> {
  const { data, error } = await admin().from(table).select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(`${table} : ${error.message}`);
  if (!data) throw new NotFound(`${what} introuvable`);
  return data as T;
}

async function patch(table: string, id: string, values: Record<string, unknown>) {
  const { error } = await admin().from(table).update(values).eq("id", id);
  if (error) throw new Error(`${table} : ${error.message}`);
}

export const getProject = (id: string) => one<ProjectRow>("cb_projects", id, "projet");
export const updateProject = (id: string, v: Partial<ProjectRow>) => patch("cb_projects", id, { ...v, updated_at: new Date().toISOString() });
export const getArtifact = (id: string) => one<ArtifactRow>("cb_artifacts", id, "œuvre");
export const updateArtifact = (id: string, v: Partial<ArtifactRow>) => patch("cb_artifacts", id, { ...v, updated_at: new Date().toISOString() });
export const getJob = (id: string) => one<JobRow>("cb_jobs", id, "travail");
export const updateJob = (id: string, v: Partial<JobRow>) => patch("cb_jobs", id, { ...v, updated_at: new Date().toISOString() });
export const getAssetRow = (id: string) => one<AssetRow>("cb_assets", id, "image");

export async function insert<T>(table: string, values: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin().from(table).insert(values).select("*").single();
  if (error) throw new Error(`${table} : ${error.message}`);
  return data as T;
}

/** Une ligne du fil d'un travail. Jamais bloquant. */
export async function jobEvent(jobId: string, kind: "info" | "status" | "text" | "tool" | "error" | "review", text: string, data?: Record<string, unknown>) {
  const { error } = await admin().from("cb_job_events").insert({ job_id: jobId, kind, text: text.slice(0, 4000), data: data ?? null });
  if (error) console.error("[cyberbuild] événement :", error.message);
}

export async function latestVersion(artifactId: string, version?: number): Promise<VersionRow | null> {
  let q = admin().from("cb_versions").select("*").eq("artifact_id", artifactId);
  q = version ? q.eq("version", version) : q.order("version", { ascending: false }).limit(1);
  const { data } = await q.maybeSingle();
  return (data as VersionRow | null) ?? null;
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "projet";
}
