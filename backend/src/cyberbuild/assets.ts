// Les images d'un projet Cyberbuild : références (moodboard, croquis, photos),
// logo de la charte, images générées par les agents, rendus et captures.
// Une référence est décrite par la vision pour les agents ; une image générée
// garde sa consigne. Une œuvre cite une image par « cyber-asset:ID ».

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { generateImage, platformImageTarget, type ImageRatio } from "../edge/_shared/image-gen.ts";
import { firstFreeImageModel, openrouterCatalog, openrouterFreeOnly } from "../edge/_shared/openrouter-catalog.ts";
import { decodeImage, dimensions, extOf, palette, signFile, sniffMime } from "../suite/media.ts";
import { describeImage } from "../suite/vision.ts";
import { admin, cbCfg, getAssetRow, insert, type AssetRow } from "./store.ts";

const safe = (id: string) => String(id).replace(/[^A-Za-z0-9_-]+/g, "").slice(0, 80);

/** Ce que l'API montre : la ligne et son lien signé (relatif à /cyberbuild/v1). */
export const publicAsset = (a: AssetRow) => ({ ...a, file: undefined, url: `/files/${a.id}?k=${signFile("cb", a.id)}` });

export async function assetBytes(a: AssetRow): Promise<Buffer> {
  return readFile(path.join(cbCfg.dataDir(), a.file));
}

export async function saveAsset(input: {
  workspaceId: string; projectId: string | null; userId: string | null; name: string; data?: string; bytes?: Buffer;
  kind?: AssetRow["kind"]; hint?: string; describe?: boolean; prompt?: string; model?: string;
}): Promise<AssetRow> {
  let bytes: Buffer, mime: string;
  if (input.bytes) { bytes = input.bytes; mime = sniffMime(bytes) ?? "image/png"; } else ({ bytes, mime } = decodeImage(input.data ?? ""));
  const id = randomUUID();
  const rel = `assets/${safe(input.workspaceId)}/${id}.${extOf(mime)}`;
  await mkdir(path.dirname(path.join(cbCfg.dataDir(), rel)), { recursive: true });
  await writeFile(path.join(cbCfg.dataDir(), rel), bytes);
  const dims = dimensions(bytes, mime);
  const describe = input.describe ?? (input.kind ?? "reference") === "reference";
  const row = await insert<AssetRow>("cb_assets", {
    id, workspace_id: input.workspaceId, project_id: input.projectId, kind: input.kind ?? "reference",
    name: (input.name || `image.${extOf(mime)}`).replace(/[\\/]/g, "_").slice(0, 120), mime, size: bytes.length,
    width: dims?.width ?? null, height: dims?.height ?? null, file: rel, status: describe ? "analyzing" : "ready",
    palette: await palette(bytes, mime), prompt: input.prompt ?? null, model: input.model ?? null, created_by: input.userId,
  });
  if (describe) void analyzeAsset(row.id, input.hint);
  return row;
}

const analyzing = new Map<string, Promise<void>>();

export function analyzeAsset(id: string, hint?: string): Promise<void> {
  const running = analyzing.get(id);
  if (running) return running;
  const job = (async () => {
    const a = await getAssetRow(id);
    await admin().from("cb_assets").update({ status: "analyzing" }).eq("id", a.id);
    try {
      const bytes = await assetBytes(a);
      let description = await describeImage({ bytes, mime: a.mime, label: a.name }, "design", {
        hint, usage: { workspaceId: a.workspace_id, projectId: null, feature: "cyberbuild_vision", metadata: { asset_id: a.id, project: a.project_id } },
      }).catch((e) => {
        if (a.mime === "image/svg+xml") return `Nature : image vectorielle (SVG). Sa source :\n${bytes.toString("utf8").slice(0, 3500)}`;
        throw e;
      });
      if (a.palette.length) description += `\n\nCouleurs mesurées : ${a.palette.join(", ")}.`;
      await admin().from("cb_assets").update({ status: "ready", description }).eq("id", a.id);
    } catch (e) {
      await admin().from("cb_assets").update({ status: "failed", description: `Description impossible : ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}` }).eq("id", a.id);
    }
  })().finally(() => analyzing.delete(id));
  analyzing.set(id, job);
  return job;
}

export async function settle(ids: string[], ms = 60_000) {
  const pending = ids.map((id) => analyzing.get(id)).filter(Boolean) as Array<Promise<void>>;
  if (pending.length) await Promise.race([Promise.allSettled(pending), new Promise((r) => setTimeout(r, ms))]);
}

export async function ownedAssets(workspaceId: string, ids: unknown): Promise<AssetRow[]> {
  const list = (Array.isArray(ids) ? ids : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 16);
  if (!list.length) return [];
  const { data } = await admin().from("cb_assets").select("*").in("id", list).eq("workspace_id", workspaceId);
  const rows = (data ?? []) as AssetRow[];
  return list.map((id) => rows.find((r) => r.id === id)).filter((r): r is AssetRow => !!r);
}

export async function attachAssets(projectId: string, assets: AssetRow[]) {
  const loose = assets.filter((a) => !a.project_id).map((a) => a.id);
  if (loose.length) await admin().from("cb_assets").update({ project_id: projectId }).in("id", loose);
}

/** Les références d'un projet (ou une liste), décrites pour un agent. */
export async function referencesText(projectId: string, ids?: string[]): Promise<string> {
  let q = admin().from("cb_assets").select("id, name, kind, width, height, status, description, prompt").eq("project_id", projectId);
  q = ids?.length ? q.in("id", ids) : q.in("kind", ["reference", "logo"]);
  const { data } = await q.order("created_at").limit(12);
  const rows = (data ?? []) as Array<Pick<AssetRow, "id" | "name" | "kind" | "width" | "height" | "status" | "description" | "prompt">>;
  if (ids?.length) await settle(ids);
  return rows.map((a) => [
    `### ${a.kind === "logo" ? "Logo" : a.kind === "generated" ? "Image générée" : "Référence"} « ${a.name} » (cyber-asset:${a.id}${a.width ? `, ${a.width}×${a.height}` : ""})`,
    a.kind === "generated" ? `Consigne : ${a.prompt ?? ""}` : a.status === "ready" ? (a.description ?? "") : a.status === "analyzing" ? "(description en cours)" : (a.description ?? ""),
  ].join("\n")).join("\n\n");
}

const RATIOS: ImageRatio[] = ["1:1", "16:9", "9:16", "4:3"];

/** Une image générée par le modèle d'images de la plateforme. */
// La génération d'images marche-t-elle ? Pas de fournisseur, ou le mode
// gratuit d'OpenRouter sans modèle d'images gratuit (ils sortent vite du
// catalogue) : les agents l'apprennent avant d'essayer, et passent au vectoriel.
let imageState: { at: number; ok: boolean; reason: string | null } | null = null;

export async function imagesAvailable(): Promise<{ ok: boolean; reason: string | null }> {
  if (imageState && Date.now() - imageState.at < 10 * 60_000) return imageState;
  const target = platformImageTarget();
  let ok = !!target;
  let reason: string | null = target ? null : "aucun fournisseur d'images n'est branché (RUNWARE_API_KEY ou OPENROUTER_API_KEY)";
  if (target?.kind === "openrouter" && openrouterFreeOnly()) {
    const all = await openrouterCatalog().catch(() => null);
    if (all && !all.some((m) => m.id === target.model) && !(await firstFreeImageModel(target.model))) {
      ok = false;
      reason = "OpenRouter n'offre aucun modèle d'images gratuit en ce moment (mode gratuit : OPENROUTER_FREE_ONLY=0 pour un modèle payant, ou RUNWARE_API_KEY)";
    }
  }
  imageState = { at: Date.now(), ok, reason };
  return imageState;
}

const IMAGES_DOWN = "génération d'images indisponible";

export async function generateAsset(input: { workspaceId: string; projectId: string; userId: string | null; prompt: string; ratio?: string; name?: string }): Promise<AssetRow> {
  const state = await imagesAvailable();
  const target = platformImageTarget();
  if (!state.ok || !target) throw new Error(`${IMAGES_DOWN} : ${state.reason ?? "aucun fournisseur"}. Fais l'image en vectoriel (SVG) à la place.`);
  const ratio = (RATIOS as string[]).includes(String(input.ratio)) ? input.ratio as ImageRatio : "1:1";
  const img = await generateImage(target, input.prompt, ratio).catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    // Le modèle a disparu : plus d'essai avant la prochaine vérification.
    if (/no endpoints?|not.*(found|exist|available)|invalid model|404/i.test(msg)) imageState = { at: Date.now(), ok: false, reason: msg };
    throw new Error(`${IMAGES_DOWN} : ${msg}. Fais l'image en vectoriel (SVG) à la place.`);
  });
  return saveAsset({
    workspaceId: input.workspaceId, projectId: input.projectId, userId: input.userId, bytes: Buffer.from(img.bytes), kind: "generated",
    name: (input.name || input.prompt).slice(0, 80), describe: false, prompt: input.prompt.slice(0, 3000), model: img.model,
  });
}

/** Les « cyber-asset:ID » d'un contenu. */
export const assetRefs = (content: string) => [...new Set([...content.matchAll(/cyber-asset:([0-9a-f-]{36})/gi)].map((m) => m[1]!.toLowerCase()))];

/** Remplace les « cyber-asset:ID » par les images elles-mêmes (data URL) : pour un rendu ou un export autonome. */
export async function inlineAssets(content: string, workspaceId: string): Promise<string> {
  const refs = assetRefs(content);
  if (!refs.length) return content;
  const { data } = await admin().from("cb_assets").select("*").in("id", refs).eq("workspace_id", workspaceId);
  let out = content;
  for (const a of (data ?? []) as AssetRow[]) {
    const bytes = await assetBytes(a).catch(() => null);
    if (bytes) out = out.replaceAll(`cyber-asset:${a.id}`, `data:${a.mime};base64,${bytes.toString("base64")}`);
  }
  return out;
}

export async function deleteAsset(a: AssetRow) {
  await rm(path.join(cbCfg.dataDir(), a.file), { force: true }).catch(() => {});
  await admin().from("cb_assets").delete().eq("id", a.id);
}
