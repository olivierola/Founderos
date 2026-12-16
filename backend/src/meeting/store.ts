// Les écritures d'une session de réunion. Jamais bloquantes pour l'audio : une
// écriture lente ou en échec est journalisée, la réunion continue.

import type { SupabaseClient } from "@supabase/supabase-js";
import { quiet } from "../harness/quiet.ts";
import type { MeetingRow, Utterance } from "./types.ts";

export interface MeetingOutput {
  kind: "decision" | "action" | "question";
  text: string;
  owner_name?: string | null;
  due_hint?: string | null;
}

export interface MeetingStore {
  updateMeeting(id: string, patch: Partial<MeetingRow> & Record<string, unknown>): Promise<void>;
  addUtterance(meetingId: string, u: Utterance, offsetMs: number): Promise<void>;
  addEvent(meetingId: string, kind: string, reason?: string | null, detail?: Record<string, unknown>, latencyMs?: number | null): Promise<void>;
  joinParticipant(meetingId: string, p: { ref: string; name: string; isHost: boolean; isAgent: boolean }): Promise<void>;
  leaveParticipant(meetingId: string, ref: string): Promise<void>;
  addOutputs(meetingId: string, outputs: MeetingOutput[]): Promise<void>;
}

const W = "meeting/store";

export function supabaseMeetingStore(admin: SupabaseClient): MeetingStore {
  const report = (r: { error?: { message?: string } | null }) => { if (r.error) quiet(W)(r.error); };
  return {
    async updateMeeting(id, patch) {
      report(await admin.from("agent_meetings").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id));
    },
    async addUtterance(meetingId, u, offsetMs) {
      report(await admin.from("agent_meeting_utterances").insert({
        meeting_id: meetingId, kind: u.kind, speaker_name: u.speaker.slice(0, 120), participant_ref: u.ref,
        by_agent: u.byAgent, text: u.text.slice(0, 8000), interrupted: !!u.interrupted, offset_ms: Math.max(0, Math.round(offsetMs)),
      }));
    },
    async addEvent(meetingId, kind, reason, detail, latencyMs) {
      report(await admin.from("agent_meeting_events").insert({
        meeting_id: meetingId, kind, reason: reason ? reason.slice(0, 300) : null, detail: detail ?? {},
        latency_ms: latencyMs == null ? null : Math.round(latencyMs),
      }));
    },
    async joinParticipant(meetingId, p) {
      report(await admin.from("agent_meeting_participants").upsert({
        meeting_id: meetingId, external_ref: p.ref.slice(0, 200), display_name: p.name.slice(0, 120) || "Participant",
        is_host: p.isHost, is_agent: p.isAgent, joined_at: new Date().toISOString(), left_at: null,
      }, { onConflict: "meeting_id,external_ref" }));
    },
    async leaveParticipant(meetingId, ref) {
      report(await admin.from("agent_meeting_participants").update({ left_at: new Date().toISOString() })
        .eq("meeting_id", meetingId).eq("external_ref", ref.slice(0, 200)));
    },
    async addOutputs(meetingId, outputs) {
      if (!outputs.length) return;
      report(await admin.from("agent_meeting_outputs").insert(outputs.map((o) => ({
        meeting_id: meetingId, kind: o.kind, text: o.text.slice(0, 2000),
        owner_name: o.owner_name ? String(o.owner_name).slice(0, 120) : null,
        due_hint: o.due_hint ? String(o.due_hint).slice(0, 120) : null,
      }))));
    },
  };
}

/** Un magasin en mémoire (tests). */
export function memoryMeetingStore() {
  const s = {
    patches: [] as Array<Record<string, unknown>>,
    utterances: [] as Utterance[],
    events: [] as Array<{ kind: string; reason: string | null; detail: Record<string, unknown>; latencyMs: number | null }>,
    participants: new Map<string, { name: string; present: boolean }>(),
    outputs: [] as MeetingOutput[],
  };
  const store: MeetingStore = {
    async updateMeeting(_id, patch) { s.patches.push(patch); },
    async addUtterance(_m, u) { s.utterances.push(u); },
    async addEvent(_m, kind, reason, detail, latencyMs) { s.events.push({ kind, reason: reason ?? null, detail: detail ?? {}, latencyMs: latencyMs ?? null }); },
    async joinParticipant(_m, p) { s.participants.set(p.ref, { name: p.name, present: true }); },
    async leaveParticipant(_m, ref) { const p = s.participants.get(ref); if (p) p.present = false; },
    async addOutputs(_m, outputs) { s.outputs.push(...outputs); },
  };
  return { store, state: s };
}
