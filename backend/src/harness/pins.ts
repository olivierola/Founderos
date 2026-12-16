// L'épinglage des outils venus d'un serveur (MCP, connecteurs sur mesure) :
// docs/harness-opencode/06.
//
// Un serveur MCP peut changer la description ou le schéma d'un outil entre deux
// chargements (« empoisonnement d'outil » : une consigne glissée dans une
// description). À chaque chargement de l'outillage d'un agent, l'empreinte de
// chaque outil extérieur est comparée à celle gardée la fois d'avant ; un
// changement est signalé (incident de gouvernance), puis la nouvelle empreinte
// devient la référence. Un outil nouveau ou retiré n'est pas une alerte.
//
//   <dataDir>/pins/<agent>.json   { nom de l'outil : { d: empreinte de la description, s: du schéma } }

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { safeSegment } from "./host.ts";

/** Les outils dont la définition vient d'un tiers. */
export const PINNED_TOOL = /^(mcp_|ext_|custom_)/;

type Pin = { d: string; s: string };
export interface PinChange {
  name: string;
  what: "description" | "schéma" | "description et schéma";
}

const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v ?? "")).digest("hex").slice(0, 16);

/** Compare les définitions aux empreintes gardées ; rend les changements et les nouvelles empreintes. */
export function diffPins(
  previous: Record<string, Pin>, defs: Array<{ name: string; description?: string; parameters?: unknown }>,
): { changed: PinChange[]; next: Record<string, Pin> } {
  // Un outil absent ce coup-ci (serveur arrêté) garde son empreinte : à son retour, il est comparé.
  const next: Record<string, Pin> = { ...previous };
  const changed: PinChange[] = [];
  for (const d of defs) {
    if (!PINNED_TOOL.test(d.name)) continue;
    const pin = { d: sha(d.description ?? ""), s: sha(d.parameters ?? {}) };
    next[d.name] = pin;
    const old = previous[d.name];
    if (!old) continue;
    const desc = old.d !== pin.d;
    const schema = old.s !== pin.s;
    if (desc || schema) changed.push({ name: d.name, what: desc && schema ? "description et schéma" : desc ? "description" : "schéma" });
  }
  return { changed, next };
}

export async function checkToolPins(
  dataDir: string, agentId: string, defs: Array<{ name: string; description?: string; parameters?: unknown }>,
  onChange: (changed: PinChange[]) => Promise<void>,
): Promise<PinChange[]> {
  const dir = path.join(dataDir, "pins");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${safeSegment(agentId)}.json`);
  const previous = JSON.parse(await readFile(file, "utf8").catch(() => "{}")) as Record<string, Pin>;
  const { changed, next } = diffPins(previous, defs);
  if (!Object.keys(next).length && !Object.keys(previous).length) return [];
  if (changed.length) await onChange(changed);
  await writeFile(file, JSON.stringify(next), "utf8");
  return changed;
}
