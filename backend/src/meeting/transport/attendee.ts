// Attendee auto-hébergé (github.com/attendee-labs/attendee, licence Elastic
// 2.0 : gratuit chez soi, interdit de le revendre comme service hébergé).
// Option pour qui préfère ses parcours d'entrée maintenus (Zoom par le SDK
// officiel, Teams, Meet, Webex) à notre bot navigateur.
//
//   ATTENDEE_URL           l'API, ex. http://localhost:8001
//   ATTENDEE_API_KEY       la clé (en-tête « Authorization: Token … »)
//   ATTENDEE_WEBHOOK_SECRET  le secret des webhooks du projet (base64)
//   MEETING_PUBLIC_URL     l'adresse HTTPS de ce backend vue par Attendee
//                          (webhooks en https://, audio en wss:// : ngrok en local)
//
// Le contrat (docs du dépôt Attendee, novembre 2026) :
//   POST /api/v1/bots {meeting_url, bot_name, websocket_settings.audio {url, sample_rate},
//                      webhooks [{url, triggers}], recording_settings {format}}
//   POST /api/v1/bots/{id}/send_chat_message {message, to}
//   POST /api/v1/bots/{id}/leave
//   WebSocket : il envoie {trigger:"realtime_audio.mixed", data:{chunk(base64 PCM16), sample_rate}}
//               on renvoie {trigger:"realtime_audio.bot_output", data:{chunk, sample_rate}}
//   Webhooks signés : X-Webhook-Signature = base64(HMAC-SHA256(secret décodé, JSON canonique))

import { createHmac, timingSafeEqual } from "node:crypto";
import WebSocket from "ws";
import { bufferToInt16, int16ToBuffer, RATE, resample } from "../audio.ts";
import type { MeetingTransport, TransportHandlers, TransportState } from "./types.ts";

export function attendeeConfigured(): boolean {
  return !!(process.env.ATTENDEE_URL && process.env.ATTENDEE_API_KEY && process.env.MEETING_PUBLIC_URL);
}

/** Le JSON canonique d'Attendee : clés triées à toute profondeur, sans espaces. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** La signature d'un webhook est-elle celle du secret du projet ? */
export function verifyAttendeeSignature(payload: unknown, signature: string | undefined, secretB64: string): boolean {
  if (!signature || !secretB64) return false;
  const expected = createHmac("sha256", Buffer.from(secretB64, "base64")).update(canonicalJson(payload), "utf8").digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Les états d'un bot Attendee → ceux d'une réunion. */
export function attendeeState(state: string): TransportState | null {
  const s = state.toLowerCase();
  if (s.includes("waiting_room")) return "waiting_room";
  if (s.startsWith("joined")) return "in_call";
  if (s === "joining" || s === "ready" || s === "staged" || s === "scheduled") return "joining";
  if (s === "leaving") return "leaving";
  if (s === "ended" || s === "post_processing" || s === "data_deleted") return "ended";
  if (s === "fatal_error") return "failed";
  return null;
}

export class AttendeeTransport implements MeetingTransport {
  readonly kind = "attendee" as const;
  readonly separateStreams = false;
  ref: string | null = null;
  private h: TransportHandlers | null = null;
  private audio: WebSocket | null = null;

  constructor(private o: { meetingId: string; meetingUrl: string; botName: string; token: string }) {}

  private base() { return String(process.env.ATTENDEE_URL ?? "").replace(/\/+$/, ""); }
  private headers() { return { Authorization: `Token ${process.env.ATTENDEE_API_KEY ?? ""}`, "Content-Type": "application/json" }; }

  private async call(path: string, body?: unknown): Promise<Record<string, unknown>> {
    const res = await fetch(`${this.base()}${path}`, { method: "POST", headers: this.headers(), body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) throw new Error(`Attendee ${res.status} : ${text.slice(0, 300)}`);
    try { return text ? JSON.parse(text) : {}; } catch { return {}; }
  }

  async join(h: TransportHandlers): Promise<void> {
    this.h = h;
    const pub = String(process.env.MEETING_PUBLIC_URL ?? "").replace(/\/+$/, "");
    const q = `m=${encodeURIComponent(this.o.meetingId)}&t=${encodeURIComponent(this.o.token)}`;
    const bot = await this.call("/api/v1/bots", {
      meeting_url: this.o.meetingUrl,
      bot_name: this.o.botName,
      websocket_settings: { audio: { url: `${pub.replace(/^http/, "ws")}/meeting/v1/attendee/audio?${q}`, sample_rate: RATE } },
      webhooks: [{
        url: `${pub}/meeting/v1/attendee/webhook?${q}`,
        triggers: ["bot.state_change", "chat_messages.update", "participant_events.join_leave", "participant_events.speech_start_stop"],
      }],
      // Rien n'est enregistré chez Attendee : la transcription se fait ici.
      recording_settings: { format: "none" },
      automatic_leave_settings: { waiting_room_timeout_seconds: 900, only_participant_in_meeting_timeout_seconds: 180 },
    });
    this.ref = String(bot.id ?? bot.object_id ?? "") || null;
    if (!this.ref) throw new Error("Attendee n'a pas rendu d'identifiant de bot");
    h.onState("joining", "bot Attendee créé");
  }

  /** Le WebSocket audio ouvert par le bot (sockets.ts, jeton vérifié). */
  attachAudio(ws: WebSocket) {
    this.audio?.close();
    this.audio = ws;
    ws.on("message", (data) => {
      let msg: { trigger?: string; data?: { chunk?: string; sample_rate?: number } };
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (msg.trigger !== "realtime_audio.mixed" || !msg.data?.chunk) return;
      const pcm = bufferToInt16(Buffer.from(msg.data.chunk, "base64"));
      const rate = Number(msg.data.sample_rate) || RATE;
      this.h?.onAudio(rate === RATE ? pcm : resample(pcm, rate, RATE));
    });
    ws.on("close", () => { if (this.audio === ws) this.audio = null; });
  }

  /** Un webhook signé, déjà vérifié. */
  onWebhook(body: { trigger?: string; data?: Record<string, unknown> }) {
    const h = this.h;
    const d = body.data ?? {};
    if (!h) return;
    switch (body.trigger) {
      case "bot.state_change": {
        const s = attendeeState(String(d.new_state ?? ""));
        if (s) h.onState(s, [d.event_type, d.event_sub_type].filter(Boolean).join(" · ") || undefined);
        break;
      }
      case "participant_events.join_leave":
      case "participant_events.speech_start_stop": {
        const ref = String(d.participant_uuid ?? d.participant_user_uuid ?? d.participant_name ?? "");
        const name = String(d.participant_name ?? "Participant");
        const ev = String(d.event_type ?? "");
        if (!ref) break;
        if (ev === "join" || ev === "leave") h.onParticipant({ ref, name, isHost: d.participant_is_host === true, event: ev });
        else if (ev === "speech_start" || ev === "speech_stop") h.onSpeaking({ ref, name, speaking: ev === "speech_start" });
        break;
      }
      case "chat_messages.update": {
        const text = String(d.text ?? "").trim();
        if (text) h.onChat({ author: String(d.sender_name ?? "Participant"), authorRef: d.sender_uuid ? String(d.sender_uuid) : null, text, toAgent: d.to === "only_bot" || d.to === "bot" });
        break;
      }
    }
  }

  play(pcm: Int16Array): void {
    if (this.audio?.readyState !== WebSocket.OPEN) return;
    this.audio.send(JSON.stringify({ trigger: "realtime_audio.bot_output", data: { chunk: int16ToBuffer(pcm).toString("base64"), sample_rate: RATE } }));
  }

  /** Attendee n'a pas d'ordre « coupe » : ce qui est parti (≤ 300 ms d'avance) se joue. */
  flush(): void {}

  async sendChat(text: string): Promise<void> {
    if (!this.ref) return;
    // Meet coupe à 500 caractères : on envoie par morceaux.
    for (const part of text.match(/[\s\S]{1,480}(\s|$)/g) ?? [text]) {
      await this.call(`/api/v1/bots/${encodeURIComponent(this.ref)}/send_chat_message`, { message: part.trim(), to: "everyone" });
    }
  }

  async leave(): Promise<void> {
    if (!this.ref) return;
    await this.call(`/api/v1/bots/${encodeURIComponent(this.ref)}/leave`).catch(() => ({}));
    this.audio?.close();
  }
}
