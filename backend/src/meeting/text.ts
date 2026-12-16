// Lire ce qui se dit : l'agent est-il interpellé, est-ce une question, lui
// demande-t-on de se taire ou de partir. Tout est fait sur un texte « plié »
// (minuscules, sans accents ni ponctuation), pour qu'une transcription
// approximative (« Lea », « léa, ») soit reconnue pareil.

/** Minuscules, sans accents, ponctuation remplacée par des espaces. */
export function fold(s: string): string {
  return String(s ?? "")
    .normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[’'`]/g, " ")
    .replace(/[^\p{L}\p{N}?]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Les noms auxquels l'agent répond : son nom entier, son prénom, ses alias. */
export function namesOf(agentName: string, aliases: string[] = []): string[] {
  const out = new Set<string>();
  const full = fold(agentName);
  if (full) out.add(full);
  const first = full.split(" ")[0];
  if (first && first.length >= 3) out.add(first);
  for (const a of aliases) {
    const f = fold(a);
    if (f) out.add(f);
  }
  return [...out];
}

/** Distance d'édition bornée (on ne veut savoir que « ≤ 1 »). */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Le nom apparaît-il comme mot (ou suite de mots) dans le texte plié ? Un nom
 *  d'au moins 5 lettres tolère une faute de transcription (« Bérénisse »). */
function containsName(words: string[], name: string): boolean {
  const parts = name.split(" ");
  for (let i = 0; i + parts.length <= words.length; i++) {
    let ok = true;
    for (let k = 0; k < parts.length; k++) {
      const w = words[i + k];
      const p = parts[k];
      if (w !== p && !(p.length >= 5 && withinOneEdit(w, p))) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

// « l'IA », « l'agent », « l'assistant » : une adresse seulement avec une marque
// de deuxième personne (« tu », « vous », une question), sinon c'est un sujet
// de discussion (« l'IA va changer le métier »).
const GENERIC = /\b(l ia|l agent|l assistant|the ai|the agent|the assistant)\b/;
const SECOND_PERSON = /\b(tu|toi|te|t|vous|you|your)\b|\?/;

/** L'agent est-il interpellé dans ce texte ? */
export function isAddressed(text: string, names: string[]): boolean {
  const f = fold(text);
  if (!f) return false;
  const words = f.replace(/\?/g, " ").split(" ").filter(Boolean);
  if (names.some((n) => n && containsName(words, n))) return true;
  return GENERIC.test(f) && SECOND_PERSON.test(f);
}

const INTERROGATIVE = /^(est ce|qu est ce|qu en|comment|pourquoi|combien|quand|quel|quelle|quels|quelles|qui|ou est|peux tu|pourrais tu|tu peux|tu sais|tu as|as tu|avez vous|pouvez vous|what|how|why|when|who|where|which|can you|could you|do you|did you|is there|are there)\b/;

/** Une question (point d'interrogation, ou tournure interrogative en tête). */
export function isQuestion(text: string): boolean {
  if (/\?\s*$/.test(String(text ?? "").trim())) return true;
  return INTERROGATIVE.test(fold(text));
}

const ROUND_TABLE = /\b(tour de table|qu en pensez vous|des avis|vos avis|d autres questions|quelqu un a|quelqu un veut|any thoughts|any questions|what do you all think|anyone else)\b/;

/** Un appel à tous (« tour de table », « des avis ? ») : le moment où un collègue prend la parole. */
export function isRoundTable(text: string): boolean {
  return ROUND_TABLE.test(fold(text));
}

// Pas « part » seul : « de ma part » ferait sortir l'agent.
const LEAVE = /\b(sors|sortir|sortez|quitte|quitter|quittez|pars|partir|partez|tu peux y aller|au revoir|leave|log off|drop off)\b/;
const MUTE = /\b(tais toi|taisez vous|silence|arrete de parler|arretez de parler|ne parle plus|chut|coupe ton micro|be quiet|stop talking|mute yourself)\b/;
const UNMUTE = /\b(tu peux parler|tu peux reparler|reparle|parle maintenant|vous pouvez parler|you can talk|you can speak|unmute)\b/;

/** Un ordre adressé à l'agent : partir, se taire, reprendre la parole. */
export function commandIn(text: string, names: string[]): "leave" | "mute" | "unmute" | null {
  if (!isAddressed(text, names)) return null;
  const f = fold(text);
  if (UNMUTE.test(f)) return "unmute";
  if (MUTE.test(f)) return "mute";
  if (LEAVE.test(f)) return "leave";
  return null;
}

// « M. Dupont », « p. ex. », « cf. » : un point qui ne finit pas la phrase.
const ABBREVIATION = /(?:^|[\s(])(?:\p{Lu}|m|mme|mlle|mm|dr|pr|me|st|ste|p|ex|cf|etc|vs|env|no|n°|art|fig|vol|av|bd|tel|tél)\.$/iu;

/** Une phrase prête à être dite : on coupe le flux du modèle aux fins de phrase
 *  (ponctuation suivie d'un blanc). Le reste attend la suite du flux. */
export function splitSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  const re = /[.!?…:;](?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(buffer))) {
    const end = m.index + 1;
    const candidate = buffer.slice(start, end);
    if (m[0] === "." && ABBREVIATION.test(candidate)) continue;
    const s = candidate.trim();
    if (s) sentences.push(s);
    start = end;
  }
  return { sentences, rest: buffer.slice(start).replace(/^\s+/, "") };
}

/** Ce qui se dit à l'oral : sans markdown, sans liens, sans listes, sans tirets longs. */
export function speakable(text: string): string {
  return String(text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/https?:\/\/\S+/g, "le lien dans le chat")
    .replace(/[*_#>`|]/g, "")
    .replace(/[—–]/g, ", ")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
