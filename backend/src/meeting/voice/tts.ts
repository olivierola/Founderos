// La voix de l'agent : ElevenLabs ou Deepgram (Aura), en flux, PCM 16 kHz.
//
// ElevenLabs  POST /v1/text-to-speech/{voix}/stream?output_format=pcm_16000
//             modèle ELEVENLABS_MODEL (défaut eleven_flash_v2_5 : faible
//             latence, multilingue, bon en français). Clé ELEVENLABS_API_KEY.
// Deepgram    POST /v1/speak?model=…&encoding=linear16&sample_rate=16000
//             modèle Aura (la « voix »), DEEPGRAM_TTS_MODEL. Clé DEEPGRAM_API_KEY.
// Les deux rendent un flux d'octets PCM brut : on le découpe en échantillons
// au fil de l'eau, pour que l'agent commence à parler avant la fin de la synthèse.

import { PcmAccumulator } from "../audio.ts";
import type { VoiceProvider } from "../types.ts";

export interface TtsRequest {
  text: string;
  provider: VoiceProvider;
  /** La voix ElevenLabs, ou le modèle Aura ; vide : la voix par défaut. */
  voiceId?: string;
  language?: string;
  signal?: AbortSignal;
}

export type Synthesizer = (req: TtsRequest) => AsyncGenerator<Int16Array>;

/** Les points d'accès (ELEVENLABS_API_URL, DEEPGRAM_API_URL : auto-hébergé, tests). */
const elevenBase = () => (process.env.ELEVENLABS_API_URL || "https://api.elevenlabs.io").replace(/\/+$/, "");
const deepgramBase = () => (process.env.DEEPGRAM_API_URL || "https://api.deepgram.com").replace(/\/+$/, "");

/** Une voix ElevenLabs de la bibliothèque standard, multilingue. */
export const DEFAULT_ELEVENLABS_VOICE = "EXAVITQu4vr4xnSDxMaL";
/** La voix Aura par défaut, et celle de chaque langue de l'agent (vérifiées
 *  dans le catalogue Deepgram le 25/11/2026 : agathe et hector en français). */
export const DEFAULT_DEEPGRAM_VOICE = "aura-2-thalia-en";
const DEEPGRAM_VOICE_BY_LANGUAGE: Record<string, string> = { fr: "aura-2-agathe-fr", en: DEFAULT_DEEPGRAM_VOICE };

export function ttsConfigured(provider: VoiceProvider): boolean {
  return provider === "elevenlabs" ? !!process.env.ELEVENLABS_API_KEY : !!process.env.DEEPGRAM_API_KEY;
}

/** Le fournisseur qui parlera : celui demandé s'il est configuré, sinon l'autre, sinon aucun. */
export function usableProvider(preferred: VoiceProvider): VoiceProvider | null {
  if (ttsConfigured(preferred)) return preferred;
  const other: VoiceProvider = preferred === "elevenlabs" ? "deepgram" : "elevenlabs";
  return ttsConfigured(other) ? other : null;
}

/** La voix effective d'une demande. Une voix Deepgram demandée à ElevenLabs
 *  (ou l'inverse, après un repli de fournisseur) reprend la voix par défaut ;
 *  chez Deepgram, celle de la langue de l'agent. */
export function voiceFor(provider: VoiceProvider, voiceId: string | undefined, language?: string): string {
  const v = String(voiceId ?? "").trim();
  if (provider === "deepgram") {
    if (v.startsWith("aura")) return v;
    return process.env.DEEPGRAM_TTS_MODEL || DEEPGRAM_VOICE_BY_LANGUAGE[String(language ?? "").slice(0, 2)] || DEFAULT_DEEPGRAM_VOICE;
  }
  return v && !v.startsWith("aura") ? v : process.env.ELEVENLABS_VOICE_ID || DEFAULT_ELEVENLABS_VOICE;
}

async function* readPcm(res: Response, signal?: AbortSignal): AsyncGenerator<Int16Array> {
  if (!res.body) return;
  const acc = new PcmAccumulator();
  const reader = res.body.getReader();
  try {
    for (;;) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) return;
      if (value?.byteLength) {
        const pcm = acc.push(value);
        if (pcm.length) yield pcm;
      }
    }
  } finally {
    reader.releaseLock();
    if (signal?.aborted) res.body.cancel().catch(() => {});
  }
}

async function failure(res: Response, who: string): Promise<Error> {
  const detail = (await res.text().catch(() => "")).slice(0, 300);
  return new Error(`${who} ${res.status}${detail ? ` : ${detail}` : ""}`);
}

async function* elevenlabs(req: TtsRequest): AsyncGenerator<Int16Array> {
  const voice = voiceFor("elevenlabs", req.voiceId);
  const body: Record<string, unknown> = {
    text: req.text,
    model_id: process.env.ELEVENLABS_MODEL || "eleven_flash_v2_5",
  };
  // Les modèles flash/turbo v2.5 acceptent la langue imposée (deux lettres).
  if (req.language && /^[a-z]{2}$/.test(req.language)) body.language_code = req.language;
  const res = await fetch(
    `${elevenBase()}/v1/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=pcm_16000`,
    {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "", "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: req.signal,
    },
  );
  if (!res.ok) throw await failure(res, "ElevenLabs");
  yield* readPcm(res, req.signal);
}

async function deepgramRequest(model: string, text: string, signal?: AbortSignal): Promise<Response> {
  return fetch(
    `${deepgramBase()}/v1/speak?model=${encodeURIComponent(model)}&encoding=linear16&sample_rate=16000&container=none`,
    {
      method: "POST",
      headers: { Authorization: `Token ${process.env.DEEPGRAM_API_KEY ?? ""}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    },
  );
}

async function* deepgram(req: TtsRequest): AsyncGenerator<Int16Array> {
  const model = voiceFor("deepgram", req.voiceId, req.language);
  let res = await deepgramRequest(model, req.text, req.signal);
  // Une voix inconnue (nom mal saisi) : la voix par défaut plutôt que le silence.
  if (res.status === 400 && model !== DEFAULT_DEEPGRAM_VOICE) {
    console.warn(`[meeting] voix Deepgram « ${model} » refusée : voix par défaut`);
    res = await deepgramRequest(DEFAULT_DEEPGRAM_VOICE, req.text, req.signal);
  }
  if (!res.ok) throw await failure(res, "Deepgram TTS");
  yield* readPcm(res, req.signal);
}

export const synthesize: Synthesizer = (req) => (req.provider === "elevenlabs" ? elevenlabs(req) : deepgram(req));

/** Les voix ElevenLabs du compte, pour le choix dans les réglages. */
export async function listElevenLabsVoices(): Promise<Array<{ id: string; name: string; labels: Record<string, string> }>> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return [];
  const res = await fetch(`${elevenBase()}/v1/voices`, { headers: { "xi-api-key": key } });
  if (!res.ok) throw await failure(res, "ElevenLabs");
  const data = await res.json() as { voices?: Array<{ voice_id: string; name: string; labels?: Record<string, string> }> };
  return (data.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name, labels: v.labels ?? {} }));
}

/** Les voix Aura de Deepgram (catalogue /v1/models), pour le choix dans les réglages. */
export async function listDeepgramVoices(): Promise<Array<{ id: string; name: string; language: string; labels: Record<string, string> }>> {
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return [];
  const res = await fetch(`${deepgramBase()}/v1/models`, { headers: { Authorization: `Token ${key}` } });
  if (!res.ok) throw await failure(res, "Deepgram");
  const data = await res.json() as { tts?: Array<{ canonical_name?: string; name?: string; languages?: string[]; metadata?: { accent?: string; tags?: string[] } }> };
  return (data.tts ?? [])
    .filter((m) => String(m.canonical_name ?? "").startsWith("aura-2"))
    .map((m) => ({
      id: String(m.canonical_name),
      name: String(m.name ?? m.canonical_name).replace(/^./, (c) => c.toUpperCase()),
      language: String(m.languages?.[0] ?? ""),
      labels: { accent: String(m.metadata?.accent ?? ""), tags: (m.metadata?.tags ?? []).slice(0, 3).join(", ") },
    }));
}
