// La vision de la suite Cyber : un modèle qui regarde une image et l'écrit
// pour des agents qui ne la voient pas (une maquette, une capture, un croquis,
// un logo), compare une capture à une maquette, ou critique une œuvre.
//
// Les agents de code et de création travaillent souvent avec des modèles sans
// vision : la description devient leur contexte. L'appel passe par le compte
// de la plateforme (route « vision », repli « standard »), au même compteur.

import { logLlmUsage } from "../edge/_shared/llm-tracking.ts";
import { adaptChatBody, pinnedChatTarget, primaryModel, resolveModelAlias, routeAlias } from "../edge/_shared/llm-upstream.ts";
import { platformConnection } from "../harness/agent-profile.ts";
import { forVision } from "./media.ts";

export interface VisionImage { bytes: Buffer; mime: string; label?: string }
export interface VisionUsage { workspaceId: string | null; projectId: string | null; feature: string; metadata?: Record<string, unknown> }

/** Un appel de vision : une consigne, du texte, des images ; la réponse en texte. */
export async function visionChat(opts: { system: string; text: string; images: VisionImage[]; maxTokens?: number; usage?: VisionUsage; timeoutMs?: number }): Promise<{ content: string; model: string }> {
  const target = await pinnedChatTarget(null);
  if (!target) throw new Error("aucune connexion de modèle pour la vision (LLM_UPSTREAM)");
  const link = await platformConnection();
  const route = resolveModelAlias(routeAlias("standard", "vision"), link.routes, link.routes.standard) ?? target.model;
  const parts: Array<Record<string, unknown>> = [{ type: "text", text: opts.text }];
  for (const img of opts.images) {
    const ready = await forVision(img.bytes, img.mime);
    if (!ready) continue;
    if (img.label) parts.push({ type: "text", text: img.label });
    parts.push({ type: "image_url", image_url: { url: `data:${ready.mime};base64,${ready.bytes.toString("base64")}` } });
  }
  if (!parts.some((p) => p.type === "image_url")) throw new Error("aucune image lisible par le modèle de vision");
  // Les modèles qui raisonnent (Nemotron VL…) prennent leurs jetons de pensée
  // sur max_tokens : sans marge, la réponse arrive vide (finish « length »).
  // Une réponse vide repasse une fois par le modèle suivant de la route.
  const list = route.split(",").map((m) => m.trim()).filter(Boolean);
  const orders = list.length > 1 ? [list, [...list.slice(1), list[0]]] : [list, list];
  const openrouter = /openrouter\.ai/i.test(target.url);
  let last = "";
  for (const order of orders) {
    const json = await visionCall(target, adaptChatBody(target.url, {
      model: order.join(","),
      messages: [{ role: "system", content: opts.system }, { role: "user", content: parts }],
      max_tokens: (opts.maxTokens ?? 1400) + 3000,
      temperature: 0.2,
      ...(openrouter ? { reasoning: { effort: "low", exclude: true } } : {}),
    }), opts.timeoutMs ?? 120_000);
    const choice = json.choices?.[0];
    const msg = choice?.message?.content;
    const content = (Array.isArray(msg) ? msg.map((p: { text?: string }) => p?.text ?? "").join("") : String(msg ?? "")).trim();
    const model = String(json.model ?? primaryModel(order.join(",")));
    if (opts.usage) {
      void logLlmUsage({
        workspace_id: opts.usage.workspaceId, project_id: opts.usage.projectId, provider: "openrouter", model,
        task: "content_generation", feature: opts.usage.feature,
        usage: { prompt_tokens: Number(json.usage?.prompt_tokens ?? 0), completion_tokens: Number(json.usage?.completion_tokens ?? 0) },
        metadata: { vision: true, ...(Number(json.usage?.cost) > 0 ? { billed_usd: Number(json.usage.cost) } : {}), ...(opts.usage.metadata ?? {}) },
      }).catch(() => {});
    }
    if (content) return { content, model };
    last = `${model}${choice?.finish_reason ? `, fin « ${choice.finish_reason} »` : ""}`;
  }
  throw new Error(`le modèle de vision n'a rien répondu (${last})`);
}

async function visionCall(target: { url: string; headers: Record<string, string> }, body: Record<string, unknown>, timeoutMs: number): Promise<Record<string, any>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(target.url, { method: "POST", headers: { ...target.headers, "content-type": "application/json" }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`vision ${res.status} : ${text.slice(0, 300)}`);
    return JSON.parse(text) as Record<string, any>;
  } catch (e) {
    if (ctrl.signal.aborted) throw new Error(`le modèle de vision n'a pas répondu en ${Math.round(timeoutMs / 1000)} s`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const STYLE = "Français avec ses accents, précis, sans préambule ni formule de politesse, sans tirets longs.";

/** Pour une équipe qui construit un logiciel (Cyberlogie). */
const SOFTWARE = [
  "Tu décris une image pour une équipe d'agents développeurs qui ne la voient pas : ta description est leur seule vue.",
  "Commence par une ligne « Nature : » (maquette d'interface, capture d'écran, croquis, logo, schéma, photo, document).",
  "Puis, selon le cas : la structure de l'écran de haut en bas (zones, colonnes, proportions), chaque composant (type, contenu, état), les textes lisibles mot pour mot entre guillemets, les couleurs en hex estimé (fond, texte, primaire, accents, bordures), la typographie (famille probable, tailles relatives, graisses), les espacements, rayons et ombres, les icônes, les interactions suggérées.",
  "Termine par « Pour l'implémenter : » et trois à six consignes concrètes.",
  "450 mots au plus. " + STYLE,
].join("\n");

/** Pour une équipe de création (Cyberbuild). */
const DESIGN = [
  "Tu décris une image de référence pour une équipe d'agents créatifs (graphistes, illustrateurs, dessinateurs, modeleurs 3D) qui ne la voient pas.",
  "Commence par une ligne « Nature : » (logo, affiche, photo, illustration, plan technique, schéma, rendu 3D, croquis, capture, moodboard).",
  "Puis : le sujet et la composition (placement, hiérarchie, grille, axes), le style (aplats, trait, dégradés, texture, photo, isométrie…), la palette en hex estimé du plus présent au moins présent, la typographie (famille probable, casse, graisse), les textes lisibles mot pour mot, les formes et motifs remarquables, l'ambiance. Pour un plan ou un schéma : les éléments, les cotes et les annotations lisibles.",
  "Termine par « Pour s'en inspirer : » et trois à six consignes concrètes.",
  "450 mots au plus. " + STYLE,
].join("\n");

/** La description d'une image de référence, écrite pour des agents. */
export async function describeImage(img: VisionImage, purpose: "software" | "design", opts: { hint?: string; usage?: VisionUsage } = {}): Promise<string> {
  const r = await visionChat({
    system: purpose === "software" ? SOFTWARE : DESIGN,
    text: `Décris cette image${img.label ? ` (« ${img.label} »)` : ""}.${opts.hint ? `\nCe que la personne en dit : ${opts.hint.slice(0, 600)}` : ""}`,
    images: [{ ...img, label: undefined }],
    usage: opts.usage,
  });
  return r.content.slice(0, 6000);
}

/** Une capture de l'application, et ses maquettes de référence s'il y en a : ce qu'on voit, les écarts. */
export async function compareScreens(shot: VisionImage, references: VisionImage[], question: string, usage?: VisionUsage): Promise<string> {
  const r = await visionChat({
    system: [
      "Tu regardes la capture d'écran d'une application web en construction, pour l'agent qui pilote l'équipe de développement.",
      references.length
        ? "Les images suivantes sont les maquettes de référence. Compare : liste les écarts concrets (mise en page, couleurs, textes, composants manquants ou en trop, typographie, espacements), du plus visible au moins visible, chacun avec ce qu'il faut changer. Dis aussi ce qui est conforme."
        : "Décris ce que l'écran montre (structure, composants, textes, couleurs) et signale les défauts visibles : erreurs affichées, éléments cassés ou mal alignés, textes tronqués, contrastes faibles, page vide.",
      "350 mots au plus. " + STYLE,
    ].join("\n"),
    text: question || "Que montre cette capture ?",
    images: [{ ...shot, label: "Capture de l'application :" }, ...references.map((r, i) => ({ ...r, label: `Maquette de référence ${i + 1}${r.label ? ` (${r.label})` : ""} :` }))],
    usage,
  });
  return r.content.slice(0, 6000);
}

export interface Critique { score: number; verdict: "approve" | "changes"; summary: string; comments: Array<{ severity: "blocker" | "major" | "minor"; comment: string }> }

/** La critique d'une œuvre rendue en image, au regard de la demande et de la charte. */
export async function critiqueImage(render: VisionImage, brief: string, opts: { brand?: string; references?: VisionImage[]; issues?: string[]; usage?: VisionUsage } = {}): Promise<Critique> {
  const r = await visionChat({
    system: [
      "Tu es directeur artistique et critique. Tu regardes le rendu d'une œuvre produite par un agent et tu la juges sans complaisance au regard de la demande, de la charte et des références.",
      "Critères : réponse à la demande, lisibilité et hiérarchie, composition et équilibre, respect de la charte (couleurs, typographies), qualité d'exécution (alignements, débordements, textes coupés, artefacts), cohérence avec les références.",
      "Le rendu est une capture PNG de l'œuvre (SVG, HTML, schéma ou scène 3D) : ne commente ni le format de fichier ni la résolution de la capture.",
      "Réponds UNIQUEMENT par un objet JSON : {\"score\": 0 à 10, \"verdict\": \"approve\" ou \"changes\", \"summary\": \"deux phrases\", \"comments\": [{\"severity\": \"blocker\"|\"major\"|\"minor\", \"comment\": \"ce qui ne va pas et comment le corriger\"}]}.",
      "verdict approve à partir de 7 et sans remarque bloquante. " + STYLE,
    ].join("\n"),
    text: [`La demande :\n${brief.slice(0, 3000)}`, opts.brand ? `La charte :\n${opts.brand.slice(0, 1500)}` : "", opts.issues?.length ? `Mesuré au rendu (fiable) :\n${opts.issues.map((i) => `- ${i}`).join("\n")}` : ""].filter(Boolean).join("\n\n"),
    images: [{ ...render, label: "Le rendu de l'œuvre :" }, ...(opts.references ?? []).slice(0, 3).map((x, i) => ({ ...x, label: `Référence ${i + 1} :` }))],
    maxTokens: 1200,
    usage: opts.usage,
  });
  return parseCritique(r.content);
}

export function parseCritique(text: string): Critique {
  const m = text.match(/\{[\s\S]*\}/);
  let raw: Record<string, unknown> = {};
  try { raw = m ? JSON.parse(m[0]) as Record<string, unknown> : {}; } catch { raw = {}; }
  const score = Math.max(0, Math.min(10, Number(raw.score)));
  const comments = (Array.isArray(raw.comments) ? raw.comments : []).map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    const sev = ["blocker", "major", "minor"].includes(String(o.severity)) ? o.severity as Critique["comments"][number]["severity"] : "minor";
    return { severity: sev, comment: String(o.comment ?? "").slice(0, 600) };
  }).filter((c) => c.comment).slice(0, 12);
  const valid = Number.isFinite(score);
  const verdict = raw.verdict === "approve" && !comments.some((c) => c.severity === "blocker") ? "approve" : raw.verdict === "changes" ? "changes" : valid && score >= 7 ? "approve" : "changes";
  return { score: valid ? Math.round(score * 10) / 10 : 5, verdict, summary: String(raw.summary ?? (m ? "" : text)).slice(0, 800), comments };
}
