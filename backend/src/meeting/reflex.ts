// Lire la réponse du réflexe au fil de l'eau. Le modèle répond en lignes
// étiquetées (prompts.ts) :
//   SAY: …   à dire ; découpé en phrases dès qu'elles sont complètes, pour que
//            la synthèse commence avant la fin de la réponse
//   CHAT: …  à écrire dans le chat de la réunion
//   TASK: …  à confier au harnais (travail en fond)
//   SILENT
// Un modèle qui oublie le format (texte nu) est lu comme une réponse dans le
// canal attendu : à dire si on attendait la voix, à écrire sinon.

import { speakable, splitSentences } from "./text.ts";

export type ReflexEvent =
  | { type: "say"; sentence: string }
  | { type: "chat"; text: string }
  | { type: "task"; text: string }
  | { type: "silent" };

type Tag = "SAY" | "CHAT" | "TASK" | "SILENT";
/** Une ligne finie qui commence par une étiquette (les deux-points sont facultatifs). */
const TAG = /^\s*(SAY|CHAT|TASK|SILENT)\b\s*:?\s*/i;
/** Une ligne en cours : on ne la reconnaît comme SAY qu'avec ses deux-points. */
const SAY_OPEN = /^\s*SAY\s*:\s*/i;

export class ReflexParser {
  /** La ligne en cours de réception. */
  private pending = "";
  /** Les caractères de `pending` déjà passés à la parole (ligne SAY commencée). */
  private taken = 0;
  private current: Tag | null = null;
  private sayBuf = "";
  private chatBuf = "";
  private taskBuf = "";
  private sawTag = false;
  private plain = "";

  constructor(private fallback: "say" | "chat") {}

  /** Un morceau du flux → les événements prêts. */
  push(delta: string): ReflexEvent[] {
    const out: ReflexEvent[] = [];
    this.pending += delta;
    let nl: number;
    while ((nl = this.pending.indexOf("\n")) >= 0) {
      const line = this.pending.slice(0, nl);
      this.pending = this.pending.slice(nl + 1);
      this.finishLine(line, out);
      this.taken = 0;
    }
    this.peek(out);
    return out;
  }

  /** La fin du flux : ce qui restait. */
  end(): ReflexEvent[] {
    const out: ReflexEvent[] = [];
    if (this.pending) { this.finishLine(this.pending, out); this.pending = ""; this.taken = 0; }
    this.close(out);
    if (!this.sawTag && this.plain.trim()) {
      const text = this.plain.trim();
      if (/^silent\.?$/i.test(text)) out.push({ type: "silent" });
      else if (this.fallback === "say") this.sayAll(speakable(text), out);
      else out.push({ type: "chat", text });
    }
    return out;
  }

  /** Une ligne complète. */
  private finishLine(line: string, out: ReflexEvent[]) {
    if (this.taken > 0) {
      // La suite d'une ligne SAY déjà commencée : collée telle quelle (le
      // découpage du flux peut tomber au milieu d'un mot).
      this.sayBuf += line.slice(this.taken);
      this.flushSay(out, true);
      return;
    }
    const m = TAG.exec(line);
    if (m) {
      this.close(out);
      this.sawTag = true;
      const tag = m[1].toUpperCase() as Tag;
      if (tag === "SILENT") { out.push({ type: "silent" }); return; }
      this.current = tag;
      this.append(line.slice(m[0].length), out, true);
      return;
    }
    if (!this.sawTag) { this.plain += `${line}\n`; return; }
    this.append(line, out, true);
  }

  /** La ligne en cours : seule une ligne SAY peut déjà être dite. */
  private peek(out: ReflexEvent[]) {
    const line = this.pending;
    if (!line) return;
    if (this.taken === 0) {
      const m = SAY_OPEN.exec(line);
      if (!m) return;
      this.close(out);
      this.sawTag = true;
      this.current = "SAY";
      this.taken = m[0].length;
    }
    if (line.length > this.taken) {
      this.sayBuf += line.slice(this.taken);
      this.taken = line.length;
      this.flushSay(out, false);
    }
  }

  private append(text: string, out: ReflexEvent[], lineDone: boolean) {
    if (this.current === "SAY") {
      this.sayBuf += `${this.sayBuf ? " " : ""}${text}`;
      this.flushSay(out, lineDone);
    } else if (this.current === "CHAT") this.chatBuf += `${this.chatBuf ? "\n" : ""}${text}`;
    else if (this.current === "TASK") this.taskBuf += `${this.taskBuf ? " " : ""}${text}`;
  }

  private sayAll(text: string, out: ReflexEvent[]) {
    const { sentences, rest } = splitSentences(`${text} `);
    for (const s of [...sentences, rest.trim()]) {
      const clean = speakable(s);
      if (clean) out.push({ type: "say", sentence: clean });
    }
  }

  /** Les phrases complètes partent ; `all` : la fin de ligne termine aussi la dernière. */
  private flushSay(out: ReflexEvent[], all: boolean) {
    const { sentences, rest } = splitSentences(this.sayBuf);
    for (const s of sentences) {
      const clean = speakable(s);
      if (clean) out.push({ type: "say", sentence: clean });
    }
    this.sayBuf = rest;
    if (all && this.sayBuf.trim()) {
      const clean = speakable(this.sayBuf);
      if (clean) out.push({ type: "say", sentence: clean });
      this.sayBuf = "";
    }
  }

  private close(out: ReflexEvent[]) {
    if (this.sayBuf.trim()) this.flushSay(out, true);
    this.sayBuf = "";
    if (this.chatBuf.trim()) out.push({ type: "chat", text: this.chatBuf.trim() });
    this.chatBuf = "";
    if (this.taskBuf.trim()) out.push({ type: "task", text: this.taskBuf.trim() });
    this.taskBuf = "";
    this.current = null;
  }
}

/** Tout le flux d'un coup (tests, réponses non diffusées). */
export function parseReflex(text: string, fallback: "say" | "chat"): ReflexEvent[] {
  const p = new ReflexParser(fallback);
  return [...p.push(text), ...p.end()];
}
