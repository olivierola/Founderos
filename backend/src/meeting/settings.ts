// Les réglages « Réunions » d'un agent (internal_agents.meeting_settings, 0330)
// et la reconnaissance des liens de réunion.

import type { Platform, SpeakingMode, VoiceProvider } from "./types.ts";

export interface MeetingSettings {
  voiceProvider: VoiceProvider;
  /** La voix ElevenLabs (identifiant), ou le modèle Aura de Deepgram. Vide : la voix par défaut. */
  voiceId: string;
  /** La langue dans laquelle l'agent parle (« fr », « en »…). */
  language: string;
  speakingMode: SpeakingMode;
  /** Les noms auxquels il répond, en plus du sien. */
  aliases: string[];
  maxTurnSeconds: number;
  proactivePer10Min: number;
  maxMinutes: number;
  /** Le message d'entrée ; vide : le message par défaut. */
  announce: string;
  /** Préparer la réunion (contexte, documents, compte rendu précédent) avant d'entrer. */
  prepare: boolean;
  /** L'adresse iCalendar secrète d'un agenda (Google, Outlook) ; vide : pas d'agenda. */
  calendarIcsUrl: string;
  /** Rejoindre seul les réunions de l'agenda : jamais, celles qui le citent, toutes. */
  autoJoin: "off" | "mentioned" | "all";
  /** Classer seul les actions du compte rendu dans le suivi (sinon : à valider). */
  autoFileActions: boolean;
  /** Effacer la transcription N jours après la fin (0 : la garder). Le compte rendu reste. */
  retentionDays: number;
  /** Des réunions qui passent d'une langue à l'autre : l'écoute détecte la
   *  langue (moins juste qu'une langue fixée). */
  multilingual: boolean;
}

const MODES: ReadonlySet<string> = new Set(["observer", "on_demand", "participant"]);
const AUTO_JOIN: ReadonlySet<string> = new Set(["off", "mentioned", "all"]);

/** Le fournisseur de voix par défaut : ElevenLabs s'il est configuré, sinon Deepgram. */
export function defaultVoiceProvider(): VoiceProvider {
  return process.env.ELEVENLABS_API_KEY ? "elevenlabs" : "deepgram";
}

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const str = (v: unknown, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Les réglages lus en base, complétés et bornés. Jamais d'erreur : une valeur
 *  absurde reprend sa valeur par défaut. */
export function meetingSettingsOf(raw: unknown): MeetingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const provider = r.voice_provider === "elevenlabs" || r.voice_provider === "deepgram"
    ? r.voice_provider : defaultVoiceProvider();
  const aliases = Array.isArray(r.aliases)
    ? [...new Set(r.aliases.map((a) => str(a, 40)).filter(Boolean))].slice(0, 8)
    : [];
  return {
    voiceProvider: provider,
    voiceId: str(r.voice_id, 80),
    language: str(r.language, 12) || "fr",
    speakingMode: MODES.has(String(r.speaking_mode)) ? r.speaking_mode as SpeakingMode : "on_demand",
    aliases,
    maxTurnSeconds: clamp(r.max_turn_seconds, 5, 60, 20),
    proactivePer10Min: clamp(r.proactive_per_10min, 0, 6, 2),
    maxMinutes: clamp(r.max_minutes, 10, 480, 120),
    announce: str(r.announce, 600),
    prepare: r.prepare !== false,
    calendarIcsUrl: str(r.calendar_ics_url, 1000),
    autoJoin: AUTO_JOIN.has(String(r.auto_join)) ? r.auto_join as MeetingSettings["autoJoin"] : "off",
    autoFileActions: r.auto_file_actions === true,
    retentionDays: clamp(r.retention_days, 0, 3650, 0),
    multilingual: r.multilingual === true,
  };
}

// ── Les liens de réunion ────────────────────────────────────────────────────

const HOSTS: Array<{ platform: Platform; re: RegExp }> = [
  { platform: "teams", re: /(^|\.)teams\.(microsoft|live)\.com$/i },
  { platform: "meet", re: /^meet\.google\.com$/i },
  { platform: "zoom", re: /(^|\.)zoom(gov)?\.us$/i },
  { platform: "webex", re: /(^|\.)webex\.com$/i },
];

/** La plateforme d'un lien de réunion ; « other » pour un lien inconnu. */
export function platformOf(url: string): Platform {
  try {
    const host = new URL(url).hostname;
    return HOSTS.find((h) => h.re.test(host))?.platform ?? "other";
  } catch {
    return "other";
  }
}

/** Un lien de réunion utilisable : https, ponctuation finale retirée. */
export function normalizeMeetingUrl(raw: unknown): string | null {
  const s = String(raw ?? "").trim().replace(/[)>\].,;!?»"']+$/, "");
  try {
    const u = new URL(s);
    if (u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Le premier lien Teams, Meet, Zoom ou Webex d'un texte (message, invitation d'agenda). */
export function meetingLinkIn(text: string): { url: string; platform: Platform } | null {
  // Les messages Slack encadrent les liens : <https://…|texte>.
  const candidates = String(text ?? "").match(/https:\/\/[^\s<>|"]+/gi) ?? [];
  for (const raw of candidates) {
    const url = normalizeMeetingUrl(raw);
    if (!url) continue;
    const platform = platformOf(url);
    if (platform !== "other") return { url, platform };
  }
  return null;
}
