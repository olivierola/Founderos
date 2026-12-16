// La transcription en direct : Deepgram (WebSocket /v1/listen), PCM 16 kHz.
//
// Une connexion par flux audio : la réunion entière (audio mêlé, avec
// diarisation) ou chaque participant (salle d'essai : le nom est connu). Les
// événements utiles à la prise de parole :
//   · partial      — le texte en cours (sert à détecter qu'on coupe l'agent) ;
//   · final        — un morceau définitif ;
//   · utteranceEnd — la personne a fini de parler (fin d'énoncé) ;
//   · speechStarted.
// La connexion se rouvre seule si Deepgram la ferme pendant la réunion.

import WebSocket from "ws";
import { int16ToBuffer, RATE } from "../audio.ts";

export interface SttEvents {
  onPartial(text: string, speaker: number | null): void;
  /** `endOfSpeech` : Deepgram juge l'énoncé fini (speech_final). */
  onFinal(text: string, speaker: number | null, endOfSpeech: boolean): void;
  onUtteranceEnd(): void;
  onSpeechStarted(): void;
  onError(message: string): void;
}

export interface SttStream {
  send(pcm: Int16Array): void;
  close(): void;
  /** Secondes d'audio envoyées (la consommation). */
  readonly seconds: number;
}

export interface SttOptions {
  /** Plusieurs voix sur le même flux : demander qui parle. */
  diarize: boolean;
  /** Les noms à bien entendre (l'agent, ses alias). */
  keyterms?: string[];
  /** La langue de la réunion (« fr »…), ou « multi » pour une réunion bilingue. */
  language?: string;
}

export type SttFactory = (events: SttEvents, opts: SttOptions) => SttStream;

/** DEEPGRAM_LISTEN_URL : un autre point d'accès (serveur Deepgram auto-hébergé, tests). */
const dgUrl = () => process.env.DEEPGRAM_LISTEN_URL || "wss://api.deepgram.com/v1/listen";
/** Ce qu'on garde pendant une (re)connexion : 5 s d'audio, pas plus. */
const MAX_PENDING_SAMPLES = RATE * 5;

export function sttConfigured(): boolean {
  return !!process.env.DEEPGRAM_API_KEY;
}

/** Les paramètres de l'écoute : la langue de l'agent, ou « multi » (nova-3
 *  suit alors une réunion qui passe du français à l'anglais) ;
 *  DEEPGRAM_STT_LANGUAGE l'impose pour toute l'installation. */
export function deepgramParams(opts: SttOptions): URLSearchParams {
  const model = process.env.DEEPGRAM_STT_MODEL || "nova-3";
  const p = new URLSearchParams({
    model,
    // La langue fixée transcrit mieux que la détection (« livraison » au lieu
    // de « vivraison », la ponctuation des questions conservée : mesuré le 25/11/2026).
    language: process.env.DEEPGRAM_STT_LANGUAGE || opts.language || "multi",
    encoding: "linear16",
    sample_rate: String(RATE),
    channels: "1",
    interim_results: "true",
    smart_format: "true",
    punctuate: "true",
    // 500 ms de silence ferment un morceau ; 1,2 s sans parole ferment l'énoncé.
    endpointing: process.env.MEETING_ENDPOINTING_MS || "500",
    utterance_end_ms: "1200",
    vad_events: "true",
  });
  if (opts.diarize) p.set("diarize", "true");
  // nova-3 accepte des termes à privilégier : le nom de l'agent est le mot qui compte le plus.
  if (model.startsWith("nova-3")) for (const t of (opts.keyterms ?? []).slice(0, 8)) p.append("keyterm", t);
  return p;
}

/** Le locuteur majoritaire des mots d'un résultat diarisé. */
export function majoritySpeaker(words: Array<{ speaker?: number }> | undefined): number | null {
  if (!words?.length) return null;
  const count = new Map<number, number>();
  for (const w of words) if (typeof w.speaker === "number") count.set(w.speaker, (count.get(w.speaker) ?? 0) + 1);
  let best: number | null = null;
  let max = 0;
  for (const [s, n] of count) if (n > max) { best = s; max = n; }
  return best;
}

/** Un message de Deepgram → les événements de la session. */
export function dispatchDeepgram(raw: string, events: SttEvents): void {
  let msg: Record<string, unknown>;
  try { msg = JSON.parse(raw); } catch { return; }
  if (msg.type === "UtteranceEnd") return events.onUtteranceEnd();
  if (msg.type === "SpeechStarted") return events.onSpeechStarted();
  if (msg.type !== "Results") return;
  const alt = ((msg.channel as { alternatives?: Array<{ transcript?: string; words?: Array<{ speaker?: number }> }> })?.alternatives ?? [])[0];
  const text = String(alt?.transcript ?? "").trim();
  const speaker = majoritySpeaker(alt?.words);
  if (msg.is_final) {
    if (text) events.onFinal(text, speaker, msg.speech_final === true);
    else if (msg.speech_final === true) events.onUtteranceEnd();
  } else if (text) {
    events.onPartial(text, speaker);
  }
}

export const deepgramStt: SttFactory = (events, opts) => {
  const key = process.env.DEEPGRAM_API_KEY ?? "";
  const url = `${dgUrl()}?${deepgramParams(opts)}`;
  let ws: WebSocket | null = null;
  let closed = false;
  let samples = 0;
  let pending: Int16Array[] = [];
  let pendingSamples = 0;
  let keepAlive: NodeJS.Timeout | undefined;
  let retries = 0;

  // MEETING_DEBUG=1 : chaque ouverture et fermeture de l'écoute dans le journal.
  const debug = (m: string) => { if (process.env.MEETING_DEBUG === "1") console.warn(`[meeting/stt] ${m}`); };
  const open = () => {
    if (closed) return;
    const sock = new WebSocket(url, ["token", key]);
    ws = sock;
    const t0 = Date.now();
    sock.on("open", () => {
      debug(`ouverte en ${Date.now() - t0} ms, ${pending.length} trame(s) en attente`);
      retries = 0;
      for (const p of pending) sock.send(int16ToBuffer(p));
      pending = [];
      pendingSamples = 0;
      clearInterval(keepAlive);
      keepAlive = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "KeepAlive" }));
      }, 8000);
    });
    // Un refus à l'ouverture (clé, paramètre) : Deepgram dit pourquoi dans
    // l'en-tête dg-error ; sans ceci, l'écoute échouerait en silence.
    sock.on("unexpected-response", (_req, res) => {
      const why = String(res.headers["dg-error"] ?? "");
      events.onError(`transcription refusée par Deepgram (${res.statusCode})${why ? ` : ${why}` : ""}`);
      res.resume();
      sock.terminate();
    });
    sock.on("message", (data) => dispatchDeepgram(data.toString(), events));
    sock.on("error", (e) => events.onError(`transcription : ${e.message}`));
    sock.on("close", (code, reason) => {
      clearInterval(keepAlive);
      debug(`fermée (${code}${reason?.length ? ` ${reason.toString()}` : ""})`);
      if (closed) return;
      // Fermée en pleine réunion (réseau, inactivité) : on rouvre, en espaçant.
      retries++;
      if (retries > 20) return events.onError("transcription : connexion perdue");
      setTimeout(open, Math.min(10_000, 500 * retries));
    });
  };
  open();

  return {
    get seconds() { return samples / RATE; },
    send(pcm: Int16Array) {
      if (closed || !pcm.length) return;
      samples += pcm.length;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(int16ToBuffer(pcm));
        return;
      }
      pending.push(pcm);
      pendingSamples += pcm.length;
      while (pendingSamples > MAX_PENDING_SAMPLES && pending.length) pendingSamples -= pending.shift()!.length;
    },
    close() {
      closed = true;
      clearInterval(keepAlive);
      const sock = ws;
      if (!sock) return;
      try {
        if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "CloseStream" }));
      } catch { /* déjà fermée */ }
      setTimeout(() => { try { sock.close(); } catch { /* déjà fermée */ } }, 1500);
    },
  };
};
