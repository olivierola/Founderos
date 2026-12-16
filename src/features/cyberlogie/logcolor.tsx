import type { ReactNode } from "react";

// Les couleurs du terminal : une ligne de journal découpée en morceaux
// colorés (requêtes HTTP, statuts, durées, réussites, erreurs, liens…), sur
// le fond sombre des journaux. La recherche s'y superpose.

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g; // eslint-disable-line no-control-regex
/** Le bruit à ne pas montrer (séquences ANSI, indications d'outils de dev). */
export function cleanLines(lines: string[]): string[] {
  return lines.map((l) => l.replace(ANSI, "")).filter((l) => !/^\s*<claude-code-hint\b/.test(l));
}

type Seg = { t: string; c?: string };

const C = {
  ok: "text-emerald-400",
  info: "text-zinc-500",
  warn: "text-amber-300",
  err: "text-red-400",
  method: "font-semibold text-sky-300",
  path: "text-zinc-100",
  tag: "text-violet-300",
  url: "text-sky-300 underline decoration-sky-300/40 underline-offset-2",
  num: "text-zinc-500",
  str: "text-amber-200/90",
  time: "text-zinc-500",
};

function statusClass(code: number) {
  return code >= 500 ? "font-semibold text-red-400" : code >= 400 ? "font-semibold text-amber-300" : code >= 300 ? "text-sky-300" : "text-emerald-400";
}

const HTTP = /^(\s*)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)(\s+)(\S+)(\s+)(\d{3})(\s+in\s+)([\d.]+)(ms|s)(.*)$/;
const TOKENS = new RegExp([
  "(?<url>https?:\\/\\/[^\\s)\"']+)",
  "(?<time>\\b\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?Z?)",
  "(?<tag>^\\s*\\[[\\w:.\\- ]+\\])",
  "(?<ok>[✓✔]|\\b(?:Ready|Compiled|ready|success(?:fully)?|passed|done)\\b)",
  "(?<warn>[⚠]|\\b(?:warn(?:ing)?|WARN(?:ING)?|deprecated)\\b)",
  "(?<err>[⨯✗✖]|\\b(?:\\w*Error|ERROR|error|failed|Failed|FAILED|fatal|Unhandled|ECONNREFUSED|EADDRINUSE)\\b)",
  "(?<info>^\\s*[○◐◑◒◓•-](?=\\s))",
  "(?<str>\"[^\"\\n]{1,200}\")",
  "(?<num>\\(\\d+(?:\\.\\d+)?\\s*(?:modules?|ms|s|lignes?|files?)\\)|\\b\\d+(?:\\.\\d+)?(?:ms|s|kB|MB|KB)\\b)",
].join("|"), "g");

export function segmentsOf(line: string): Seg[] {
  const http = line.match(HTTP);
  if (http) {
    const [, lead, method, s1, path, s2, status, inn, dur, unit, rest] = http;
    const ms = unit === "s" ? Number(dur) * 1000 : Number(dur);
    return [
      { t: lead! }, { t: method!, c: C.method }, { t: s1! }, { t: path!, c: C.path }, { t: s2! },
      { t: status!, c: statusClass(Number(status)) }, { t: inn!, c: C.info },
      { t: `${dur}${unit}`, c: ms >= 1000 ? C.warn : C.num }, { t: rest!, c: C.info },
    ];
  }
  const out: Seg[] = [];
  let at = 0;
  for (const m of line.matchAll(TOKENS)) {
    const i = m.index ?? 0;
    if (i > at) out.push({ t: line.slice(at, i) });
    const g = m.groups ?? {};
    const kind = (Object.keys(g) as Array<keyof typeof C>).find((k) => g[k] !== undefined);
    out.push({ t: m[0], c: kind ? C[kind] : undefined });
    at = i + m[0].length;
  }
  if (at < line.length) out.push({ t: line.slice(at) });
  return out;
}

function marked(text: string, needle: string, key: string): ReactNode {
  if (!needle) return text;
  const parts = text.split(new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
  return parts.map((p, i) => (i % 2 ? <mark key={`${key}-${i}`} className="rounded-sm bg-amber-300/80 px-0.5 text-zinc-950">{p}</mark> : p));
}

/** Une ligne colorée ; `q` surligne la recherche par-dessus. */
export function LogLine({ text, q = "" }: { text: string; q?: string }) {
  const needle = q.trim();
  return <>{segmentsOf(text).map((s, i) => (s.c ? <span key={i} className={s.c}>{marked(s.t, needle, String(i))}</span> : <span key={i}>{marked(s.t, needle, String(i))}</span>))}</>;
}
