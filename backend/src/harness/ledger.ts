// Le registre des appels qui agissent dehors (docs/harness-opencode/06).
//
// Le harnais reprend une session après un redémarrage du backend. Un appel
// d'outil qui ÉCRIT dehors (e-mail, publication, connecteur, commande) ne doit
// alors jamais partir deux fois. Avant chaque appel de ce genre, sa clé (session
// + identifiant d'appel) est notée « lancée » et écrite sur disque (fsync) ;
// après, « faite » avec son résultat.
//
//   déjà faite      le résultat enregistré est rendu, l'outil ne repart pas ;
//   lancée sans fin le processus est mort pendant l'appel : on ne sait pas s'il
//                   a abouti. Jamais de rejeu automatique : l'agent reçoit une
//                   erreur qui lui demande de vérifier (ou de demander) avant
//                   de refaire.
//
// Le registre vit sur le volume du harnais, à côté des sessions du SDK (même
// durabilité que les sessions qu'il protège) : <dataDir>/ledger/<session>.jsonl.

import { mkdir, open, readFile, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { quiet } from "./quiet.ts";

type Entry = { k: string; s: "started" | "done"; r?: string; tool?: string; at: string };

export type LedgerVerdict =
  | { state: "new" }
  | { state: "done"; result: string }
  | { state: "uncertain"; tool: string };

export interface CallLedger {
  begin(sessionId: string, callId: string, tool: string): Promise<LedgerVerdict>;
  end(sessionId: string, callId: string, result: string): Promise<void>;
}

const RETENTION_MS = 14 * 24 * 3600_000;
const safe = (s: string) => String(s).replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 120) || "session";

export function callLedger(dataDir: string): CallLedger {
  const dir = path.join(dataDir, "ledger");
  const ready = mkdir(dir, { recursive: true }).then(() => sweep(dir)).catch(quiet("harness/ledger"));
  const cache = new Map<string, Map<string, Entry>>();

  const fileOf = (sessionId: string) => path.join(dir, `${safe(sessionId)}.jsonl`);

  async function load(sessionId: string): Promise<Map<string, Entry>> {
    let m = cache.get(sessionId);
    if (m) return m;
    m = new Map();
    const raw = await readFile(fileOf(sessionId), "utf8").catch(() => "");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as Entry;
        const prev = m.get(e.k);
        m.set(e.k, e.s === "done" || !prev ? e : prev);
      } catch { /* ligne coupée par un arrêt brutal : ignorée */ }
    }
    cache.set(sessionId, m);
    while (cache.size > 256) cache.delete(cache.keys().next().value as string);
    return m;
  }

  async function append(sessionId: string, e: Entry): Promise<void> {
    const fh = await open(fileOf(sessionId), "a");
    try {
      await fh.write(`${JSON.stringify(e)}\n`);
      await fh.sync();
    } finally {
      await fh.close();
    }
  }

  return {
    async begin(sessionId, callId, tool) {
      await ready;
      const m = await load(sessionId);
      const prev = m.get(callId);
      if (prev?.s === "done") return { state: "done", result: prev.r ?? "" };
      if (prev?.s === "started") return { state: "uncertain", tool: prev.tool ?? tool };
      const e: Entry = { k: callId, s: "started", tool, at: new Date().toISOString() };
      await append(sessionId, e);
      m.set(callId, e);
      return { state: "new" };
    },
    async end(sessionId, callId, result) {
      const m = await load(sessionId);
      const e: Entry = { k: callId, s: "done", r: result.slice(0, 4000), at: new Date().toISOString() };
      await append(sessionId, e);
      m.set(callId, e);
    },
  };
}

/** Le message rendu au modèle pour un appel dont l'issue est inconnue. */
export const uncertainResult = (tool: string) =>
  `ERROR: état incertain. L'action ${tool} avait été lancée juste avant un redémarrage du serveur, et on ne sait pas si elle a abouti. ` +
  "Ne la relance pas à l'aveugle : vérifie d'abord si elle a eu lieu (une lecture : boîte d'envoi, liste, historique), ou demande à la personne. " +
  "Ne la refais que si tu as la preuve qu'elle n'a pas eu lieu.";

async function sweep(dir: string): Promise<void> {
  const now = Date.now();
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const file = path.join(dir, name);
    const s = await stat(file).catch(() => null);
    if (s && now - s.mtimeMs > RETENTION_MS) await unlink(file).catch(quiet("harness/ledger"));
  }
}
