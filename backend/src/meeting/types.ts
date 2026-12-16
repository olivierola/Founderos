// Les réunions des agents : les types partagés par le module.
// Le plan : docs/meeting/01-plan-implementation.md. La base : migration 0330.

export type Platform = "teams" | "meet" | "zoom" | "webex" | "web" | "other";
export type TransportKind = "browser" | "attendee" | "web";
export type MeetingStatus =
  | "scheduled" | "joining" | "waiting_room" | "in_call" | "leaving" | "ended" | "failed" | "cancelled";
export type SpeakingMode = "observer" | "on_demand" | "participant";
export type VoiceProvider = "elevenlabs" | "deepgram";

/** Une réunion telle qu'en base (agent_meetings). */
export interface MeetingRow {
  id: string;
  agent_id: string;
  workspace_id: string | null;
  project_id: string | null;
  platform: Platform;
  meeting_url: string | null;
  title: string | null;
  scheduled_at: string | null;
  external_event_uid: string | null;
  transport: TransportKind;
  transport_ref: string | null;
  status: MeetingStatus;
  speaking_mode: SpeakingMode;
  confidentiality: "internal" | "external";
  invited_by: string | null;
  channel_id: string | null;
  external_channel_ref: string | null;
  external_thread_ref: string | null;
  conversation_id: string | null;
  muted: boolean;
  brief: string | null;
  live_summary: string | null;
  summary: string | null;
  error: string | null;
  started_at: string | null;
  ended_at: string | null;
  usage: Record<string, unknown> | null;
}

/** Les états qu'une réunion ne quitte plus. */
export const FINAL_STATUSES: ReadonlySet<MeetingStatus> = new Set(["ended", "failed", "cancelled"]);
/** Les états où une session tourne (ou devrait tourner) dans ce processus. */
export const LIVE_STATUSES: ReadonlySet<MeetingStatus> = new Set(["joining", "waiting_room", "in_call", "leaving"]);

/** Ce qui a été dit ou écrit, dans la mémoire de travail de la session. */
export interface Utterance {
  at: number;
  speaker: string;
  ref: string | null;
  text: string;
  byAgent: boolean;
  kind: "speech" | "chat" | "whisper";
  interrupted?: boolean;
}

/** Un participant connu de la session. */
export interface Participant {
  ref: string;
  name: string;
  isHost: boolean;
  isAgent: boolean;
  present: boolean;
}
