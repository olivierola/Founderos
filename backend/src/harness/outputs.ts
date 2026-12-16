// Les sorties complètes des outils, hors du contexte (docs/harness-opencode/06).
//
// Un résultat trop long pour le transcrit (une page, un export, une liste de
// 400 lignes) n'entre qu'en extrait ; un vieux résultat purgé du contexte n'y
// laisse qu'un renvoi. Dans les deux cas, la version complète est gardée ici,
// sur le disque du harnais (le même volume que les sessions du SDK), et se
// relit avec l'outil read_tool_output : par tranche, ou les lignes qui
// contiennent des mots donnés.
//
//   <dataDir>/outputs/<ref>.txt   le texte complet (400 000 caractères au plus)
//   <dataDir>/outputs/<ref>.json  ce qu'il est : outil, run, taille, date
//
// Les fichiers de plus de 14 jours sont effacés au démarrage.

import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { quiet } from "./quiet.ts";

export const OUTPUT_MAX_CHARS = 400_000;
const RETENTION_MS = 14 * 24 * 3600_000;
const REF = /^o-[0-9a-f]{16}$/;

export interface OutputStore {
  save(input: { tool: string; text: string; runId?: string | null; key?: string }): Promise<string>;
  read(ref: string, opts?: { offset?: number; limit?: number; query?: string }): Promise<string>;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function outputStore(dataDir: string): OutputStore {
  const dir = path.join(dataDir, "outputs");
  const ready = mkdir(dir, { recursive: true }).then(() => sweep(dir)).catch(quiet("harness/outputs"));
  return {
    async save({ tool, text, runId, key }) {
      await ready;
      // Une clé stable (identifiant d'appel) donne la même référence : une purge rejouée ne duplique rien.
      const ref = `o-${key ? createHash("sha256").update(key).digest("hex").slice(0, 16) : randomBytes(8).toString("hex")}`;
      const body = text.slice(0, OUTPUT_MAX_CHARS);
      await writeFile(path.join(dir, `${ref}.txt`), body, "utf8");
      await writeFile(path.join(dir, `${ref}.json`), JSON.stringify({ tool, run_id: runId ?? null, size: text.length, at: new Date().toISOString() }), "utf8");
      return ref;
    },
    async read(ref, opts = {}) {
      if (!REF.test(ref)) return `ERROR: référence inconnue « ${String(ref).slice(0, 40)} ». Elle a la forme o-0123456789abcdef.`;
      await ready;
      let full: string;
      try {
        full = await readFile(path.join(dir, `${ref}.txt`), "utf8");
      } catch {
        return `ERROR: la sortie ${ref} n'est plus conservée (effacée après 14 jours, ou jamais enregistrée).`;
      }
      const limit = Math.min(Math.max(500, Number(opts.limit) || 8000), 20_000);
      const query = String(opts.query ?? "").trim();
      if (query) {
        const words = fold(query).split(/\s+/).filter((w) => w.length > 1);
        const lines = full.split("\n");
        const hits: string[] = [];
        let size = 0;
        for (let i = 0; i < lines.length && size < limit; i++) {
          const l = fold(lines[i]);
          if (!words.some((w) => l.includes(w))) continue;
          const line = `${i + 1}: ${lines[i].slice(0, 600)}`;
          hits.push(line);
          size += line.length + 1;
        }
        if (!hits.length) return `Aucune ligne de ${ref} ne contient « ${query} » (${full.length} caractères, ${lines.length} lignes).`;
        return `Lignes de ${ref} qui contiennent « ${query} » (numéro: texte) :\n${hits.join("\n")}`;
      }
      const offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
      const slice = full.slice(offset, offset + limit);
      const end = offset + slice.length;
      const more = end < full.length ? `\n\n[… suite : read_tool_output(ref="${ref}", offset=${end})]` : "\n\n[fin de la sortie]";
      return `[${ref} : caractères ${offset} à ${end} sur ${full.length}]\n${slice}${more}`;
    },
  };
}

async function sweep(dir: string): Promise<void> {
  const now = Date.now();
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const file = path.join(dir, name);
    const s = await stat(file).catch(() => null);
    if (s && now - s.mtimeMs > RETENTION_MS) await unlink(file).catch(quiet("harness/outputs"));
  }
}

/** La définition de l'outil read_tool_output (noyau de l'outillage). */
export const READ_OUTPUT_TOOL = {
  name: "read_tool_output",
  description:
    "Relire une sortie d'outil conservée en entier hors du contexte (référence o-…, donnée quand un résultat a été coupé ou retiré du contexte). " +
    "Par tranche (offset, limit) ou seulement les lignes qui contiennent des mots (query).",
  input: {
    type: "object",
    properties: {
      ref: { type: "string", description: "La référence, de la forme o-0123456789abcdef." },
      offset: { type: "number", description: "Le premier caractère à lire (défaut 0)." },
      limit: { type: "number", description: "Caractères à lire (défaut 8000, max 20000)." },
      query: { type: "string", description: "Des mots à chercher : rend les lignes qui en contiennent un." },
    },
    required: ["ref"],
    additionalProperties: false,
  },
} as const;
