// Le pilote automatique d'une application et le lien avec Cyberpo.
//
// Le pilote décide ce que la chaîne d'agents fait seule entre deux décisions
// humaines : relancer l'agent quand la CI est rouge, faire relire la branche
// par l'agent relecteur, renvoyer les remarques bloquantes, fusionner quand
// tout est vert (désactivé par défaut : la fusion reste humaine).
//
// Chaque passage d'un agent est aussi un run « cyberlogie » dans Cyberpo (sa
// fiche, son coût, son taux de réussite) et sa consommation est comptée au
// même compteur que ses autres runs (llm_usage, usage_ledger).

import type { GatewayUsage } from "../harness/llm-gateway.ts";
import { logLlmUsage } from "../edge/_shared/llm-tracking.ts";
import { admin, getApp, updateApp, type AppRow } from "./store.ts";

export interface Autopilot {
  /** Valider une spec lance ses tâches (dans l'ordre de leurs dépendances). */
  auto_start: boolean;
  /** Reprises automatiques d'une tâche (CI rouge, relecture bloquante, conflit). */
  fix_attempts: number;
  /** L'agent relecteur relit chaque branche verte avant la revue humaine. */
  ai_review: boolean;
  /** Les remarques bloquantes du relecteur repartent à l'agent. */
  revise_on_review: boolean;
  /** Fusion sans personne quand CI verte et relecture favorable (jamais pour le noyau ni une migration destructive). */
  auto_merge: boolean;
  /** Analyse de sécurité après chaque fusion. */
  scan_after_merge: boolean;
}

export const DEFAULT_AUTOPILOT: Autopilot = {
  auto_start: true, fix_attempts: 2, ai_review: true, revise_on_review: true, auto_merge: false, scan_after_merge: true,
};

export function autopilotOf(app: AppRow): Autopilot {
  const raw = (app.settings?.autopilot ?? {}) as Partial<Autopilot>;
  const out = { ...DEFAULT_AUTOPILOT };
  for (const k of Object.keys(DEFAULT_AUTOPILOT) as Array<keyof Autopilot>) {
    if (k === "fix_attempts") { if (Number.isFinite(Number(raw.fix_attempts))) out.fix_attempts = Math.max(0, Math.min(5, Math.round(Number(raw.fix_attempts)))); }
    else if (typeof raw[k] === "boolean") (out as Record<string, unknown>)[k] = raw[k];
  }
  return out;
}

export async function setAutopilot(appId: string, patch: Partial<Autopilot>): Promise<Autopilot> {
  const app = await getApp(appId);
  const next = autopilotOf({ ...app, settings: { ...app.settings, autopilot: { ...autopilotOf(app), ...patch } } });
  await updateApp(app.id, { settings: { ...app.settings, autopilot: next } });
  return next;
}

// ── Les runs dans Cyberpo ────────────────────────────────────────────────────

export interface RunTally { cost: number; tokensIn: number; tokensOut: number; actions: number }
export const newTally = (): RunTally => ({ cost: 0, tokensIn: 0, tokensOut: 0, actions: 0 });

/** Ouvre le run de l'agent (null : pas d'agent de Cyberpo, ou l'écriture a échoué). */
export async function openAgentRun(app: AppRow, agentId: string | null, label: string, userId: string | null): Promise<string | null> {
  if (!agentId) return null;
  const { data, error } = await admin().from("internal_agent_runs").insert({
    agent_id: agentId, workspace_id: app.workspace_id, project_id: app.project_id, run_kind: "cyberlogie",
    label: `Cyberlogie · ${app.name} · ${label}`.slice(0, 200), is_ephemeral: false, status: "running",
    started_at: new Date().toISOString(), triggered_by: userId,
  }).select("id").maybeSingle();
  if (error) { console.warn("[cyberlogie] run Cyberpo :", error.message); return null; }
  return (data as { id: string } | null)?.id ?? null;
}

export async function closeAgentRun(runId: string | null, outcome: { ok: boolean; tally: RunTally; output?: string | null; error?: string | null; cancelled?: boolean }) {
  if (!runId) return;
  await admin().from("internal_agent_runs").update({
    status: outcome.cancelled ? "cancelled" : outcome.ok ? "succeeded" : "failed",
    finished_at: new Date().toISOString(),
    cost_usd: Number(outcome.tally.cost.toFixed(6)),
    tokens_in: outcome.tally.tokensIn, tokens_out: outcome.tally.tokensOut, action_count: outcome.tally.actions,
    final_output: outcome.output?.slice(0, 20_000) ?? null,
    error_message: outcome.error?.slice(0, 2000) ?? null,
  }).eq("id", runId).then(() => {}, () => {});
}

/** Un appel au modèle d'un agent de Cyberlogie, au compteur de Cyberpo. */
export function countUsage(app: AppRow, u: GatewayUsage, tally: RunTally, meta: { feature: string; agentId: string | null; runId: string | null; taskId?: string | null }) {
  tally.cost += u.costUsd;
  tally.tokensIn += u.input;
  tally.tokensOut += u.output;
  void logLlmUsage({
    workspace_id: app.workspace_id,
    project_id: app.project_id,
    provider: u.provider || "claude-sdk",
    model: u.model || "unknown",
    task: "content_generation",
    feature: meta.feature,
    usage: { prompt_tokens: u.input, completion_tokens: u.output, cached_tokens: u.cached },
    metadata: {
      run_id: meta.runId, agent_id: meta.agentId, app_id: app.id, task_id: meta.taskId ?? null, harness: "claude-sdk", source: "cyberlogie",
      ...(u.costUsd > 0 ? { billed_usd: Number(u.costUsd.toFixed(6)) } : {}),
    },
  });
}
