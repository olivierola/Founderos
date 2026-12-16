// L'agent dans les canaux, comme un collègue (Slack, Teams, Telegram, WhatsApp) :
//   · « @Léa rejoins https://meet.google.com/… à 14h » : il rejoint la
//     réunion (maintenant ou à l'heure dite) et poste le compte rendu dans le fil ;
//   · mode « ambient » : il lit tout le fil et ne répond, sans mention, que
//     quand c'est utile (un jugement court du modèle), dans un budget horaire.

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAgentProfile, type AgentProfile } from "../harness/agent-profile.ts";
import { quiet } from "../harness/quiet.ts";
import { completeChat, firstJson, targetFor } from "./llm.ts";
import { MeetingError, meetingManager } from "./manager.ts";
import { ambientSystem } from "./prompts.ts";
import { meetingLinkIn } from "./settings.ts";

const W = "meeting/channel-presence";

/** « à 14h », « à 14 h 30 », « at 2:30 », « at 3pm » → l'instant d'aujourd'hui (ou demain s'il est passé de plus d'une heure). */
export function timeIn(text: string, now = new Date(), tz = process.env.TZ || "Europe/Paris"): Date | null {
  // Sans accents, mais avec la ponctuation (« 14:30 »).
  const f = String(text ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const en = /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(f);
  const fr = /\b(?:a|at|vers|pour)\s+(\d{1,2})\s*(?:h|:)\s*(\d{2})?/.exec(f);
  let h: number;
  let mi: number;
  if (en) { h = (Number(en[1]) % 12) + (en[3] === "pm" ? 12 : 0); mi = en[2] ? Number(en[2]) : 0; }
  else if (fr) { h = Number(fr[1]); mi = fr[2] ? Number(fr[2]) : 0; }
  else return null;
  if (h > 23 || mi > 59) return null;
  // L'heure murale du fuseau de l'installation, aujourd'hui.
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [y, mo, d] = day.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const offset = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - guess;
  let at = guess - offset;
  if (at < now.getTime() - 3_600_000) at += 86_400_000;
  return new Date(at);
}

const hhmm = (d: Date) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: process.env.TZ || "Europe/Paris" });

/**
 * Un message adressé à l'agent qui contient un lien de réunion : il la
 * rejoint. Rend la réponse à poster dans le fil, ou null s'il n'y a pas de lien.
 */
export async function joinFromChannel(admin: SupabaseClient, o: {
  agentId: string;
  channelId: string;
  channelRef: string;
  threadRef: string | null;
  text: string;
}): Promise<string | null> {
  const link = meetingLinkIn(o.text);
  if (!link) return null;
  const manager = meetingManager();
  if (!manager) return "Le service des réunions n'est pas démarré : je ne peux pas rejoindre cette réunion.";
  const at = timeIn(o.text);
  try {
    await manager.create({
      agentId: o.agentId,
      userId: null,
      url: link.url,
      title: "Réunion demandée dans le canal",
      scheduledAt: at ? at.toISOString() : null,
      channel: { id: o.channelId, ref: o.channelRef, thread: o.threadRef },
    });
    return at && at.getTime() - Date.now() > 60_000
      ? `C'est noté, je rejoins la réunion à ${hhmm(at)}. Je posterai le compte rendu ici.`
      : "J'arrive dans la réunion. Je posterai le compte rendu ici.";
  } catch (err) {
    if (err instanceof MeetingError) {
      return err.status === 409
        ? "La fonction Réunions n'est pas activée pour moi : on peut l'activer dans mes réglages."
        : `Je ne peux pas rejoindre cette réunion : ${err.message}.`;
    }
    quiet(W)(err);
    return "Je n'ai pas pu rejoindre cette réunion.";
  }
}

// ── Le mode ambiant ─────────────────────────────────────────────────────────

const FILLER = /^(merci|thanks|thx|ok|okay|top|super|parfait|cool|lol|mdr|haha|oui|non|yes|no|\+1|👍|🙏|👌)[\s!.]*$/i;
const profiles = new Map<string, { at: number; profile: AgentProfile }>();

async function profileOf(admin: SupabaseClient, agentId: string): Promise<AgentProfile> {
  const hit = profiles.get(agentId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.profile;
  const profile = await loadAgentProfile(admin, agentId);
  profiles.set(agentId, { at: Date.now(), profile });
  return profile;
}

/** Répondre à un message qui ne lui est pas adressé ? Non par défaut, et
 *  jamais au-delà de AMBIENT_PER_HOUR réponses par heure dans un fil. */
export async function ambientShouldReply(admin: SupabaseClient, o: { agentId: string; conversationId: string; text: string }): Promise<boolean> {
  const text = o.text.trim();
  if (text.length < 8 || FILLER.test(text)) return false;
  const perHour = Math.max(0, Number(process.env.AMBIENT_PER_HOUR ?? 4) || 0);
  const since = new Date(Date.now() - 3_600_000).toISOString();
  const { count } = await admin.from("internal_agent_messages").select("id", { count: "exact", head: true })
    .eq("conversation_id", o.conversationId).eq("role", "assistant").gte("created_at", since);
  if ((count ?? 0) >= perHour) return false;
  try {
    const profile = await profileOf(admin, o.agentId);
    const { data } = await admin.from("internal_agent_messages").select("role, content")
      .eq("conversation_id", o.conversationId).order("created_at", { ascending: false }).limit(8);
    const recent = ((data ?? []) as Array<{ role: string; content: string }>).reverse()
      .map((m) => `${m.role === "assistant" ? `${profile.agent.name} (toi)` : "—"} ${String(m.content).slice(0, 400)}`).join("\n");
    const raw = await completeChat(targetFor(profile, "notes", null), [
      { role: "system", content: ambientSystem(profile.agent.name, profile.agent.persona) },
      { role: "user", content: `Derniers messages :\n${recent}\n\nDernier message : « ${text.slice(0, 1500)} »` },
    ], { maxTokens: 120, temperature: 0 }, "notes");
    return firstJson<{ reply?: boolean }>(raw)?.reply === true;
  } catch (err) {
    quiet(W)(err);
    return false;
  }
}
