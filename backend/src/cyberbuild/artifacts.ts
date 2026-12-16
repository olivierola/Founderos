// Les œuvres d'un projet Cyberbuild et leurs versions.
//
// Une œuvre a un format (svg, html, diagram, scene3d, image), une taille (en
// px ou en mm, souvent d'après un préset) et des versions : chaque passage
// d'un agent ou retouche en ajoute une, rien ne s'écrase. Le contenu est
// vérifié avant d'être gardé (SVG bien formé, sans script ; JSON de scène
// lisible ; Mermaid reconnu), et l'erreur revient à l'agent pour qu'il corrige.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderHtmlInspect, renderHtmlPdf, renderHtmlPng, type RenderIssue } from "../suite/render.ts";
import { assetRefs, inlineAssets } from "./assets.ts";
import { sceneHtml } from "./scene.ts";
import { presetOf } from "./disciplines.ts";
import { admin, getArtifact, insert, latestVersion, updateArtifact, type ArtifactRow, type Format, type ProjectRow, type VersionRow } from "./store.ts";

export const FORMATS: Format[] = ["svg", "html", "diagram", "scene3d", "image"];
const SCENE_TYPES = new Set(["box", "roundedBox", "sphere", "cylinder", "cone", "torus", "capsule", "plane", "lathe", "extrude", "group"]);
const MERMAID = /^(flowchart|graph|sequenceDiagram|classDiagram|erDiagram|stateDiagram(-v2)?|gantt|pie|mindmap|timeline|journey|quadrantChart|gitGraph|requirementDiagram|C4Context|sankey-beta|xychart-beta|block-beta|architecture-beta|kanban)\b/;

/** Retire ce qui exécuterait du code dans un SVG ou un HTML. */
export function sanitize(format: Format, content: string): { content: string; warnings: string[] } {
  const warnings: string[] = [];
  let out = content.replace(/^﻿/, "").trim();
  // Un agent entoure parfois son œuvre de ```…``` : on garde le dedans.
  const fenced = out.match(/^```[\w-]*\s*\n([\s\S]*?)\n```\s*$/);
  if (fenced) out = fenced[1]!.trim();
  if (format === "svg" || format === "html") {
    const before = out;
    out = out.replace(/<script[\s\S]*?<\/script\s*>/gi, "").replace(/<script[^>]*\/>/gi, "");
    out = out.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    out = out.replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "$1=$2#$2");
    if (out !== before) warnings.push("scripts et gestionnaires d'événements retirés (une œuvre est statique)");
  }
  if (format === "scene3d") {
    const fixed = normalizeScene(out);
    if (fixed) { out = fixed; warnings.push("scène remise sous la forme attendue (une liste « objects » à la racine)"); }
  }
  return { content: out, warnings };
}

/** Une scène sous une forme voisine (enveloppée dans « scene », liste nue, liste nommée autrement) ramenée à { objects: [...] } ; null si rien à changer. */
export function normalizeScene(raw: string): string | null {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  let s: Record<string, unknown>;
  if (Array.isArray(v)) s = { objects: v };
  else if (v && typeof v === "object") s = v as Record<string, unknown>;
  else return null;
  if (Array.isArray(s.objects) && s.objects.length) return s === v ? null : JSON.stringify(s, null, 2);
  for (const k of ["scene", "scene3d", "data", "root"]) {
    const inner = s[k];
    if (inner && typeof inner === "object" && !Array.isArray(inner)) { s = { ...s, ...(inner as Record<string, unknown>) }; delete s[k]; break; }
  }
  if (!Array.isArray(s.objects) || !s.objects.length) {
    const k = ["children", "meshes", "items", "elements", "shapes", "models", "parts"].find((x) => Array.isArray(s[x]) && (s[x] as unknown[]).length);
    if (k) { s = { ...s, objects: s[k] }; delete s[k]; }
  }
  return Array.isArray(s.objects) && s.objects.length ? JSON.stringify(s, null, 2) : null;
}

/** Un XML bien formé, à peu près : les balises ouvertes se ferment dans l'ordre. */
export function xmlProblem(text: string): string | null {
  // Au-delà, le contrôle coûterait trop : le rendu dira si le fichier est cassé.
  if (text.length > 600_000) return null;
  const stack: string[] = [];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/?([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!m[1]) continue;
    const name = m[1];
    if (m[0].startsWith("</")) {
      const open = stack.pop();
      if (open !== name) return open ? `</${name}> ferme <${open}> (vers le caractère ${m.index})` : `</${name}> sans balise ouvrante`;
    } else if (!m[3]) stack.push(name);
  }
  return stack.length ? `<${stack[stack.length - 1]}> n'est pas fermée` : null;
}

function sceneProblem(raw: string): string | null {
  let scene: Record<string, unknown>;
  try { scene = JSON.parse(raw) as Record<string, unknown>; } catch (e) { return `JSON illisible : ${e instanceof Error ? e.message : e}`; }
  if (!Array.isArray(scene.objects) || !scene.objects.length) return `la scène n'a pas d'objets : il faut une liste "objects": [...] à la racine du JSON (clés trouvées : ${Object.keys(scene ?? {}).slice(0, 12).join(", ") || "aucune"})`;
  let count = 0;
  const walk = (list: unknown[], at: string): string | null => {
    for (const [i, o] of list.entries()) {
      count++;
      if (count > 800) return "plus de 800 objets : simplifie";
      const obj = (o ?? {}) as Record<string, unknown>;
      if (!SCENE_TYPES.has(String(obj.type))) return `${at}[${i}] : type inconnu « ${String(obj.type)} »`;
      if (obj.type === "group" && Array.isArray(obj.children)) { const p = walk(obj.children, `${at}[${i}].children`); if (p) return p; }
      if (obj.type === "lathe" && !(Array.isArray(obj.points) && obj.points.length >= 2)) return `${at}[${i}] : un lathe demande des points [[r,y],…]`;
      if (obj.type === "extrude" && !(Array.isArray(obj.shape) && obj.shape.length >= 3)) return `${at}[${i}] : un extrude demande une shape [[x,y],…]`;
    }
    return null;
  };
  return walk(scene.objects as unknown[], "objects");
}

/** Le contenu est-il gardable ? Le message dit à l'agent quoi corriger. */
export function validate(format: Format, content: string): string | null {
  if (!content.trim()) return "contenu vide";
  if (content.length > 2_000_000) return "contenu trop lourd (2 Mo au plus) : simplifie les tracés ou passe par une image";
  switch (format) {
    case "svg":
      if (!/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(content)) return "un SVG commence par <svg …> (après un éventuel <?xml ?>)";
      if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(content)) return "il manque xmlns=\"http://www.w3.org/2000/svg\" sur <svg>";
      return xmlProblem(content);
    case "html":
      return /<(html|body|div|section|main)[\s>]/i.test(content) ? null : "un document HTML (<html>…<body>…) est attendu";
    case "diagram": {
      const first = content.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("%%"));
      return first && MERMAID.test(first) ? null : `Mermaid non reconnu : la première ligne utile (« ${(first ?? "").slice(0, 40)} ») doit nommer le type de schéma (flowchart TD, sequenceDiagram…)`;
    }
    case "scene3d": return sceneProblem(content);
    case "image": return /^cyber-asset:[0-9a-f-]{36}$/i.test(content.trim()) ? null : "une œuvre image a pour contenu « cyber-asset:ID » (l'image de generate_image)";
  }
}

export function sizeOf(a: Pick<ArtifactRow, "width" | "height" | "unit" | "preset" | "format">): { width: number; height: number; unit: "px" | "mm" } {
  const p = presetOf(a.preset);
  return {
    width: Number(a.width) || p?.width || (a.format === "diagram" || a.format === "scene3d" ? 1600 : 1080),
    height: Number(a.height) || p?.height || (a.format === "diagram" || a.format === "scene3d" ? 1000 : 1080),
    unit: a.unit || p?.unit || "px",
  };
}

export async function createArtifact(project: ProjectRow, input: { name: string; format?: string; preset?: string | null; width?: number; height?: number; unit?: string; parentId?: string | null; userId: string | null; discipline?: string }): Promise<ArtifactRow> {
  const preset = presetOf(input.preset);
  const format = (FORMATS as string[]).includes(String(input.format)) ? input.format as Format : preset?.format ?? "svg";
  const unit = input.unit === "mm" || input.unit === "px" ? input.unit : preset?.unit ?? "px";
  const { count } = await admin().from("cb_artifacts").select("id", { count: "exact", head: true }).eq("project_id", project.id);
  return insert<ArtifactRow>("cb_artifacts", {
    project_id: project.id, name: (input.name || "Sans titre").trim().slice(0, 120), format,
    discipline: input.discipline ?? (project.discipline === "mixed" ? "graphic" : project.discipline),
    width: Number(input.width) > 0 ? Number(input.width) : preset?.width ?? sizeOf({ width: null, height: null, unit, preset: null, format }).width,
    height: Number(input.height) > 0 ? Number(input.height) : preset?.height ?? sizeOf({ width: null, height: null, unit, preset: null, format }).height,
    unit, preset: preset ? input.preset : null, parent_id: input.parentId ?? null, position: count ?? 0, created_by: input.userId,
  });
}

/** Une nouvelle version (le numéro suit la dernière). */
export async function writeVersion(artifactId: string, raw: string, meta: { note?: string | null; jobId?: string | null; agentId?: string | null; userId?: string | null }): Promise<{ version: VersionRow; warnings: string[] }> {
  const a = await getArtifact(artifactId);
  const { content, warnings } = sanitize(a.format, raw);
  const problem = validate(a.format, content);
  if (problem) throw new Error(problem);
  for (let attempt = 0; attempt < 3; attempt++) {
    const last = await latestVersion(a.id);
    const n = (last?.version ?? 0) + 1;
    const { data, error } = await admin().from("cb_versions").insert({
      artifact_id: a.id, version: n, content, note: meta.note?.slice(0, 500) ?? null, job_id: meta.jobId ?? null, agent_id: meta.agentId ?? null, user_id: meta.userId ?? null,
    }).select("*").single();
    if (!error) {
      await updateArtifact(a.id, { version: n, ...(a.status === "approved" ? { status: "review" as const } : {}) });
      return { version: data as VersionRow, warnings };
    }
    if (!/duplicate|unique/i.test(error.message)) throw new Error(error.message);
  }
  throw new Error("version en conflit, réessaie");
}

/** Une retouche exacte : un passage remplacé par un autre (une seule occurrence). */
export async function editVersion(artifactId: string, oldText: string, newText: string, meta: { note?: string | null; jobId?: string | null; agentId?: string | null; userId?: string | null }) {
  const last = await latestVersion(artifactId);
  if (!last) throw new Error("l'œuvre n'a pas encore de contenu : write_artifact d'abord");
  if (!oldText) throw new Error("old_text est vide");
  const n = last.content.split(oldText).length - 1;
  if (n > 1) throw new Error(`old_text apparaît ${n} fois : ajoute du contexte pour qu'il soit unique`);
  if (n === 1) return writeVersion(artifactId, last.content.replace(oldText, newText), meta);
  // Les modèles recopient mal les espaces et les retours à la ligne : une
  // correspondance unique, espaces souples, vaut l'exacte.
  const tokens = oldText.trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const found = tokens.length ? [...last.content.matchAll(new RegExp(tokens.join("\\s+"), "g"))] : [];
  if (found.length === 1) {
    const m = found[0]!;
    return writeVersion(artifactId, last.content.slice(0, m.index) + newText + last.content.slice(m.index! + m[0].length), meta);
  }
  if (found.length > 1) throw new Error(`old_text apparaît ${found.length} fois : ajoute du contexte pour qu'il soit unique`);
  const probe = oldText.split("\n").map((l) => l.trim()).find((l) => l.length >= 8)?.slice(0, 40);
  const near = probe ? last.content.split("\n").find((l) => l.includes(probe)) : undefined;
  throw new Error(`old_text introuvable dans la version ${last.version}${near ? `. La ligne la plus proche : ${near.trim().slice(0, 300)}` : " (relis-la avec read_artifact)"}`);
}

// ── Le rendu côté serveur (critique, vignettes, PNG et PDF) ─────────────────

let mermaidJs: string | null | undefined;
function mermaidScript(): string | null {
  if (mermaidJs !== undefined) return mermaidJs;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const f = path.join(dir, "node_modules", "mermaid", "dist", "mermaid.min.js");
    if (existsSync(f)) return (mermaidJs = readFileSync(f, "utf8"));
    dir = path.dirname(dir);
  }
  return (mermaidJs = null);
}

const pxOf = (n: number, unit: "px" | "mm") => (unit === "mm" ? n * 96 / 25.4 : n);

/** Un document HTML autonome qui montre l'œuvre à sa taille ; null si le format ne se rend pas ici (3D sans la source du Studio, schéma sans Mermaid). */
export async function standaloneHtml(project: ProjectRow, a: ArtifactRow, content: string): Promise<string | null> {
  const size = sizeOf(a);
  const w = Math.round(pxOf(size.width, size.unit)), h = Math.round(pxOf(size.height, size.unit));
  const body = await inlineAssets(content, project.workspace_id);
  // data-wait : la page signale elle-même la fin du rendu (data-ready ou data-error).
  const shell = (inner: string, extra = "", wait = false) => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff;width:${w}px;height:${h}px;overflow:hidden}${extra}</style></head><body${wait ? " data-wait=\"1\"" : ""}>${inner}</body></html>`;
  switch (a.format) {
    case "svg": return shell(body, `svg{display:block;width:${w}px;height:${h}px}`);
    case "html": return body;
    case "image": return shell(`<img src="${body.trim()}" style="width:100%;height:100%;object-fit:contain;display:block">`);
    case "diagram": {
      const js = mermaidScript();
      if (!js) return null;
      // mermaid.render dans un div (un <pre> donnerait sa police à chasse fixe
      // aux libellés, que Mermaid a mesurés dans une autre : textes coupés), puis
      // une taille explicite tirée du viewBox (sans elle, le SVG s'effondre à 0).
      const code = JSON.stringify(body).replace(/</g, "\\u003c");
      return shell(`<div id="d" style="width:${w}px;height:${h}px;display:flex;align-items:center;justify-content:center"></div><script>${js.replace(/<\/script/gi, "<\\/script")}</script><script>
mermaid.initialize({startOnLoad:false,securityLevel:"strict"});
mermaid.render("cb-diagram",${code}).then(function(r){var d=document.getElementById("d");d.innerHTML=r.svg;var s=d.querySelector("svg");if(s){var vb=s.viewBox&&s.viewBox.baseVal;if(vb&&vb.width&&vb.height){var k=Math.min((${w}-80)/vb.width,(${h}-80)/vb.height,3);s.removeAttribute("width");s.removeAttribute("height");s.style.maxWidth="none";s.style.width=Math.round(vb.width*k)+"px";s.style.height=Math.round(vb.height*k)+"px"}}document.body.dataset.ready="1"}).catch(function(e){document.body.dataset.error="le schéma Mermaid ne se construit pas : "+String(e&&e.message||e).slice(0,300)});
</script>`, "body{font-family:Inter,Arial,Helvetica,sans-serif}", true);
    }
    case "scene3d": return sceneHtml(body, w, h);
  }
}

export async function renderArtifact(project: ProjectRow, a: ArtifactRow, opts: { version?: number; as: "png" | "pdf"; scale?: number }): Promise<Buffer> {
  const v = await latestVersion(a.id, opts.version);
  if (!v) throw new Error("l'œuvre n'a pas encore de contenu");
  const html = await standaloneHtml(project, a, v.content);
  if (!html) throw new Error(a.format === "scene3d" ? "le rendu 3D serveur n'est pas disponible ici : export PNG ou glTF depuis le Studio" : "Mermaid introuvable sur ce serveur pour rendre le schéma");
  const size = sizeOf(a);
  if (opts.as === "pdf") return renderHtmlPdf(html, size);
  return renderHtmlPng(html, { width: pxOf(size.width, size.unit), height: pxOf(size.height, size.unit), scale: opts.scale ?? 1 });
}

/** La plus petite hauteur de texte lisible sur le support, dans l'unité du cadre (null : on ne juge pas, un logo par exemple). */
export function minTextFor(a: Pick<ArtifactRow, "preset" | "unit" | "discipline">): number | null {
  if (a.unit === "mm") return a.discipline === "technical" ? 2.5 : 1.8;
  switch (a.preset) {
    case "social_square": case "linkedin": return 22;
    case "story": return 26;
    case "slide": return 20;
    case "banner": return 14;
    case "email": return 13;
    case "diagram": return 11;
    default: return null;
  }
}

/** Le rendu PNG à taille réelle, avec les défauts mesurés (pour la critique, l'agent et les contrôles du Studio). content : un brouillon à contrôler au lieu d'une version. */
export async function inspectArtifact(project: ProjectRow, a: ArtifactRow, opts: { version?: number; content?: string } = {}): Promise<{ png: Buffer; issues: RenderIssue[] }> {
  let content = opts.content;
  if (content === undefined) {
    const v = await latestVersion(a.id, opts.version);
    if (!v) throw new Error("l'œuvre n'a pas encore de contenu");
    content = v.content;
  }
  const html = await standaloneHtml(project, a, sanitize(a.format, content).content);
  if (!html) throw new Error("format rendu dans le Studio seulement");
  const size = sizeOf(a);
  return renderHtmlInspect(html, { width: pxOf(size.width, size.unit), height: pxOf(size.height, size.unit), unit: size.unit, minText: a.format === "scene3d" ? null : minTextFor({ ...a, unit: size.unit }) });
}

/** Les images qu'une œuvre cite (pour vérifier qu'elles existent). */
export const citedAssets = assetRefs;
