// Le travail en fond pendant une réunion : ce que le réflexe confie (TASK)
// part au harnais (Claude Agent SDK), dans une conversation propre à la réunion. L'agent
// y a ses outils, sa recherche, son suivi et ses garde-fous habituels ; une
// action d'écriture y attend l'approbation du principal comme ailleurs.
//
// Une demande à la fois par réunion : deux tours dans la même conversation se
// mêleraient (le second piloterait le premier).

import type { SupabaseClient } from "@supabase/supabase-js";
import { runAndWait } from "../harness/runs.ts";
import { briefTask, delegationText } from "./prompts.ts";
import type { MeetingRow } from "./types.ts";

/** Ce qu'un travail en fond peut prendre, au plus, avant d'être abandonné. */
const DELEGATION_MS = 4 * 60_000;
const BRIEF_MS = 3 * 60_000;

export async function meetingConversation(admin: SupabaseClient, meeting: MeetingRow): Promise<string> {
  if (meeting.conversation_id) return meeting.conversation_id;
  const { data, error } = await admin.from("internal_agent_conversations").insert({
    agent_id: meeting.agent_id, workspace_id: meeting.workspace_id, project_id: meeting.project_id,
    user_id: meeting.invited_by, title: `Réunion · ${meeting.title || "sans titre"}`,
  }).select("id").single();
  if (error || !data) throw new Error(`conversation de la réunion : ${error?.message ?? "non créée"}`);
  const id = (data as { id: string }).id;
  meeting.conversation_id = id;
  await admin.from("agent_meetings").update({ conversation_id: id }).eq("id", meeting.id);
  return id;
}

async function ask(admin: SupabaseClient, meeting: MeetingRow, content: string, timeoutMs: number): Promise<string> {
  const conversationId = await meetingConversation(admin, meeting);
  const { error } = await admin.from("internal_agent_messages").insert({
    conversation_id: conversationId, agent_id: meeting.agent_id, role: "user", content,
  });
  if (error) throw new Error(`message de la réunion : ${error.message}`);
  const out = await runAndWait({
    agentId: meeting.agent_id, kind: "chat", conversationId,
    actingUserId: meeting.invited_by, via: "meeting",
  }, timeoutMs);
  return out.text.trim();
}

export interface MeetingWorker {
  /** Confier un travail demandé en réunion ; rend la réponse de l'agent. */
  delegate(task: string, asker: string): Promise<string>;
  /** Préparer la réunion (avant d'entrer) : une fiche, en lecture seule. */
  brief(): Promise<string>;
}

/** Le poste de travail d'une réunion : une demande à la fois, dans l'ordre. */
export function meetingWorker(admin: SupabaseClient, meeting: MeetingRow, principal: string): MeetingWorker {
  let chain: Promise<unknown> = Promise.resolve();
  const queue = (run: () => Promise<string>): Promise<string> => {
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  };
  return {
    delegate: (task, asker) => queue(() => ask(admin, meeting, delegationText(task, { title: meeting.title, asker, principal }), DELEGATION_MS)),
    brief: () => queue(() => {
      const when = meeting.scheduled_at
        ? new Date(meeting.scheduled_at).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short", timeZone: process.env.TZ || "Europe/Paris" })
        : null;
      return ask(admin, meeting, briefTask(meeting.title, when), BRIEF_MS);
    }),
  };
}
