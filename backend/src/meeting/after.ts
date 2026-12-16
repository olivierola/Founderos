// Après la réunion : ce que l'agent garde (mémoire), ce qu'il rend au canal
// lié (le compte rendu), ce qu'il classe dans le suivi (les actions, seul si
// on le lui a permis, sinon à valider depuis la page de la réunion).

import type { SupabaseClient } from "@supabase/supabase-js";
import { postToChannel } from "../agents/finalize.ts";
import { fileTodo } from "../edge/_shared/agent-todo.ts";
import { writeAgentMemory } from "../edge/_shared/internal-agent-tools.ts";
import { quiet } from "../harness/quiet.ts";
import type { MeetingReport } from "./session.ts";
import type { MeetingRow } from "./types.ts";

export interface MeetingAgent {
  id: string;
  name: string;
  workspace_id: string;
  project_id: string;
  service_dashboard_id: string | null;
  avatar_url: string | null;
}

const W = "meeting/after";

/** Le compte rendu, tel qu'il part dans un canal (Slack, Teams…). */
export function recapText(title: string | null, r: MeetingReport): string {
  const lines = [`Compte rendu${title ? ` : ${title}` : ""}`, "", r.summary.trim()];
  if (r.decisions.length) lines.push("", "Décisions :", ...r.decisions.map((d) => `• ${d}`));
  if (r.actions.length) {
    lines.push("", "Actions :", ...r.actions.map((a) => `• ${a.text}${a.owner ? ` (${a.owner}${a.due ? `, ${a.due}` : ""})` : a.due ? ` (${a.due})` : ""}`));
  }
  if (r.questions.length) lines.push("", "Questions ouvertes :", ...r.questions.map((q) => `• ${q}`));
  return lines.join("\n").replace(/[—–]/g, ",");
}

/** Une action du compte rendu → une tâche « Suites à donner » du suivi. Rend l'id de la tâche. */
export async function fileAction(admin: SupabaseClient, agent: MeetingAgent, meeting: MeetingRow, a: { text: string; owner_name: string | null; due_hint: string | null }): Promise<{ issueId: string | null; message: string }> {
  const detail = [
    `Issue de la réunion « ${meeting.title || "sans titre"} »${meeting.started_at ? ` du ${new Date(meeting.started_at).toLocaleDateString("fr-FR")}` : ""}.`,
    a.owner_name ? `Responsable cité : ${a.owner_name}.` : "",
    a.due_hint ? `Échéance citée : ${a.due_hint}.` : "",
  ].filter(Boolean).join(" ");
  const message = await fileTodo(admin, {
    workspaceId: agent.workspace_id, projectId: agent.project_id, dashboardId: agent.service_dashboard_id,
    agentId: agent.id, userId: meeting.invited_by,
  }, { title: a.text, detail });
  const issueId = message.match(/issue_id: ([0-9a-f-]{36})/i)?.[1] ?? null;
  return { issueId, message };
}

export async function afterMeeting(
  admin: SupabaseClient,
  o: { agent: MeetingAgent; meeting: MeetingRow; report: MeetingReport | null; autoFileActions: boolean },
): Promise<void> {
  const { agent, meeting, report } = o;
  if (!report) return;
  const date = new Date(meeting.started_at ?? Date.now()).toLocaleDateString("fr-FR", { timeZone: process.env.TZ || "Europe/Paris" });

  // 1. Sa mémoire : la réunion en une ligne, et les faits durables qu'il en tire.
  const memories = [
    `Réunion « ${meeting.title || "sans titre"} » du ${date} : ${report.summary.replace(/\s+/g, " ").slice(0, 420)}`,
    ...report.memory.map((m) => m.trim()).filter(Boolean).slice(0, 3),
  ];
  for (const content of memories) {
    await writeAgentMemory(admin as never, {
      agent_id: agent.id, workspace_id: agent.workspace_id, project_id: agent.project_id,
      kind: "context", content: content.slice(0, 600), importance: 3, source_run_id: null,
    }).catch(quiet(W));
  }

  // 2. Le canal d'où venait la demande.
  if (meeting.channel_id && meeting.external_channel_ref) {
    await postToChannel(admin as never, {
      channelId: meeting.channel_id, channelRef: meeting.external_channel_ref, threadRef: meeting.external_thread_ref,
    }, recapText(meeting.title, report), { username: agent.name, iconUrl: agent.avatar_url });
  }

  // 3. Les actions au suivi, si on le lui a permis.
  if (o.autoFileActions && report.actions.length) {
    const { data } = await admin.from("agent_meeting_outputs").select("id, text, owner_name, due_hint")
      .eq("meeting_id", meeting.id).eq("kind", "action").eq("status", "open");
    for (const row of (data ?? []) as Array<{ id: string; text: string; owner_name: string | null; due_hint: string | null }>) {
      const { issueId } = await fileAction(admin, agent, meeting, row).catch((e) => { quiet(W)(e); return { issueId: null }; });
      if (issueId) await admin.from("agent_meeting_outputs").update({ status: "filed", issue_id: issueId }).eq("id", row.id);
    }
  }
}

/** Le compte rendu rendu par le modèle, remis d'aplomb (types, longueurs). */
export function normalizeReport(raw: unknown): MeetingReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v : [])
    .map((x) => String(typeof x === "string" ? x : (x as { text?: unknown })?.text ?? "").trim()).filter(Boolean).slice(0, max);
  const summary = String(r.summary ?? "").trim();
  if (!summary) return null;
  const actions = (Array.isArray(r.actions) ? r.actions : []).map((a) => {
    const x = (a && typeof a === "object" ? a : { text: a }) as Record<string, unknown>;
    const s = (v: unknown) => (v == null || v === "null" ? null : String(v).trim() || null);
    return { text: String(x.text ?? "").trim(), owner: s(x.owner), due: s(x.due) };
  }).filter((a) => a.text).slice(0, 20);
  return { summary: summary.slice(0, 3000), decisions: list(r.decisions, 20), actions, questions: list(r.questions, 20), memory: list(r.memory, 3) };
}
