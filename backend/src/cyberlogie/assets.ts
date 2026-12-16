// Les images de Cyberlogie : une maquette, une capture, un croquis ou un logo
// joint à la discussion (ou à la demande de l'accueil). Le fichier reste dans
// le dossier de données ; un modèle de vision l'écrit pour les agents (qui
// travaillent souvent sans vision), et cette description part avec les tâches.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { decodeImage, dimensions, extOf, palette, signFile } from "../suite/media.ts";
import { describeImage } from "../suite/vision.ts";
import { cfg, safeId } from "./config.ts";
import { admin, insert } from "./store.ts";

export interface AssetRow {
  id: string; workspace_id: string; app_id: string | null; kind: "reference" | "screenshot"; name: string; mime: string; size: number;
  width: number | null; height: number | null; file: string; status: "analyzing" | "ready" | "failed"; description: string | null;
  palette: string[]; created_by: string | null; created_at: string;
}

const dirOf = (workspaceId: string) => path.join(cfg.dataDir(), "assets", safeId(workspaceId));

/** Ce que l'API montre d'une image : la ligne, et son lien signé (relatif à /cyberlogie/v1). */
export const publicAsset = (a: AssetRow) => ({ ...a, file: undefined, url: `/files/${a.id}?k=${signFile("cl", a.id)}` });

export async function getAsset(id: string): Promise<AssetRow> {
  const { data } = await admin().from("cl_assets").select("*").eq("id", id).maybeSingle();
  if (!data) throw new Error("image introuvable");
  return data as AssetRow;
}

export async function assetBytes(a: AssetRow): Promise<Buffer> {
  return readFile(path.join(cfg.dataDir(), a.file));
}

/** Enregistre une image (data URL) et lance sa description. */
export async function saveAsset(input: { workspaceId: string; appId: string | null; userId: string | null; name: string; data?: string; bytes?: Buffer; kind?: AssetRow["kind"]; hint?: string; describe?: boolean }): Promise<AssetRow> {
  const { bytes, mime } = input.bytes ? { bytes: input.bytes, mime: "image/png" } : decodeImage(input.data ?? "");
  const id = randomUUID();
  const dir = dirOf(input.workspaceId);
  await mkdir(dir, { recursive: true });
  const rel = path.relative(cfg.dataDir(), path.join(dir, `${id}.${extOf(mime)}`)).replace(/\\/g, "/");
  await writeFile(path.join(cfg.dataDir(), rel), bytes);
  const dims = dimensions(bytes, mime);
  const row = await insert<AssetRow>("cl_assets", {
    id, workspace_id: input.workspaceId, app_id: input.appId, kind: input.kind ?? "reference",
    name: (input.name || `image.${extOf(mime)}`).replace(/[\\/]/g, "_").slice(0, 120), mime, size: bytes.length,
    width: dims?.width ?? null, height: dims?.height ?? null, file: rel, status: input.describe === false ? "ready" : "analyzing",
    palette: await palette(bytes, mime), created_by: input.userId,
  });
  if (input.describe !== false) void analyzeAsset(row.id, input.hint);
  return row;
}

const analyzing = new Map<string, Promise<void>>();

/** La description par le modèle de vision (relancée à la demande). */
export function analyzeAsset(id: string, hint?: string): Promise<void> {
  const running = analyzing.get(id);
  if (running) return running;
  const job = (async () => {
    const a = await getAsset(id);
    await admin().from("cl_assets").update({ status: "analyzing" }).eq("id", a.id);
    try {
      const bytes = await assetBytes(a);
      let description = await describeImage({ bytes, mime: a.mime, label: a.name }, "software", {
        hint, usage: { workspaceId: a.workspace_id, projectId: null, feature: "cyberlogie_vision", metadata: { asset_id: a.id, app_id: a.app_id } },
      }).catch(async (e) => {
        // Un SVG sans rendu possible ici : sa source est une description.
        if (a.mime === "image/svg+xml") return `Nature : image vectorielle (SVG). Sa source :\n${bytes.toString("utf8").slice(0, 3500)}`;
        throw e;
      });
      if (a.palette.length) description += `\n\nCouleurs mesurées dans l'image : ${a.palette.join(", ")}.`;
      await admin().from("cl_assets").update({ status: "ready", description }).eq("id", a.id);
    } catch (e) {
      await admin().from("cl_assets").update({ status: "failed", description: `Description impossible : ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}` }).eq("id", a.id);
    }
  })().finally(() => analyzing.delete(id));
  analyzing.set(id, job);
  return job;
}

/** Les images d'une liste qui appartiennent à l'espace de travail (les autres sont ignorées). */
export async function ownedAssets(workspaceId: string, ids: unknown): Promise<AssetRow[]> {
  const list = (Array.isArray(ids) ? ids : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 12);
  if (!list.length) return [];
  const { data } = await admin().from("cl_assets").select("*").in("id", list).eq("workspace_id", workspaceId);
  const rows = (data ?? []) as AssetRow[];
  return list.map((id) => rows.find((r) => r.id === id)).filter((r): r is AssetRow => !!r);
}

/** Les images jointes sur l'accueil rejoignent l'application créée. */
export async function attachAssets(appId: string, assets: AssetRow[]) {
  const loose = assets.filter((a) => !a.app_id).map((a) => a.id);
  if (loose.length) await admin().from("cl_assets").update({ app_id: appId }).in("id", loose);
}

/** Attend la fin des descriptions en cours (au plus `ms`). */
export async function settle(ids: string[], ms = 60_000) {
  const pending = ids.map((id) => analyzing.get(id)).filter(Boolean) as Array<Promise<void>>;
  if (!pending.length) return;
  await Promise.race([Promise.allSettled(pending), new Promise((r) => setTimeout(r, ms))]);
}

/** Le contexte des images, écrit pour un agent : nom, identifiant, ce que la vision y a vu. */
export async function assetContext(ids: string[], opts: { wait?: boolean } = {}): Promise<string> {
  if (!ids?.length) return "";
  if (opts.wait) await settle(ids);
  const { data } = await admin().from("cl_assets").select("id, name, width, height, status, description").in("id", ids);
  const rows = (data ?? []) as Array<Pick<AssetRow, "id" | "name" | "width" | "height" | "status" | "description">>;
  if (!rows.length) return "";
  return rows.map((a) => [
    `### Image « ${a.name} » (${a.id}${a.width ? `, ${a.width}×${a.height}` : ""})`,
    a.status === "ready" && a.description ? a.description : a.status === "analyzing" ? "(description en cours)" : (a.description ?? "(pas de description)"),
  ].join("\n")).join("\n\n");
}

export async function deleteAsset(a: AssetRow) {
  await rm(path.join(cfg.dataDir(), a.file), { force: true }).catch(() => {});
  await admin().from("cl_assets").delete().eq("id", a.id);
}
