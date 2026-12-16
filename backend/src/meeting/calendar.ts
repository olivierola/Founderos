// L'agenda de l'agent : l'adresse iCalendar secrète d'un agenda Google ou
// Outlook (« adresse secrète au format iCal » / « publier le calendrier »).
// Gratuit, sans OAuth : FounderOS lit le flux toutes les 5 minutes et inscrit
// les réunions des prochaines 24 heures qui ont un lien Teams, Meet ou Zoom,
// selon la règle choisie : toutes, ou celles qui citent l'agent.
//
// Le lecteur couvre ce que produisent Google et Outlook : lignes repliées,
// échappements, fuseaux (IANA et noms Windows d'Outlook), journées entières,
// récurrences quotidiennes et hebdomadaires (INTERVAL, COUNT, UNTIL, BYDAY),
// exceptions (EXDATE) et occurrences déplacées (RECURRENCE-ID).

export interface IcsEvent {
  uid: string;
  summary: string;
  description: string;
  location: string;
  url: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  status: string;
  rrule: string | null;
  exdates: number[];
  /** Une occurrence déplacée d'une série : l'heure d'origine qu'elle remplace. */
  recurrenceId: number | null;
  /** L'heure murale de DTSTART et son fuseau (null : UTC) : les récurrences
   *  se calculent en heure locale, pour passer les changements d'heure. */
  wall: { y: number; mo: number; d: number; h: number; mi: number; s: number } | null;
  tz: string | null;
  /** Les invités (e-mails, en minuscules), organisateur compris. */
  attendees: string[];
}

interface Prop { name: string; params: Record<string, string>; value: string }

const WINDOWS_ZONES: Record<string, string> = {
  "Romance Standard Time": "Europe/Paris",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "UTC": "UTC",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "Morocco Standard Time": "Africa/Casablanca",
  "W. Central Africa Standard Time": "Africa/Lagos",
  "E. Africa Standard Time": "Africa/Nairobi",
};

function unescapeText(v: string): string {
  return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

function parseLine(line: string): Prop | null {
  // NOM;PARAM=val;PARAM="v:al":VALEUR (les deux-points d'un paramètre entre guillemets ne comptent pas)
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\"") inQuote = !inQuote;
    else if (line[i] === ":" && !inQuote) { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const p of head.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: head[0].toUpperCase(), params, value: line.slice(colon + 1) };
}

/** Le décalage d'un fuseau à un instant donné (ms). */
function tzOffsetMs(at: number, tz: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p = Object.fromEntries(dtf.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
}

/** Une heure murale d'un fuseau → l'instant UTC. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let zone = WINDOWS_ZONES[tz] ?? tz;
  try { new Intl.DateTimeFormat("en-US", { timeZone: zone }); } catch { zone = "UTC"; }
  const off = tzOffsetMs(guess, zone);
  let t = guess - off;
  const off2 = tzOffsetMs(t, zone);
  if (off2 !== off) t = guess - off2;
  return new Date(t);
}

/** DTSTART, DTEND, EXDATE, RECURRENCE-ID, UNTIL → instants. */
function parseDate(value: string, params: Record<string, string>): { at: Date; allDay: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined) return { at: new Date(Date.UTC(+y, +mo - 1, +d)), allDay: true };
  if (z) return { at: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  return { at: zonedToUtc(+y, +mo, +d, +h, +mi, +s, params.TZID || "UTC"), allDay: false };
}

export function parseIcs(text: string): IcsEvent[] {
  // Les lignes repliées commencent par un espace ou une tabulation.
  const lines = String(text ?? "").replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: IcsEvent[] = [];
  let cur: Partial<IcsEvent> | null = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === "BEGIN:VEVENT") { cur = { exdates: [], rrule: null, recurrenceId: null, summary: "", description: "", location: "", url: "", status: "", end: null, allDay: false, wall: null, tz: null, attendees: [] }; continue; }
    if (line === "END:VEVENT") {
      if (cur?.uid && cur.start) out.push(cur as IcsEvent);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const p = parseLine(line);
    if (!p) continue;
    switch (p.name) {
      case "UID": cur.uid = p.value.trim(); break;
      case "SUMMARY": cur.summary = unescapeText(p.value); break;
      case "DESCRIPTION": cur.description = unescapeText(p.value); break;
      case "LOCATION": cur.location = unescapeText(p.value); break;
      case "URL": case "X-GOOGLE-CONFERENCE": case "X-MICROSOFT-SKYPETEAMSMEETINGURL": case "X-MICROSOFT-ONLINEMEETINGEXTERNALLINK":
        cur.url = [cur.url, p.value.trim()].filter(Boolean).join(" ");
        break;
      case "STATUS": cur.status = p.value.trim().toUpperCase(); break;
      case "ATTENDEE": case "ORGANIZER": {
        const email = /^mailto:(.+)$/i.exec(p.value.trim())?.[1]?.trim().toLowerCase();
        if (email && email.includes("@") && !cur.attendees!.includes(email)) cur.attendees!.push(email);
        break;
      }
      case "RRULE": cur.rrule = p.value.trim(); break;
      case "DTSTART": {
        const d = parseDate(p.value, p.params);
        if (!d) break;
        cur.start = d.at;
        cur.allDay = d.allDay;
        const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(p.value.trim());
        if (m && !m[7]) {
          cur.wall = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +m[6] };
          cur.tz = p.params.TZID || "UTC";
        }
        break;
      }
      case "DTEND": { const d = parseDate(p.value, p.params); if (d) cur.end = d.at; break; }
      case "RECURRENCE-ID": { const d = parseDate(p.value, p.params); if (d) cur.recurrenceId = d.at.getTime(); break; }
      case "EXDATE":
        for (const v of p.value.split(",")) { const d = parseDate(v, p.params); if (d) cur.exdates!.push(d.at.getTime()); }
        break;
    }
  }
  return out;
}

const DAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

/** Les débuts d'un événement entre `from` et `to` (récurrences comprises). */
export function occurrences(ev: IcsEvent, from: Date, to: Date): Date[] {
  const start = ev.start.getTime();
  const lo = from.getTime();
  const hi = to.getTime();
  if (!ev.rrule) return start >= lo && start < hi ? [ev.start] : [];
  const rule = Object.fromEntries(ev.rrule.split(";").map((kv) => kv.split("=")).map(([k, v]) => [k.toUpperCase(), v ?? ""]));
  const freq = rule.FREQ;
  if (freq !== "DAILY" && freq !== "WEEKLY") return start >= lo && start < hi ? [ev.start] : [];
  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const until = rule.UNTIL ? parseDate(rule.UNTIL, {})?.at.getTime() ?? Infinity : Infinity;
  const excluded = new Set(ev.exdates);
  // Le jour (date civile) et l'heure murale de la première occurrence.
  const wall = ev.wall ?? {
    y: ev.start.getUTCFullYear(), mo: ev.start.getUTCMonth() + 1, d: ev.start.getUTCDate(),
    h: ev.start.getUTCHours(), mi: ev.start.getUTCMinutes(), s: ev.start.getUTCSeconds(),
  };
  const day0 = Date.UTC(wall.y, wall.mo - 1, wall.d);
  const weekday0 = new Date(day0).getUTCDay();
  const days = freq === "WEEKLY"
    ? (rule.BYDAY ? rule.BYDAY.split(",").map((d) => DAYS[d.replace(/^[-+\d]+/, "")]).filter((d) => d !== undefined) : [weekday0])
    : null;
  const DAY = 86_400_000;
  // Les semaines commencent le lundi (WKST par défaut).
  const monday = (t: number) => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  const week0 = monday(day0);
  const at = (dayUtc: number): number => {
    const d = new Date(dayUtc);
    return ev.wall
      ? zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), wall.h, wall.mi, wall.s, ev.tz ?? "UTC").getTime()
      : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), wall.h, wall.mi, wall.s);
  };
  const out: Date[] = [];
  let n = 0;
  // Une série sans fin commencée il y a longtemps : on saute directement aux
  // jours utiles (sans COUNT, rien n'oblige à compter depuis le début).
  let first = day0;
  if (count === Infinity && lo - 2 * DAY > day0) {
    const period = (freq === "DAILY" ? 1 : 7) * interval * DAY;
    const base = freq === "DAILY" ? day0 : week0;
    first = Math.max(day0, base + Math.floor((lo - 2 * DAY - base) / period) * period);
  }
  // Puis jour civil par jour civil ; au-delà de 3 ans, on s'arrête.
  for (let day = first, i = 0; i < 1100; day += DAY, i++) {
    let hit: boolean;
    if (freq === "DAILY") hit = Math.round((day - day0) / DAY) % interval === 0;
    else hit = Math.round((monday(day) - week0) / (7 * DAY)) % interval === 0 && days!.includes(new Date(day).getUTCDay());
    if (!hit) continue;
    const t = at(day);
    if (t > until || t >= hi) break;
    n++;
    if (n > count) break;
    if (t >= lo && !excluded.has(t)) out.push(new Date(t));
  }
  return out;
}

export interface CalendarMeeting {
  uid: string;
  title: string;
  start: Date;
  text: string;
  attendees: string[];
}

/** Les réunions d'un flux entre deux instants, occurrences déplacées et annulées comprises. */
export function meetingsBetween(events: IcsEvent[], from: Date, to: Date): CalendarMeeting[] {
  const moved = new Map<string, Set<number>>();
  for (const e of events) {
    if (e.recurrenceId == null) continue;
    if (!moved.has(e.uid)) moved.set(e.uid, new Set());
    moved.get(e.uid)!.add(e.recurrenceId);
  }
  const out: CalendarMeeting[] = [];
  for (const e of events) {
    if (e.allDay || e.status === "CANCELLED") continue;
    const text = [e.location, e.url, e.description].join("\n");
    const starts = e.recurrenceId != null
      ? (e.start >= from && e.start < to ? [e.start] : [])
      : occurrences(e, from, to).filter((d) => !moved.get(e.uid)?.has(d.getTime()));
    for (const start of starts) out.push({ uid: e.uid, title: e.summary || "Réunion", start, text: `${e.summary}\n${text}`, attendees: e.attendees });
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

// Les messageries grand public : un domaine partagé par tout le monde ne dit
// pas qu'un invité est de la maison.
const PUBLIC_MAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "outlook.fr", "hotmail.com", "hotmail.fr", "live.com", "live.fr", "msn.com",
  "yahoo.com", "yahoo.fr", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.fr",
  "orange.fr", "free.fr", "sfr.fr", "laposte.net", "wanadoo.fr", "bbox.fr",
]);
/** Les adresses de salles et d'agendas partagés, invitées comme des personnes. */
const NOT_A_PERSON = /(^|\.)(resource\.calendar\.google\.com|group\.calendar\.google\.com|calendar\.google\.com)$/i;

/**
 * Les invités extérieurs à l'organisation : ni membres de l'espace, ni d'un
 * domaine de ses membres (hors messageries grand public). Sans membre connu,
 * on ne conclut rien.
 */
export function externalAttendees(attendees: string[], memberEmails: string[]): string[] {
  if (!memberEmails.length) return [];
  const known = new Set(memberEmails.map((e) => e.toLowerCase()));
  const domains = new Set([...known].map((e) => e.split("@")[1]).filter((d): d is string => !!d && !PUBLIC_MAIL.has(d)));
  return attendees.filter((a) => {
    const domain = a.split("@")[1] ?? "";
    return !known.has(a) && !domains.has(domain) && !NOT_A_PERSON.test(domain);
  });
}
