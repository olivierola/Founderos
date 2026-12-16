// Le chef d'orchestre des réunions, dans le processus du backend :
//   · créer une réunion (lien collé, salle d'essai, canal, agenda) ;
//   · lancer sa session à l'heure, avec le bon transport ;
//   · préparer l'agent 10 minutes avant (le harnais lit sa base) ;
//   · lire les agendas des agents (toutes les 5 minutes) ;
//   · transmettre les commandes de l'application et les webhooks d'Attendee ;
//   · au redémarrage, dire que les réunions en cours ont été interrompues.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertCredits } from "../edge/_shared/metering.ts";
import { safeFetch } from "../edge/_shared/ssrf.ts";
import { loadAgentProfile } from "../harness/agent-profile.ts";
import { quiet } from "../harness/quiet.ts";
import { harnessRuntime } from "../harness/runtime.ts";
import { afterMeeting, normalizeReport, type MeetingAgent } from "./after.ts";
import { meetingWorker, type MeetingWorker } from "./background.ts";
import { externalAttendees, meetingsBetween, parseIcs } from "./calendar.ts";
import { completeChat, firstJson, streamChat, targetFor } from "./llm.ts";
import { NOTES_SYSTEM, notesUser, REPORT_SYSTEM, reportUser } from "./prompts.ts";
import { MeetingSession } from "./session.ts";
import { meetingLinkIn, meetingSettingsOf, normalizeMeetingUrl, platformOf, type MeetingSettings } from "./settings.ts";
import { supabaseMeetingStore } from "./store.ts";
import { fold, namesOf } from "./text.ts";
import { AttendeeTransport, attendeeConfigured } from "./transport/attendee.ts";
import { BrowserBotTransport, browserBotSupports } from "./transport/browser/bot.ts";
import type { MeetingTransport } from "./transport/types.ts";
import { WebRoomTransport } from "./transport/web.ts";
import { FINAL_STATUSES, LIVE_STATUSES, type MeetingRow, type SpeakingMode, type TransportKind } from "./types.ts";
import { deepgramStt, sttConfigured } from "./voice/stt.ts";
import { synthesize, usableProvider } from "./voice/tts.ts";

const W = "meeting/manager";
const TICK_MS = 20_000;
const CALENDAR_MS = 5 * 60_000;
const PURGE_MS = 60 * 60_000;
const PREPARE_BEFORE_MS = 12 * 60_000;
/** Une réunion prévue qui n'a pas démarré dans ce délai est manquée. */
const MISSED_AFTER_MS = 15 * 60_000;

export class MeetingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ── Le jeton d'une réunion (webhooks et audio d'Attendee) ───────────────────

function tokenSecret(): string {
  return process.env.MEETING_TOKEN_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.JWT_SECRET || "founderos-meeting";
}

export function meetingToken(meetingId: string): string {
  return createHmac("sha256", tokenSecret()).update(`meeting:${meetingId}`).digest("base64url").slice(0, 32);
}

export function checkMeetingToken(meetingId: string, token: string): boolean {
  const a = Buffer.from(meetingToken(meetingId));
  const b = Buffer.from(String(token ?? ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Création ────────────────────────────────────────────────────────────────

export interface CreateMeeting {
  agentId: string;
  userId: string | null;
  url?: string | null;
  title?: string | null;
  scheduledAt?: string | null;
  speakingMode?: SpeakingMode | null;
  transport?: TransportKind | null;
  testRoom?: boolean;
  confidentiality?: "internal" | "external" | null;
  channel?: { id: string; ref: string; thread: string | null } | null;
  externalEventUid?: string | null;
}

interface AgentForMeeting extends MeetingAgent {
  persona: string | null;
  soul: string | null;
  preferences: string | null;
  meeting_enabled: boolean;
  meeting_settings: unknown;
  created_by: string | null;
}

const AGENT_COLS = "id, name, persona, soul, preferences, meeting_enabled, meeting_settings, service_dashboard_id, avatar_url, workspace_id, project_id, created_by";

/** Le transport par défaut d'une plateforme : notre bot, ou Attendee si l'installation le préfère. */
export function chooseTransport(platform: MeetingRow["platform"], requested?: TransportKind | null): TransportKind {
  if (platform === "web") return "web";
  const attendee = attendeeConfigured();
  if (requested === "attendee") {
    if (!attendee) throw new MeetingError(400, "Attendee n'est pas configuré (ATTENDEE_URL, ATTENDEE_API_KEY, MEETING_PUBLIC_URL)");
    return "attendee";
  }
  if (requested !== "browser" && attendee && process.env.MEETING_TRANSPORT === "attendee") return "attendee";
  if (browserBotSupports(platform)) return "browser";
  if (attendee) return "attendee";
  throw new MeetingError(400, `notre bot ne sait pas encore rejoindre ${platform} : configurez Attendee pour cette plateforme`);
}

export class MeetingManager {
  readonly sessions = new Map<string, MeetingSession>();
  private workers = new Map<string, MeetingWorker>();
  private preparing = new Set<string>();
  private starting = new Set<string>();
  private timers: NodeJS.Timeout[] = [];

  constructor(private admin: SupabaseClient) {}

  private async agent(agentId: string): Promise<AgentForMeeting> {
    const { data } = await this.admin.from("internal_agents").select(AGENT_COLS).eq("id", agentId).maybeSingle();
    if (!data) throw new MeetingError(404, "agent introuvable");
    return data as AgentForMeeting;
  }

  private async meeting(id: string): Promise<MeetingRow> {
    const { data } = await this.admin.from("agent_meetings").select("*").eq("id", id).maybeSingle();
    if (!data) throw new MeetingError(404, "réunion introuvable");
    return data as MeetingRow;
  }

  private async principalName(userId: string | null): Promise<string> {
    if (!userId) return "la personne qui t'a invité";
    const { data } = await this.admin.from("profiles").select("full_name").eq("id", userId).maybeSingle();
    return String((data as { full_name?: string } | null)?.full_name ?? "").trim() || "la personne qui t'a invité";
  }

  async create(input: CreateMeeting): Promise<MeetingRow> {
    const agent = await this.agent(input.agentId);
    if (!agent.meeting_enabled) throw new MeetingError(409, "la fonction Réunions n'est pas activée pour cet agent");
    const settings = meetingSettingsOf(agent.meeting_settings);
    let platform: MeetingRow["platform"] = "web";
    let url: string | null = null;
    if (!input.testRoom) {
      url = normalizeMeetingUrl(input.url);
      if (!url) throw new MeetingError(400, "lien de réunion invalide (https://…)");
      platform = platformOf(url);
      if (platform === "other") throw new MeetingError(400, "lien non reconnu : Teams, Google Meet, Zoom ou Webex");
    }
    const transport = chooseTransport(platform, input.transport ?? null);
    const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : new Date();
    if (Number.isNaN(scheduledAt.getTime())) throw new MeetingError(400, "date de réunion invalide");
    const { data, error } = await this.admin.from("agent_meetings").insert({
      agent_id: agent.id, workspace_id: agent.workspace_id, project_id: agent.project_id,
      platform, meeting_url: url, transport,
      title: (input.title ?? "").trim().slice(0, 200) || (input.testRoom ? "Salle d'essai" : null),
      scheduled_at: scheduledAt.toISOString(),
      speaking_mode: input.speakingMode ?? settings.speakingMode,
      confidentiality: input.confidentiality ?? "internal",
      invited_by: input.userId ?? agent.created_by,
      channel_id: input.channel?.id ?? null,
      external_channel_ref: input.channel?.ref ?? null,
      external_thread_ref: input.channel?.thread ?? null,
      external_event_uid: input.externalEventUid ?? null,
    }).select("*").single();
    if (error || !data) throw new MeetingError(500, `réunion non créée : ${error?.message ?? "inconnu"}`);
    const row = data as MeetingRow;
    if (scheduledAt.getTime() - Date.now() <= 60_000) void this.start(row.id).catch(quiet(W));
    return row;
  }

  private fail(id: string, why: string) {
    return this.admin.from("agent_meetings").update({ status: "failed", error: why.slice(0, 500), ended_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
  }

  private workerFor(meeting: MeetingRow, principal: string): MeetingWorker {
    let w = this.workers.get(meeting.id);
    if (!w) { w = meetingWorker(this.admin, meeting, principal); this.workers.set(meeting.id, w); }
    return w;
  }

  private buildTransport(meeting: MeetingRow, botName: string): MeetingTransport {
    if (meeting.transport === "web") return new WebRoomTransport(botName);
    if (meeting.transport === "attendee") {
      return new AttendeeTransport({ meetingId: meeting.id, meetingUrl: meeting.meeting_url ?? "", botName, token: meetingToken(meeting.id) });
    }
    return new BrowserBotTransport({ meetingId: meeting.id, url: meeting.meeting_url ?? "", platform: meeting.platform, botName });
  }

  /** Lancer la session d'une réunion prévue. */
  async start(id: string): Promise<void> {
    if (this.sessions.has(id) || this.starting.has(id)) return;
    this.starting.add(id);
    try {
      const meeting = await this.meeting(id);
      if (meeting.status !== "scheduled") return;
      if (!sttConfigured()) { await this.fail(id, "DEEPGRAM_API_KEY manquante : l'agent ne peut pas entendre"); return; }
      const quota = await assertCredits(meeting.workspace_id).catch(() => null);
      if (quota && !quota.allowed) { await this.fail(id, quota.reason || "crédits épuisés"); return; }
      const agent = await this.agent(meeting.agent_id);
      if (!agent.meeting_enabled) { await this.fail(id, "la fonction Réunions a été désactivée pour cet agent"); return; }
      const settings = meetingSettingsOf(agent.meeting_settings);
      const profile = await loadAgentProfile(this.admin, agent.id);
      const principal = await this.principalName(meeting.invited_by);
      const worker = this.workerFor(meeting, principal);
      const store = supabaseMeetingStore(this.admin);
      const reflexTarget = targetFor(profile, "reflex", id);
      const notesTarget = targetFor(profile, "notes", id);
      const reportTarget = targetFor(profile, "report", id);
      const botName = `${agent.name} (IA)`;
      const session = new MeetingSession({
        meeting,
        agent: { id: agent.id, name: agent.name, persona: agent.persona, soul: agent.soul, preferences: agent.preferences },
        settings,
        voice: usableProvider(settings.voiceProvider),
        principalName: principal,
      }, {
        store,
        stt: deepgramStt,
        tts: synthesize,
        reflex: (messages, signal) => streamChat(reflexTarget, messages, { maxTokens: 300, temperature: 0.5, signal }, "reflex"),
        updateNotes: (prev, transcript) => completeChat(notesTarget, [
          { role: "system", content: NOTES_SYSTEM }, { role: "user", content: notesUser(prev, transcript) },
        ], { maxTokens: 600, temperature: 0.2 }, "notes"),
        report: async (title, transcript, live) => normalizeReport(firstJson(await completeChat(reportTarget, [
          { role: "system", content: REPORT_SYSTEM }, { role: "user", content: reportUser(title, transcript, live) },
        ], { maxTokens: 2000, temperature: 0.2 }, "report"))),
        delegate: (task, asker) => worker.delegate(task, asker),
        afterMeeting: (report) => afterMeeting(this.admin, { agent, meeting, report, autoFileActions: settings.autoFileActions }),
      }, this.buildTransport(meeting, botName));
      session.onDone = () => { this.sessions.delete(id); this.workers.delete(id); };
      this.sessions.set(id, session);
      // La préparation n'est pas encore faite : elle part en même temps que l'entrée.
      if (settings.prepare && !meeting.brief && harnessRuntime()) void this.prepare(meeting, principal, session);
      await session.start();
    } catch (err) {
      quiet(W)(err);
      await this.fail(id, err instanceof Error ? err.message : String(err));
    } finally {
      this.starting.delete(id);
    }
  }

  /** La fiche de préparation (harnais, lecture seule). */
  private async prepare(meeting: MeetingRow, principal: string, session?: MeetingSession) {
    if (this.preparing.has(meeting.id)) return;
    this.preparing.add(meeting.id);
    try {
      const brief = (await this.workerFor(meeting, principal).brief()).slice(0, 4000);
      if (!brief) return;
      meeting.brief = brief;
      const live = session ?? this.sessions.get(meeting.id);
      if (live) live.brief = brief;
      await this.admin.from("agent_meetings").update({ brief, updated_at: new Date().toISOString() }).eq("id", meeting.id);
    } catch (err) {
      quiet(W)(err);
    } finally {
      this.preparing.delete(meeting.id);
    }
  }

  // ── Les commandes de l'application ────────────────────────────────────────

  async control(id: string, action: string, o: { text?: string; mode?: string; userId?: string | null } = {}): Promise<{ ok: true; live: boolean }> {
    const session = this.sessions.get(id);
    if (!session) {
      const meeting = await this.meeting(id);
      if ((action === "leave" || action === "cancel") && meeting.status === "scheduled") {
        await this.admin.from("agent_meetings").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", id);
        return { ok: true, live: false };
      }
      if (action === "leave" && !FINAL_STATUSES.has(meeting.status)) {
        // Une session perdue (redémarrage) : on clôt la ligne.
        await this.fail(id, "session introuvable dans ce processus");
        return { ok: true, live: false };
      }
      throw new MeetingError(409, "l'agent n'est pas dans cette réunion en ce moment");
    }
    const text = String(o.text ?? "").trim();
    switch (action) {
      case "leave": await session.leave("arrêté depuis l'application"); break;
      case "mute": session.setMuted(true); break;
      case "unmute": session.setMuted(false); break;
      case "mode":
        if (!["observer", "on_demand", "participant"].includes(String(o.mode))) throw new MeetingError(400, "mode inconnu");
        session.setMode(o.mode as SpeakingMode);
        break;
      case "whisper":
        if (!text) throw new MeetingError(400, "consigne vide");
        session.whisper(text, await this.principalName(o.userId ?? null));
        break;
      case "say":
        if (!text) throw new MeetingError(400, "texte vide");
        if (session.canSpeak()) session.speakText(text, "demandé depuis l'application", Date.now());
        else await session.writeChat(text);
        break;
      case "chat":
        if (!text) throw new MeetingError(400, "message vide");
        await session.writeChat(text);
        break;
      default:
        throw new MeetingError(400, `commande inconnue : ${action}`);
    }
    return { ok: true, live: true };
  }

  /** Un webhook d'Attendee (jeton et signature déjà vérifiés). */
  attendeeWebhook(id: string, body: { trigger?: string; data?: Record<string, unknown> }) {
    const t = this.sessions.get(id)?.transport;
    if (t instanceof AttendeeTransport) t.onWebhook(body);
  }

  attendeeTransport(id: string): AttendeeTransport | null {
    const t = this.sessions.get(id)?.transport;
    return t instanceof AttendeeTransport ? t : null;
  }

  roomTransport(id: string): WebRoomTransport | null {
    const t = this.sessions.get(id)?.transport;
    return t instanceof WebRoomTransport ? t : null;
  }

  // ── Les tâches de fond ────────────────────────────────────────────────────

  /** Au démarrage : une réunion « en cours » sans session ici a été coupée. */
  async recover(): Promise<number> {
    const { data } = await this.admin.from("agent_meetings").update({
      status: "failed", error: "interrompue par un redémarrage du backend", ended_at: new Date().toISOString(),
    }).in("status", [...LIVE_STATUSES]).select("id");
    return (data ?? []).length;
  }

  async tick(): Promise<void> {
    const now = Date.now();
    const { data } = await this.admin.from("agent_meetings").select("*")
      .eq("status", "scheduled").lte("scheduled_at", new Date(now + PREPARE_BEFORE_MS).toISOString()).limit(50);
    for (const m of (data ?? []) as MeetingRow[]) {
      const at = new Date(m.scheduled_at ?? now).getTime();
      if (at < now - MISSED_AFTER_MS) { await this.fail(m.id, "réunion manquée : le backend ne tournait pas à l'heure prévue"); continue; }
      if (at <= now + 30_000) { void this.start(m.id); continue; }
      if (!m.brief && !this.preparing.has(m.id) && harnessRuntime()) {
        const agent = await this.agent(m.agent_id).catch(() => null);
        if (agent && meetingSettingsOf(agent.meeting_settings).prepare) void this.prepare(m, await this.principalName(m.invited_by));
      }
    }
  }

  /** Les agendas : inscrire les réunions des prochaines 24 h, retirer celles annulées. */
  async syncCalendars(): Promise<number> {
    const { data } = await this.admin.from("internal_agents").select(AGENT_COLS).eq("meeting_enabled", true).eq("is_archived", false);
    let added = 0;
    for (const agent of (data ?? []) as AgentForMeeting[]) {
      const s = meetingSettingsOf(agent.meeting_settings);
      if (!s.calendarIcsUrl || s.autoJoin === "off") continue;
      added += await this.syncCalendar(agent, s).catch((e) => { quiet(W)(e); return 0; });
    }
    return added;
  }

  async syncCalendar(agent: AgentForMeeting, s: MeetingSettings, icsText?: string): Promise<number> {
    let text = icsText;
    if (text === undefined) {
      const res = await safeFetch(s.calendarIcsUrl, { headers: { Accept: "text/calendar" } });
      if (!res.ok) throw new Error(`agenda de ${agent.name} : ${res.status}`);
      text = await res.text();
    }
    const now = Date.now();
    const from = new Date(now - 5 * 60_000);
    const to = new Date(now + 24 * 3_600_000);
    const names = namesOf(agent.name, s.aliases);
    const members = await this.memberEmails(agent.workspace_id);
    const seen = new Set<string>();
    let added = 0;
    for (const m of meetingsBetween(parseIcs(text), from, to)) {
      const link = meetingLinkIn(m.text);
      if (!link) continue;
      if (s.autoJoin === "mentioned" && !names.some((n) => ` ${fold(m.text)} `.includes(` ${n} `))) continue;
      seen.add(`${m.uid}|${m.start.toISOString()}`);
      let transport: TransportKind;
      try { transport = chooseTransport(link.platform); } catch { continue; }
      // Un invité hors de l'organisation : l'agent s'y restreint d'office.
      const external = externalAttendees(m.attendees, members).length > 0;
      const { error } = await this.admin.from("agent_meetings").insert({
        agent_id: agent.id, workspace_id: agent.workspace_id, project_id: agent.project_id,
        platform: link.platform, meeting_url: link.url, transport, title: m.title.slice(0, 200),
        scheduled_at: m.start.toISOString(), external_event_uid: m.uid,
        speaking_mode: s.speakingMode, invited_by: agent.created_by,
        confidentiality: external ? "external" : "internal",
      });
      if (!error) added++;
    }
    // Les réunions retirées ou annulées de l'agenda ne sont plus attendues.
    const { data: planned } = await this.admin.from("agent_meetings").select("id, external_event_uid, scheduled_at")
      .eq("agent_id", agent.id).eq("status", "scheduled").not("external_event_uid", "is", null)
      .gte("scheduled_at", from.toISOString()).lte("scheduled_at", to.toISOString());
    for (const p of (planned ?? []) as Array<{ id: string; external_event_uid: string; scheduled_at: string }>) {
      if (!seen.has(`${p.external_event_uid}|${new Date(p.scheduled_at).toISOString()}`)) {
        await this.admin.from("agent_meetings").update({ status: "cancelled", error: "retirée de l'agenda", updated_at: new Date().toISOString() }).eq("id", p.id);
      }
    }
    return added;
  }

  /** Les e-mails des membres de l'espace (backend seulement, 0331). */
  private async memberEmails(workspaceId: string): Promise<string[]> {
    const { data, error } = await this.admin.rpc("workspace_member_emails", { p_workspace: workspaceId });
    if (error || !Array.isArray(data)) return [];
    // La couche REST locale rend parfois chaque valeur sous forme d'objet.
    return (data as unknown[]).map((v) => String(v && typeof v === "object" ? Object.values(v as Record<string, unknown>)[0] : v)).filter((e) => e.includes("@"));
  }

  /**
   * La durée de conservation (retention_days > 0) : passé ce délai après la
   * fin, la transcription s'efface, avec les traces de décision qui la citent
   * (« s'est tu » et « interrompu » gardent ce qu'il a entendu). Le compte
   * rendu, les décisions et les actions restent.
   */
  async purgeTranscripts(): Promise<number> {
    const { data } = await this.admin.from("internal_agents").select("id, meeting_settings").eq("meeting_enabled", true);
    let purged = 0;
    for (const a of (data ?? []) as Array<{ id: string; meeting_settings: unknown }>) {
      const days = meetingSettingsOf(a.meeting_settings).retentionDays;
      if (!days) continue;
      const before = new Date(Date.now() - days * 86_400_000).toISOString();
      const { data: due } = await this.admin.from("agent_meetings").select("id")
        .eq("agent_id", a.id).in("status", [...FINAL_STATUSES]).is("transcript_purged_at", null)
        .lt("ended_at", before).limit(200);
      for (const m of (due ?? []) as Array<{ id: string }>) {
        await this.admin.from("agent_meeting_utterances").delete().eq("meeting_id", m.id);
        await this.admin.from("agent_meeting_events").delete().eq("meeting_id", m.id).in("kind", ["silent", "interrupted", "fact_ready", "delegated"]);
        await this.admin.from("agent_meetings").update({ transcript_purged_at: new Date().toISOString(), live_summary: null, brief: null }).eq("id", m.id);
        purged++;
      }
    }
    return purged;
  }

  startLoops() {
    const every = (ms: number, fn: () => Promise<unknown>) => {
      const t = setInterval(() => void fn().catch(quiet(W)), ms);
      t.unref?.();
      this.timers.push(t);
    };
    every(TICK_MS, () => this.tick());
    every(CALENDAR_MS, () => this.syncCalendars());
    every(PURGE_MS, () => this.purgeTranscripts());
  }

  async stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    await Promise.all([...this.sessions.values()].map((s) => s.leave("arrêt du backend").catch(() => {})));
  }
}

let current: MeetingManager | null = null;

export function meetingManager(): MeetingManager | null {
  return current;
}

/** Au démarrage du backend : reprise, boucles. */
export async function startMeetings(admin: SupabaseClient): Promise<MeetingManager> {
  current = new MeetingManager(admin);
  const lost = await current.recover().catch((e) => { quiet(W)(e); return 0; });
  if (lost) console.warn(`[meeting] ${lost} réunion(s) interrompue(s) par le redémarrage`);
  current.startLoops();
  return current;
}

export async function stopMeetings(): Promise<void> {
  await current?.stop();
  current = null;
}

/** Pour les tests : un gestionnaire sans boucles. */
export function setMeetingManager(m: MeetingManager | null) {
  current = m;
}
