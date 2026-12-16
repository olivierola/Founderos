// /meeting/v1 : l'API des réunions, pour l'application (JWT de la personne,
// accès à l'agent vérifié) et pour Attendee (jeton de la réunion + signature).
//
//   GET  /status                          ce qui est prêt : écoute, voix, transports
//   GET  /voices                          les voix ElevenLabs du compte
//   POST /voice-preview                   {agent_id, text?, provider?, voice_id?} → audio/wav
//   POST /meetings                        {agent_id, meeting_url? | test_room, title?, scheduled_at?,
//                                          speaking_mode?, transport?, confidentiality?}
//   POST /meetings/:id/control            {action: leave|cancel|mute|unmute|mode|whisper|say|chat, text?, mode?}
//   POST /meetings/:id/outputs/:outputId  {action: file|dismiss} : une action du compte rendu
//   POST /calendar/check                  {agent_id, ics_url?} : les réunions que l'agenda donnerait
//   POST /attendee/webhook?m=&t=          les événements d'un bot Attendee

import express, { Router, type NextFunction, type Request, type Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "../edge/_shared/supabase-admin.ts";
import { safeFetch } from "../edge/_shared/ssrf.ts";
import { harnessRuntime } from "../harness/runtime.ts";
import { canAccessAgent, userFromToken } from "./access.ts";
import { fileAction } from "./after.ts";
import { concat, wav } from "./audio.ts";
import { meetingsBetween, parseIcs } from "./calendar.ts";
import { checkMeetingToken, MeetingError, meetingManager } from "./manager.ts";
import { meetingLinkIn, meetingSettingsOf } from "./settings.ts";
import { attendeeConfigured, verifyAttendeeSignature } from "./transport/attendee.ts";
import type { MeetingRow, SpeakingMode, TransportKind } from "./types.ts";
import { sttConfigured } from "./voice/stt.ts";
import { listDeepgramVoices, listElevenLabsVoices, synthesize, ttsConfigured, usableProvider } from "./voice/tts.ts";

type Admin = SupabaseClient;

const admin = (): Admin => createServiceClient() as unknown as Admin;

async function browserAvailable(): Promise<boolean> {
  try { await import("playwright-core"); return true; } catch { return false; }
}

function fail(res: Response, err: unknown) {
  if (err instanceof MeetingError) return res.status(err.status).json({ error: err.message });
  const msg = err instanceof Error ? err.message : String(err);
  console.error("[meeting] requête :", msg);
  return res.status(500).json({ error: msg });
}

/** La personne connectée (JWT dans Authorization). */
async function auth(req: Request, res: Response, next: NextFunction) {
  const token = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const user = await userFromToken(admin(), token);
  if (!user) return res.status(401).json({ error: "session invalide" });
  res.locals.user = user;
  next();
}

const userId = (res: Response) => (res.locals.user as { id: string }).id;

async function requireAgent(res: Response, agentId: unknown): Promise<string> {
  const id = String(agentId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new MeetingError(400, "agent_id requis");
  if (!await canAccessAgent(admin(), userId(res), id)) throw new MeetingError(403, "pas d'accès à cet agent");
  return id;
}

async function requireMeeting(res: Response, meetingId: string): Promise<MeetingRow> {
  const { data } = await admin().from("agent_meetings").select("*").eq("id", meetingId).maybeSingle();
  if (!data) throw new MeetingError(404, "réunion introuvable");
  await requireAgent(res, (data as MeetingRow).agent_id);
  return data as MeetingRow;
}

function manager() {
  const m = meetingManager();
  if (!m) throw new MeetingError(503, "le service des réunions n'est pas démarré");
  return m;
}

export function meetingRouter(): Router {
  const r = Router();
  r.use(express.json({ limit: "1mb" }));

  // ── Attendee : jeton de la réunion, puis signature du projet si elle est configurée ──
  r.post("/attendee/webhook", (req, res) => {
    const m = String(req.query.m ?? "");
    if (!checkMeetingToken(m, String(req.query.t ?? ""))) return res.status(401).json({ error: "jeton invalide" });
    const secret = process.env.ATTENDEE_WEBHOOK_SECRET ?? "";
    if (secret && !verifyAttendeeSignature(req.body, String(req.headers["x-webhook-signature"] ?? ""), secret)) {
      return res.status(401).json({ error: "signature invalide" });
    }
    meetingManager()?.attendeeWebhook(m, req.body ?? {});
    res.json({ ok: true });
  });

  r.get("/status", auth, async (_req, res) => {
    res.json({
      stt: sttConfigured(),
      voice: { elevenlabs: ttsConfigured("elevenlabs"), deepgram: ttsConfigured("deepgram") },
      transports: { browser: await browserAvailable(), attendee: attendeeConfigured(), web: true },
      default_transport: attendeeConfigured() && process.env.MEETING_TRANSPORT === "attendee" ? "attendee" : "browser",
      harness: !!harnessRuntime(),
      running: !!meetingManager(),
    });
  });

  r.get("/voices", auth, async (_req, res) => {
    // Un fournisseur en panne ne prive pas l'autre de sa liste.
    const [elevenlabs, deepgram] = await Promise.all([
      listElevenLabsVoices().catch(() => []),
      listDeepgramVoices().catch(() => []),
    ]);
    res.json({ elevenlabs, deepgram });
  });

  r.post("/voice-preview", auth, async (req, res) => {
    try {
      const agentId = await requireAgent(res, req.body?.agent_id);
      const { data: agent } = await admin().from("internal_agents").select("name, meeting_settings").eq("id", agentId).maybeSingle();
      const settings = meetingSettingsOf((agent as { meeting_settings?: unknown } | null)?.meeting_settings);
      const wanted = req.body?.provider === "elevenlabs" || req.body?.provider === "deepgram" ? req.body.provider : settings.voiceProvider;
      const provider = usableProvider(wanted);
      if (!provider) throw new MeetingError(400, "aucune voix configurée (ELEVENLABS_API_KEY ou DEEPGRAM_API_KEY)");
      const name = String((agent as { name?: string } | null)?.name ?? "l'agent");
      const text = String(req.body?.text ?? "").trim().slice(0, 300) || `Bonjour, je suis ${name}. Voici ma voix en réunion.`;
      const parts: Int16Array[] = [];
      for await (const pcm of synthesize({ text, provider, voiceId: String(req.body?.voice_id ?? settings.voiceId), language: settings.language })) parts.push(pcm);
      res.type("audio/wav").send(wav(concat(parts)));
    } catch (err) {
      fail(res, err);
    }
  });

  r.post("/meetings", auth, async (req, res) => {
    try {
      const b = req.body ?? {};
      const agentId = await requireAgent(res, b.agent_id);
      const meeting = await manager().create({
        agentId,
        userId: userId(res),
        url: typeof b.meeting_url === "string" ? b.meeting_url : null,
        title: typeof b.title === "string" ? b.title : null,
        scheduledAt: typeof b.scheduled_at === "string" && b.scheduled_at ? b.scheduled_at : null,
        speakingMode: ["observer", "on_demand", "participant"].includes(b.speaking_mode) ? b.speaking_mode as SpeakingMode : null,
        transport: ["browser", "attendee"].includes(b.transport) ? b.transport as TransportKind : null,
        testRoom: b.test_room === true,
        confidentiality: b.confidentiality === "external" ? "external" : null,
      });
      res.status(201).json({ meeting });
    } catch (err) {
      fail(res, err);
    }
  });

  r.post("/meetings/:id/control", auth, async (req, res) => {
    try {
      await requireMeeting(res, String(req.params.id));
      const out = await manager().control(String(req.params.id), String(req.body?.action ?? ""), {
        text: typeof req.body?.text === "string" ? req.body.text : undefined,
        mode: typeof req.body?.mode === "string" ? req.body.mode : undefined,
        userId: userId(res),
      });
      res.json(out);
    } catch (err) {
      fail(res, err);
    }
  });

  r.post("/meetings/:id/outputs/:outputId", auth, async (req, res) => {
    try {
      const meeting = await requireMeeting(res, String(req.params.id));
      const db = admin();
      const { data: out } = await db.from("agent_meeting_outputs").select("id, kind, text, owner_name, due_hint, status")
        .eq("id", String(req.params.outputId)).eq("meeting_id", meeting.id).maybeSingle();
      if (!out) throw new MeetingError(404, "élément du compte rendu introuvable");
      const o = out as { id: string; kind: string; text: string; owner_name: string | null; due_hint: string | null; status: string };
      if (req.body?.action === "dismiss") {
        await db.from("agent_meeting_outputs").update({ status: "dismissed" }).eq("id", o.id);
        return res.json({ ok: true, status: "dismissed" });
      }
      if (req.body?.action !== "file") throw new MeetingError(400, "action inconnue (file, dismiss)");
      if (o.kind !== "action") throw new MeetingError(400, "seule une action se classe dans le suivi");
      if (o.status === "filed") return res.json({ ok: true, status: "filed" });
      const { data: agent } = await db.from("internal_agents").select("id, name, workspace_id, project_id, service_dashboard_id, avatar_url").eq("id", meeting.agent_id).maybeSingle();
      if (!agent) throw new MeetingError(404, "agent introuvable");
      const filed = await fileAction(db, agent as never, { ...meeting, invited_by: meeting.invited_by ?? userId(res) }, o);
      if (!filed.issueId) throw new MeetingError(409, filed.message);
      await db.from("agent_meeting_outputs").update({ status: "filed", issue_id: filed.issueId }).eq("id", o.id);
      res.json({ ok: true, status: "filed", issue_id: filed.issueId, message: filed.message });
    } catch (err) {
      fail(res, err);
    }
  });

  r.post("/calendar/check", auth, async (req, res) => {
    try {
      const agentId = await requireAgent(res, req.body?.agent_id);
      const { data: agent } = await admin().from("internal_agents").select("meeting_settings").eq("id", agentId).maybeSingle();
      const url = String(req.body?.ics_url ?? meetingSettingsOf((agent as { meeting_settings?: unknown } | null)?.meeting_settings).calendarIcsUrl).trim();
      if (!/^https:\/\//i.test(url)) throw new MeetingError(400, "adresse iCalendar https requise");
      const r2 = await safeFetch(url, { headers: { Accept: "text/calendar" } });
      if (!r2.ok) throw new MeetingError(400, `l'agenda répond ${r2.status}`);
      const text = await r2.text();
      if (!/BEGIN:VCALENDAR/.test(text)) throw new MeetingError(400, "ce n'est pas un agenda iCalendar");
      const now = Date.now();
      const items = meetingsBetween(parseIcs(text), new Date(now), new Date(now + 7 * 86_400_000)).map((m) => {
        const link = meetingLinkIn(m.text);
        return { title: m.title, start: m.start.toISOString(), platform: link?.platform ?? null, has_link: !!link };
      });
      res.json({ ok: true, events: items.slice(0, 50) });
    } catch (err) {
      fail(res, err);
    }
  });

  return r;
}
