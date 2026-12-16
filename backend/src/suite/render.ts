// Le rendu dans un navigateur sans écran (playwright-core) : capturer une page
// de l'application (Cyberlogie regarde son aperçu), rendre une œuvre en PNG ou
// en PDF à sa taille exacte (Cyberbuild : critique, vignettes, exports).
//
// Le navigateur : CYBER_BROWSER_PATH, sinon Chrome, Edge, puis le Chromium de
// Playwright (npx playwright install chromium). Un seul navigateur, partagé,
// fermé après deux minutes sans rendu.

import type { Browser } from "playwright-core";

let browser: Browser | null = null;
let launching: Promise<Browser> | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;
let unavailable: { at: number; reason: string } | null = null;
let active = 0;

async function launch(): Promise<Browser> {
  const pw = await import("playwright-core").catch(() => { throw new Error("playwright-core n'est pas installé dans le backend"); });
  const attempts: Array<Record<string, unknown>> = [];
  if (process.env.CYBER_BROWSER_PATH) attempts.push({ executablePath: process.env.CYBER_BROWSER_PATH });
  attempts.push({ channel: "chrome" }, { channel: "msedge" }, {});
  let last: unknown = null;
  for (const extra of attempts) {
    try { return await pw.chromium.launch({ headless: true, args: ["--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--enable-unsafe-swiftshader"], ...extra }); } catch (e) { last = e; }
  }
  throw new Error(`aucun navigateur pour le rendu (Chrome, Edge, ou npx playwright install chromium) : ${last instanceof Error ? last.message.split("\n")[0] : String(last)}`);
}

async function getBrowser(): Promise<Browser> {
  if (unavailable && Date.now() - unavailable.at < 5 * 60_000) throw new Error(unavailable.reason);
  if (browser?.isConnected()) return browser;
  launching ??= launch().then((b) => { browser = b; unavailable = null; b.on("disconnected", () => { browser = null; }); return b; })
    .catch((e) => { unavailable = { at: Date.now(), reason: e instanceof Error ? e.message : String(e) }; throw e; })
    .finally(() => { launching = null; });
  return launching;
}

function scheduleClose() {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => { if (!active && browser) { void browser.close().catch(() => {}); browser = null; } }, 120_000);
  idle.unref?.();
}

async function withPage<T>(viewport: { width: number; height: number }, scale: number, fn: (page: import("playwright-core").Page) => Promise<T>): Promise<T> {
  const b = await getBrowser();
  active++;
  const ctx = await b.newContext({ viewport, deviceScaleFactor: scale, colorScheme: "light" });
  try {
    const page = await ctx.newPage();
    return await fn(page);
  } finally {
    active--;
    await ctx.close().catch(() => {});
    scheduleClose();
  }
}

/** Une page qui porte data-wait signale la fin de son rendu (data-ready, data-error) : on l'attend, huit secondes au plus. */
async function settle(page: import("playwright-core").Page, waitMs: number) {
  await page.waitForFunction(() => { const b = document.body; return !b || !b.dataset.wait || !!b.dataset.ready || !!b.dataset.error; }, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(waitMs);
}

const clampSize = (n: number, max = 6000) => Math.max(16, Math.min(max, Math.round(Number(n) || 0) || 1024));

/** Une page web en PNG (la fenêtre, ou toute la page). */
export async function screenshotUrl(url: string, opts: { width?: number; height?: number; fullPage?: boolean; waitMs?: number } = {}): Promise<Buffer> {
  return withPage({ width: clampSize(opts.width ?? 1280), height: clampSize(opts.height ?? 800) }, 1, async (page) => {
    await page.goto(url, { waitUntil: "networkidle", timeout: 45_000 }).catch(async () => { await page.waitForTimeout(1500); });
    await page.waitForTimeout(opts.waitMs ?? 600);
    return page.screenshot({ fullPage: !!opts.fullPage, type: "png" });
  });
}

/** Un document HTML rendu à une taille fixe, en PNG. */
export async function renderHtmlPng(html: string, opts: { width: number; height: number; scale?: number; waitMs?: number }): Promise<Buffer> {
  const width = clampSize(opts.width), height = clampSize(opts.height);
  return withPage({ width, height }, Math.max(0.25, Math.min(4, opts.scale ?? 1)), async (page) => {
    await page.setContent(html, { waitUntil: "networkidle", timeout: 45_000 }).catch(() => {});
    await settle(page, opts.waitMs ?? 300);
    return page.screenshot({ type: "png", clip: { x: 0, y: 0, width, height } });
  });
}

// Ce que la vision voit mal et qu'on mesure : un texte qui sort du cadre, un
// texte trop peu contrasté sur ce qu'il y a derrière lui, un texte trop petit
// pour le support, une image qui ne charge pas. Seuls les textes comptent pour
// le cadre (une forme décorative peut déborder exprès, un texte jamais).

/** Un défaut mesuré au rendu : sa gravité, le texte qui le dit, l'endroit (en fractions du cadre). */
export interface RenderIssue { level: "major" | "minor"; kind: "overflow" | "contrast" | "size" | "image" | "error"; text: string; box?: { x: number; y: number; w: number; h: number } }

const TEXTS = `(() => {
  const W = innerWidth, H = innerHeight, out = [], seen = new Set();
  const own = (el) => el.tagName.toLowerCase() === "text" || [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const rgb = (s) => { const m = String(s || "").match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return p.length >= 3 ? [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] : null; };
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("defs, clipPath, mask, pattern, symbol, script, style, title, desc") || !own(el)) continue;
    if (el.tagName.toLowerCase() === "tspan" && el.parentElement && el.parentElement.tagName.toLowerCase() === "text" && seen.has(el.parentElement)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) continue;
    seen.add(el);
    const svg = el instanceof SVGElement;
    const label = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60);
    if (!/[\\p{L}\\p{N}].*[\\p{L}\\p{N}]/u.test(label)) continue;
    out.push({ label, x: r.left, y: r.top, w: r.width, h: r.height, color: rgb(svg ? cs.fill : cs.color), bold: Number(cs.fontWeight) >= 600, W, H });
  }
  return out.slice(0, 120);
})()`;

const BROKEN = `(() => {
  const out = [];
  if (document.body.dataset.error) out.push(document.body.dataset.error);
  for (const img of document.images) if (img.complete && !img.naturalWidth) out.push("une image ne charge pas (" + (img.getAttribute("src") || "").slice(0, 60) + ")");
  return out;
})()`;

// Le contraste se lit sur le rendu lui-même : une seconde capture, textes
// masqués, donne ce qu'il y a derrière chaque texte ; la médiane de quelques
// points vaut pour un fond en dégradé ou une photo.
const CONTRAST = `(async ([data, items]) => {
  const img = new Image(); img.src = data; await img.decode();
  const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const k = img.width / innerWidth;
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
  return items.map((t) => {
    if (!t.color || t.color[3] < 0.5) return null;
    const lt = lum(t.color[0], t.color[1], t.color[2]);
    const ratios = [];
    for (let i = 1; i <= 4; i++) for (let j = 1; j <= 2; j++) {
      const x = Math.round((t.x + (t.w * i) / 5) * k), y = Math.round((t.y + (t.h * j) / 3) * k);
      if (x < 0 || y < 0 || x >= c.width || y >= c.height) continue;
      const p = g.getImageData(x, y, 1, 1).data;
      const lb = lum(p[0], p[1], p[2]);
      ratios.push((Math.max(lt, lb) + 0.05) / (Math.min(lt, lb) + 0.05));
    }
    if (!ratios.length) return null;
    ratios.sort((a, b) => a - b);
    return ratios[Math.floor(ratios.length / 2)];
  });
})`;

/** Le rendu PNG et les défauts mesurés. minText : la hauteur de texte minimale du support, dans l'unité du cadre (mm ou px). */
export async function renderHtmlInspect(html: string, opts: { width: number; height: number; scale?: number; waitMs?: number; unit?: "px" | "mm"; minText?: number | null }): Promise<{ png: Buffer; issues: RenderIssue[] }> {
  const width = clampSize(opts.width), height = clampSize(opts.height);
  return withPage({ width, height }, Math.max(0.25, Math.min(4, opts.scale ?? 1)), async (page) => {
    await page.setContent(html, { waitUntil: "networkidle", timeout: 45_000 }).catch(() => {});
    await settle(page, opts.waitMs ?? 300);
    const png = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width, height } });
    const issues: RenderIssue[] = [];
    const broken = await page.evaluate(BROKEN).catch(() => []) as string[];
    for (const b of broken) issues.push({ level: "major", kind: b.startsWith("une image") ? "image" : "error", text: String(b) });
    type T = { label: string; x: number; y: number; w: number; h: number; color: number[] | null; bold: boolean; W: number; H: number };
    const texts = (await page.evaluate(TEXTS).catch(() => [])) as T[];
    const box = (t: T) => ({ x: t.x / t.W, y: t.y / t.H, w: t.w / t.W, h: t.h / t.H });
    const seen = new Set<string>();
    for (const t of texts) {
      const over: string[] = [];
      if (t.x + t.w > t.W + 2) over.push(`à droite de ${Math.round(t.x + t.w - t.W)} px`);
      if (t.x < -2) over.push(`à gauche de ${Math.round(-t.x)} px`);
      if (t.y + t.h > t.H + 2) over.push(`en bas de ${Math.round(t.y + t.h - t.H)} px`);
      if (t.y < -2) over.push(`en haut de ${Math.round(-t.y)} px`);
      if (over.length && !seen.has(t.label)) { seen.add(t.label); issues.push({ level: "major", kind: "overflow", text: `le texte « ${t.label} » sort du cadre ${over.join(", ")}`, box: box(t) }); }
    }
    // Trop petit pour le support : la hauteur d'une ligne vaut environ 1,2 fois le corps.
    if (opts.minText) {
      const perUnit = opts.unit === "mm" ? 96 / 25.4 : 1;
      for (const t of texts) {
        const size = t.h / 1.2 / perUnit;
        if (size < opts.minText * 0.98 && t.h < t.W * 0.5) {
          const v = opts.unit === "mm" ? `${size.toFixed(1).replace(".", ",")} mm` : `${Math.round(size)} px`;
          issues.push({ level: "minor", kind: "size", text: `le texte « ${t.label} » est petit pour ce support (${v}, au moins ${opts.unit === "mm" ? `${String(opts.minText).replace(".", ",")} mm` : `${opts.minText} px`})`, box: box(t) });
        }
      }
    }
    // Le contraste : une seconde capture sans les textes.
    if (texts.length) {
      await page.addStyleTag({ content: "text,tspan,textPath{fill:transparent!important;stroke:transparent!important}*{color:transparent!important;text-shadow:none!important;-webkit-text-stroke:0!important;text-decoration-color:transparent!important}" }).catch(() => {});
      await page.waitForTimeout(60);
      const bg = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width, height } });
      const ratios = (await page.evaluate(`(${CONTRAST})(${JSON.stringify([`data:image/png;base64,${bg.toString("base64")}`, texts])})`).catch(() => [])) as Array<number | null>;
      const minDim = Math.min(width, height);
      texts.forEach((t, i) => {
        const r = ratios[i];
        if (r == null || !Number.isFinite(r)) return;
        const large = t.h / 1.2 >= Math.max(24, minDim * 0.03) || (t.bold && t.h / 1.2 >= Math.max(18.5, minDim * 0.022));
        const need = large ? 3 : 4.5;
        if (r >= need) return;
        issues.push({ level: r < need * 0.66 ? "major" : "minor", kind: "contrast", text: `le texte « ${t.label} » manque de contraste sur son fond (${r.toFixed(1).replace(".", ",")}:1, ${String(need).replace(".", ",")}:1 attendu)`, box: box(t) });
      });
    }
    const rank = { major: 0, minor: 1 } as const;
    issues.sort((a, b) => rank[a.level] - rank[b.level]);
    return { png, issues: issues.slice(0, 24) };
  });
}

/** Un document HTML en PDF, à la taille de l'œuvre (px ou mm). */
export async function renderHtmlPdf(html: string, opts: { width: number; height: number; unit: "px" | "mm" }): Promise<Buffer> {
  const pxW = opts.unit === "mm" ? opts.width * 96 / 25.4 : opts.width;
  const pxH = opts.unit === "mm" ? opts.height * 96 / 25.4 : opts.height;
  return withPage({ width: clampSize(pxW), height: clampSize(pxH) }, 1, async (page) => {
    await page.setContent(html, { waitUntil: "networkidle", timeout: 45_000 }).catch(() => {});
    await settle(page, 300);
    const w = opts.unit === "mm" ? `${opts.width}mm` : `${Math.round(opts.width)}px`;
    const h = opts.unit === "mm" ? `${opts.height}mm` : `${Math.round(opts.height)}px`;
    return page.pdf({ width: w, height: h, printBackground: true, pageRanges: "1", margin: { top: "0", right: "0", bottom: "0", left: "0" } });
  });
}

/** Le rendu est-il possible ici ? (sans lancer de navigateur si l'on sait déjà que non) */
export function renderState(): { available: boolean | null; reason: string | null } {
  if (browser?.isConnected()) return { available: true, reason: null };
  if (unavailable && Date.now() - unavailable.at < 5 * 60_000) return { available: false, reason: unavailable.reason };
  return { available: null, reason: null };
}

export async function closeRenderer() {
  if (idle) clearTimeout(idle);
  if (browser) await browser.close().catch(() => {});
  browser = null;
}
