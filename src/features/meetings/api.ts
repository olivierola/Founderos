import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { functionsBaseUrl } from "@/lib/edge";
import { supabase } from "@/lib/supabase";

// Les réunions des agents : l'API /meeting/v1 du backend (backend/src/meeting)
// et la lecture directe des tables (0330), suivies en direct.

export type MeetingStatus = "scheduled" | "joining" | "waiting_room" | "in_call" | "leaving" | "ended" | "failed" | "cancelled";
export type SpeakingMode = "observer" | "on_demand" | "participant";
export type MeetingPlatform = "teams" | "meet" | "zoom" | "webex" | "web" | "other";

export interface Meeting {
  id: string;
  agent_id: string;
  platform: MeetingPlatform;
  meeting_url: string | null;
  title: string | null;
  scheduled_at: string | null;
  transport: "browser" | "attendee" | "web";
  status: MeetingStatus;
  speaking_mode: SpeakingMode;
  confidentiality: "internal" | "external";
  muted: boolean;
  brief: string | null;
  live_summary: string | null;
  summary: string | null;
  error: string | null;
  started_at: string | null;
  ended_at: string | null;
  usage: Record<string, unknown> | null;
  created_at: string;
  channel_id: string | null;
  external_event_uid: string | null;
  transcript_purged_at: string | null;
}

export interface MeetingUtterance {
  id: string;
  kind: "speech" | "chat" | "whisper";
  speaker_name: string;
  by_agent: boolean;
  text: string;
  interrupted: boolean;
  created_at: string;
}

export interface MeetingEvent {
  id: string;
  kind: string;
  reason: string | null;
  detail: Record<string, unknown>;
  latency_ms: number | null;
  created_at: string;
}

export interface MeetingOutput {
  id: string;
  kind: "decision" | "action" | "question";
  text: string;
  owner_name: string | null;
  due_hint: string | null;
  issue_id: string | null;
  status: "open" | "filed" | "dismissed";
}

export interface MeetingParticipant {
  id: string;
  display_name: string;
  is_host: boolean;
  is_agent: boolean;
  left_at: string | null;
}

export interface MeetingServiceStatus {
  stt: boolean;
  voice: { elevenlabs: boolean; deepgram: boolean };
  transports: { browser: boolean; attendee: boolean; web: boolean };
  default_transport: "browser" | "attendee";
  harness: boolean;
  running: boolean;
}

export const LIVE: ReadonlySet<MeetingStatus> = new Set(["joining", "waiting_room", "in_call", "leaving"]);

export const STATUS_LABEL: Record<MeetingStatus, string> = {
  scheduled: "Prévue", joining: "Entre", waiting_room: "En salle d'attente", in_call: "En réunion",
  leaving: "Sort", ended: "Terminée", failed: "Échec", cancelled: "Annulée",
};

export const PLATFORM_LABEL: Record<MeetingPlatform, string> = {
  teams: "Teams", meet: "Google Meet", zoom: "Zoom", webex: "Webex", web: "Salle d'essai", other: "Visio",
};

export const MODE_LABEL: Record<SpeakingMode, string> = {
  observer: "Observateur", on_demand: "À la demande", participant: "Participant",
};

/** L'adresse de l'API des réunions : le backend de l'installation. */
export function meetingApiBase(): string {
  return `${functionsBaseUrl("meeting")}/meeting/v1`;
}

async function accessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? "";
}

/** Un appel à /meeting/v1 (GET sans corps, POST avec). */
export async function meetingApi<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${meetingApiBase()}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!res.ok) throw new Error((data as { error?: string } | null)?.error || `erreur ${res.status}`);
  return data as T;
}

/** L'aperçu de la voix de l'agent (WAV). */
export async function voicePreview(agentId: string, o: { provider?: string; voiceId?: string; text?: string } = {}): Promise<Blob> {
  const res = await fetch(`${meetingApiBase()}/voice-preview`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ agent_id: agentId, provider: o.provider, voice_id: o.voiceId, text: o.text }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: string };
    throw new Error(err.error || `erreur ${res.status}`);
  }
  return res.blob();
}

/** L'adresse WebSocket de la salle d'essai. */
export async function roomSocketUrl(meetingId: string, rate: number): Promise<string> {
  const base = meetingApiBase().replace(/^http/, "ws");
  return `${base}/room?m=${encodeURIComponent(meetingId)}&token=${encodeURIComponent(await accessToken())}&rate=${rate}`;
}

export function useMeetingServiceStatus() {
  return useQuery({
    queryKey: ["meeting_status"],
    queryFn: () => meetingApi<MeetingServiceStatus>("/status"),
    staleTime: 60_000,
    retry: false,
  });
}

/** Relire `keys` à chaque changement des tables suivies. */
function useLive(channel: string, tables: Array<{ table: string; filter: string }>, keys: unknown[][], enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let ch = supabase.channel(`${channel}-${Math.random().toString(36).slice(2)}`);
    for (const t of tables) {
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table: t.table, filter: t.filter }, () => {
        for (const k of keys) void qc.invalidateQueries({ queryKey: k });
      });
    }
    ch.subscribe();
    return () => { void supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, enabled]);
}

export function useAgentMeetings(agentId: string) {
  const key = ["agent_meetings", agentId];
  useLive(`agent-meetings-${agentId}`, [{ table: "agent_meetings", filter: `agent_id=eq.${agentId}` }], [key]);
  return useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_meetings").select("*")
        .eq("agent_id", agentId).order("scheduled_at", { ascending: false }).limit(100);
      if (error) throw new Error(error.message);
      return (data ?? []) as Meeting[];
    },
  });
}

export function useMeeting(meetingId: string) {
  const keys = {
    meeting: ["agent_meeting", meetingId],
    utterances: ["agent_meeting_utterances", meetingId],
    events: ["agent_meeting_events", meetingId],
    outputs: ["agent_meeting_outputs", meetingId],
    participants: ["agent_meeting_participants", meetingId],
  };
  const filter = `meeting_id=eq.${meetingId}`;
  useLive(`meeting-${meetingId}`, [
    { table: "agent_meetings", filter: `id=eq.${meetingId}` },
  ], [keys.meeting]);
  useLive(`meeting-u-${meetingId}`, [{ table: "agent_meeting_utterances", filter }], [keys.utterances]);
  useLive(`meeting-e-${meetingId}`, [{ table: "agent_meeting_events", filter }], [keys.events]);
  useLive(`meeting-o-${meetingId}`, [{ table: "agent_meeting_outputs", filter }], [keys.outputs]);
  useLive(`meeting-p-${meetingId}`, [{ table: "agent_meeting_participants", filter }], [keys.participants]);

  const meeting = useQuery({
    queryKey: keys.meeting,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_meetings").select("*").eq("id", meetingId).maybeSingle();
      if (error) throw new Error(error.message);
      return data as Meeting | null;
    },
  });
  const live = !!meeting.data && LIVE.has(meeting.data.status);
  // Filet du direct : pendant la réunion, on relit aussi toutes les 4 s.
  const refetchInterval = live ? 4000 : false;
  const utterances = useQuery({
    queryKey: keys.utterances,
    refetchInterval,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_meeting_utterances")
        .select("id, kind, speaker_name, by_agent, text, interrupted, created_at")
        .eq("meeting_id", meetingId).order("created_at", { ascending: true }).limit(2000);
      if (error) throw new Error(error.message);
      return (data ?? []) as MeetingUtterance[];
    },
  });
  const events = useQuery({
    queryKey: keys.events,
    refetchInterval,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_meeting_events")
        .select("id, kind, reason, detail, latency_ms, created_at")
        .eq("meeting_id", meetingId).order("created_at", { ascending: false }).limit(200);
      if (error) throw new Error(error.message);
      return (data ?? []) as MeetingEvent[];
    },
  });
  const outputs = useQuery({
    queryKey: keys.outputs,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_meeting_outputs")
        .select("id, kind, text, owner_name, due_hint, issue_id, status")
        .eq("meeting_id", meetingId).order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []) as MeetingOutput[];
    },
  });
  const participants = useQuery({
    queryKey: keys.participants,
    refetchInterval,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_meeting_participants")
        .select("id, display_name, is_host, is_agent, left_at").eq("meeting_id", meetingId);
      if (error) throw new Error(error.message);
      return (data ?? []) as MeetingParticipant[];
    },
  });
  return { meeting, utterances, events, outputs, participants, live };
}

/** Les réglages « Réunions » d'un agent (internal_agents.meeting_settings). */
export interface MeetingSettingsValue {
  voice_provider?: "elevenlabs" | "deepgram";
  voice_id?: string;
  language?: string;
  speaking_mode?: SpeakingMode;
  aliases?: string[];
  max_turn_seconds?: number;
  proactive_per_10min?: number;
  max_minutes?: number;
  announce?: string;
  prepare?: boolean;
  calendar_ics_url?: string;
  auto_join?: "off" | "mentioned" | "all";
  auto_file_actions?: boolean;
  retention_days?: number;
  multilingual?: boolean;
}

export const when = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  : "–");
