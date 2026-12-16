// Les retouches directes d'une œuvre, sans agent : lire et modifier un SVG ou
// une page HTML (éléments repérés par leur chemin depuis la racine), les
// couleurs, les polices, les traits, le code Mermaid d'un schéma. Des
// fonctions pures : un texte entre, un texte sort.

export type DocKind = "svg" | "html";
export type Path = number[];
export const pathKey = (p: Path | null | undefined) => (p ? p.join(".") : "");
export const samePath = (a: Path | null | undefined, b: Path | null | undefined) => pathKey(a) === pathKey(b) && !!a === !!b;

const SVG_NS = "http://www.w3.org/2000/svg";

interface Parsed { doc: Document; root: Element; kind: DocKind; xml: boolean }

export function parse(text: string, kind: DocKind): Parsed | null {
  try {
    if (kind === "svg") {
      const doc = new DOMParser().parseFromString(text.trim(), "image/svg+xml");
      if (!doc.getElementsByTagName("parsererror").length && doc.documentElement.localName === "svg") return { doc, root: doc.documentElement, kind, xml: true };
      // Un SVG pas tout à fait XML (entités HTML…) : le navigateur le lit comme dans la page.
      const html = new DOMParser().parseFromString(`<!doctype html><body>${text}</body>`, "text/html");
      const svg = html.body.querySelector("svg");
      return svg ? { doc: html, root: svg, kind, xml: false } : null;
    }
    const doc = new DOMParser().parseFromString(text, "text/html");
    return { doc, root: doc.body, kind, xml: false };
  } catch {
    return null;
  }
}

function serialize(p: Parsed, original: string): string {
  if (p.kind === "svg") return new XMLSerializer().serializeToString(p.root);
  const doctype = /^\s*<!doctype/i.test(original) ? "<!DOCTYPE html>\n" : "";
  return doctype + p.doc.documentElement.outerHTML;
}

/** Applique une retouche au document ; le texte d'origine revient si la retouche renonce (false) ou si le document est illisible. */
export function edit(text: string, kind: DocKind, fn: (root: Element, doc: Document) => boolean | void): string {
  const p = parse(text, kind);
  if (!p) return text;
  if (fn(p.root, p.doc) === false) return text;
  return serialize(p, text);
}

export function read<T>(text: string, kind: DocKind, fn: (root: Element, doc: Document) => T, fallback: T): T {
  const p = parse(text, kind);
  if (!p) return fallback;
  try { return fn(p.root, p.doc); } catch { return fallback; }
}

// ── Les éléments ───────────────────────────────────────────────────────────

export function at(root: Element, path: Path): Element | null {
  let e: Element | null = root;
  for (const i of path) { e = e?.children[i] ?? null; if (!e) return null; }
  return e;
}

export function pathOf(root: Element, el: Element): Path | null {
  const p: Path = [];
  let e: Element | null = el;
  while (e && e !== root) {
    const parent: Element | null = e.parentElement;
    if (!parent) return null;
    p.unshift(Array.prototype.indexOf.call(parent.children, e));
    e = parent;
  }
  return e === root ? p : null;
}

const HIDDEN_HOLDERS = new Set(["defs", "clippath", "mask", "symbol", "pattern", "lineargradient", "radialgradient", "filter", "marker", "style", "script", "title", "desc", "metadata", "head", "noscript", "template"]);
function insideHidden(el: Element, root: Element) {
  for (let e: Element | null = el; e && e !== root; e = e.parentElement) if (HIDDEN_HOLDERS.has(e.localName.toLowerCase())) return true;
  return false;
}

export const isSvgEl = (el: Element) => el.namespaceURI === SVG_NS;

/** Un texte : « plain » (un seul bloc), « lines » (une ligne par tspan ou <br>), « mixed » (mise en forme interne, éditée en bloc). */
export function textMode(el: Element): "plain" | "lines" | "mixed" | "none" {
  if (isSvgEl(el)) {
    if (el.localName !== "text" && el.localName !== "tspan") return "none";
    const spans = Array.from(el.children).filter((c) => c.localName === "tspan");
    if (!spans.length) return el.children.length ? "mixed" : "plain";
    const lines = spans.every((s) => s.hasAttribute("x") || s.hasAttribute("dy") || s.hasAttribute("y"));
    const loose = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim());
    return lines && !loose ? "lines" : "mixed";
  }
  const kids = Array.from(el.children);
  if (!kids.length) return el.textContent?.trim() ? "plain" : "none";
  if (kids.every((k) => k.localName === "br")) return "lines";
  return Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim()) ? "mixed" : "none";
}

export function textOf(el: Element): string {
  const mode = textMode(el);
  if (mode === "lines" && isSvgEl(el)) return Array.from(el.children).filter((c) => c.localName === "tspan").map((s) => s.textContent ?? "").join("\n");
  if (mode === "lines") return Array.from(el.childNodes).map((n) => (n.nodeType === 1 ? "\n" : n.textContent ?? "")).join("").replace(/[ \t]+\n/g, "\n").trim();
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function setTextOf(el: Element, value: string) {
  const lines = value.split("\n");
  const doc = el.ownerDocument;
  if (isSvgEl(el)) {
    const spans = Array.from(el.children).filter((c) => c.localName === "tspan");
    if (lines.length === 1 && spans.length <= 1) {
      if (spans.length === 1 && textMode(el) === "lines") spans[0]!.textContent = value;
      else el.textContent = value;
      return;
    }
    // Plusieurs lignes : une tspan par ligne, calée sur la première.
    const x = spans[0]?.getAttribute("x") ?? el.getAttribute("x") ?? "0";
    const dy = spans[1]?.getAttribute("dy") ?? "1.2em";
    const model = spans[1] ?? spans[0] ?? null;
    Array.from(el.childNodes).forEach((n) => { if (n.nodeType === 3) n.remove(); });
    lines.forEach((line, i) => {
      let s = spans[i];
      if (!s) {
        s = (model ? model.cloneNode(false) : doc.createElementNS(SVG_NS, "tspan")) as Element;
        s.setAttribute("x", x);
        if (!s.hasAttribute("y")) s.setAttribute("dy", dy);
        else { s.removeAttribute("y"); s.setAttribute("dy", dy); }
        el.appendChild(s);
      }
      s.textContent = line;
    });
    spans.slice(lines.length).forEach((s) => s.remove());
    return;
  }
  if (lines.length === 1) { el.textContent = value; return; }
  el.textContent = "";
  lines.forEach((line, i) => { if (i) el.appendChild(doc.createElement("br")); el.appendChild(doc.createTextNode(line)); });
}

// Le style en ligne, lu et écrit à la main : identique dans un document XML ou HTML.
function styleMap(el: Element): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of (el.getAttribute("style") ?? "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) m.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim());
  }
  return m;
}
function writeStyle(el: Element, m: Map<string, string>) {
  const s = [...m].map(([k, v]) => `${k}: ${v}`).join("; ");
  if (s) el.setAttribute("style", s); else el.removeAttribute("style");
}

export function styleValue(el: Element, prop: string): string | null {
  return styleMap(el).get(prop) ?? el.getAttribute(prop);
}

/** Pose une propriété en style en ligne (elle prime sur les classes) et retire l'attribut de présentation qui la doublait. */
export function setStyle(el: Element, prop: string, value: string | null) {
  const m = styleMap(el);
  if (value === null || value === "") m.delete(prop); else m.set(prop, value);
  writeStyle(el, m);
  if (isSvgEl(el) && el.hasAttribute(prop)) el.removeAttribute(prop);
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Déplace un élément : translate() en tête de sa transformation en SVG, propriété translate en HTML. */
export function nudge(el: Element, dx: number, dy: number) {
  if (isSvgEl(el)) {
    const t = el.getAttribute("transform") ?? "";
    const m = t.match(/^\s*translate\(\s*(-?[\d.e+-]+)(?:[\s,]+(-?[\d.e+-]+))?\s*\)\s*/);
    const x = round((m ? Number(m[1]) : 0) + dx), y = round((m ? Number(m[2] ?? 0) : 0) + dy);
    const rest = m ? t.slice(m[0].length) : t.trim();
    const next = `${x || y ? `translate(${x} ${y})` : ""}${rest ? ` ${rest}` : ""}`.trim();
    if (next) el.setAttribute("transform", next); else el.removeAttribute("transform");
    return;
  }
  const m = styleMap(el);
  const cur = (m.get("translate") ?? "").match(/(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?/);
  const x = round((cur ? Number(cur[1]) : 0) + dx), y = round((cur ? Number(cur[2] ?? 0) : 0) + dy);
  if (x || y) m.set("translate", `${x}px ${y}px`); else m.delete("translate");
  writeStyle(el, m);
}

export function duplicate(root: Element, path: Path): Path | null {
  const el = at(root, path);
  if (!el?.parentElement || el === root) return null;
  const copy = el.cloneNode(true) as Element;
  copy.removeAttribute("id");
  copy.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
  el.after(copy);
  nudge(copy, 12, 12);
  return [...path.slice(0, -1), path[path.length - 1]! + 1];
}

export function removeAt(root: Element, path: Path): boolean {
  const el = at(root, path);
  if (!el || el === root) return false;
  el.remove();
  return true;
}

/** Avance (+1) ou recule (-1) un élément d'un cran parmi ses frères ; le nouveau chemin revient. */
export function restack(root: Element, path: Path, dir: 1 | -1): Path | null {
  const el = at(root, path);
  if (!el || el === root) return null;
  if (dir > 0) { const next = el.nextElementSibling; if (!next) return null; next.after(el); }
  else { const prev = el.previousElementSibling; if (!prev) return null; prev.before(el); }
  return [...path.slice(0, -1), path[path.length - 1]! + dir];
}

// ── Les inventaires ────────────────────────────────────────────────────────

export interface TextItem { path: Path; tag: string; text: string; mode: ReturnType<typeof textMode>; field: string | null }

export function texts(root: Element): TextItem[] {
  const out: TextItem[] = [];
  const svg = isSvgEl(root);
  const els = svg ? Array.from(root.querySelectorAll("text")) : Array.from(root.querySelectorAll("*")).filter((e) => !isSvgEl(e) && Array.from(e.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim()));
  for (const el of els) {
    if (insideHidden(el, root)) continue;
    const p = pathOf(root, el);
    const t = textOf(el);
    if (!p || !t) continue;
    out.push({ path: p, tag: el.localName, text: t, mode: textMode(el), field: el.getAttribute("data-field") });
  }
  return out.slice(0, 120);
}

export interface Layer { id: string; path: Path; count: number; depth: number }

export function layers(root: Element): Layer[] {
  const out: Layer[] = [];
  const walk = (el: Element, depth: number) => {
    for (const c of Array.from(el.children)) {
      if (c.localName !== "g") continue;
      if (c.id && !insideHidden(c, root)) out.push({ id: c.id, path: pathOf(root, c)!, count: c.querySelectorAll("path,line,polyline,polygon,rect,circle,ellipse,text,use,image").length, depth });
      if (depth < 2) walk(c, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

export function fields(root: Element): Array<{ field: string; path: Path; text: string }> {
  return Array.from(root.querySelectorAll("[data-field]")).map((el) => ({ field: el.getAttribute("data-field")!, path: pathOf(root, el)!, text: textOf(el) })).filter((f) => f.path);
}

export function viewBox(root: Element): { x: number; y: number; w: number; h: number } | null {
  const v = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  return v.length === 4 && v.every(Number.isFinite) && v[2]! > 0 && v[3]! > 0 ? { x: v[0]!, y: v[1]!, w: v[2]!, h: v[3]! } : null;
}

// ── Les couleurs (dans le texte, la mise en forme d'origine reste) ─────────

const NAMED: Record<string, string> = {
  white: "#ffffff", black: "#000000", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", orange: "#ffa500", gray: "#808080", grey: "#808080",
  silver: "#c0c0c0", navy: "#000080", teal: "#008080", purple: "#800080", maroon: "#800000", olive: "#808000", lime: "#00ff00", aqua: "#00ffff", fuchsia: "#ff00ff",
  gold: "#ffd700", pink: "#ffc0cb", brown: "#a52a2a", beige: "#f5f5dc", ivory: "#fffff0", crimson: "#dc143c", coral: "#ff7f50", tomato: "#ff6347", salmon: "#fa8072",
  khaki: "#f0e68c", indigo: "#4b0082", violet: "#ee82ee", tan: "#d2b48c", chocolate: "#d2691e", whitesmoke: "#f5f5f5", gainsboro: "#dcdcdc", darkgray: "#a9a9a9", lightgray: "#d3d3d3",
};
const COLOR_RE = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])|rgba?\(\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*,\s*\d{1,3}%?\s*(?:,\s*[\d.]+%?\s*)?\)/gi;
const NAMED_RE = new RegExp(`((?:fill|stroke|color|background-color|background|stop-color|flood-color|border-color|border)\\s*(?:=\\s*["']|:\\s*(?:[^;"'}]*\\s)?))(${Object.keys(NAMED).join("|")})(?![\\w-])`, "gi");

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** Une couleur écrite (#abc, #aabbcc, rgb(), nom) en #rrggbb, et son alpha éventuel. */
export function toHex(c: string): { hex: string; alpha: string | null } | null {
  const s = c.trim().toLowerCase();
  if (NAMED[s]) return { hex: NAMED[s]!, alpha: null };
  let m = s.match(/^#([0-9a-f]{3,4})$/);
  if (m) { const d = m[1]!; return { hex: `#${d[0]}${d[0]}${d[1]}${d[1]}${d[2]}${d[2]}`, alpha: d[3] ? d[3] + d[3] : null }; }
  m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/);
  if (m) return { hex: `#${m[1]}`, alpha: m[2] ?? null };
  m = s.match(/^rgba?\(\s*(\d{1,3})(%?)\s*,\s*(\d{1,3})(%?)\s*,\s*(\d{1,3})(%?)\s*(?:,\s*([\d.]+)(%?)\s*)?\)$/);
  if (m) {
    const v = (n: string, pct: string) => (pct ? (Number(n) * 255) / 100 : Number(n));
    const a = m[7] !== undefined ? (m[8] ? Number(m[7]) / 100 : Number(m[7])) : null;
    return { hex: `#${hex2(v(m[1]!, m[2]!))}${hex2(v(m[3]!, m[4]!))}${hex2(v(m[5]!, m[6]!))}`, alpha: a === null || a >= 1 ? null : hex2(a * 255) };
  }
  return null;
}

function colorMatches(text: string, visit: (match: string, offset: number, hex: string, alpha: string | null) => string | void): string {
  const fragment = (offset: number) => {
    const before = text.slice(Math.max(0, offset - 8), offset);
    return /&$|url\(\s*["']?$|href=["']?$/.test(before);
  };
  let out = text.replace(COLOR_RE, (m, offset: number) => {
    if (m.startsWith("#") && fragment(offset)) return m;
    const c = toHex(m);
    if (!c) return m;
    return visit(m, offset, c.hex, c.alpha) ?? m;
  });
  out = out.replace(NAMED_RE, (all, lead: string, name: string, offset: number) => {
    const c = toHex(name);
    if (!c) return all;
    const r = visit(name, offset, c.hex, null);
    return r === undefined ? all : lead + r;
  });
  return out;
}

export function palette(text: string): Array<{ hex: string; count: number }> {
  const counts = new Map<string, number>();
  colorMatches(text, (_m, _o, hex) => { counts.set(hex, (counts.get(hex) ?? 0) + 1); });
  return [...counts].map(([hex, count]) => ({ hex, count })).sort((a, b) => b.count - a.count).slice(0, 28);
}

export function replaceColor(text: string, from: string, to: string): string {
  const src = toHex(from)?.hex, dst = toHex(to)?.hex;
  if (!src || !dst || src === dst) return text;
  return colorMatches(text, (m, _o, hex, alpha) => {
    if (hex !== src) return;
    if (m.toLowerCase().startsWith("rgba") && alpha) { const r = toHex(dst)!.hex; return `rgba(${parseInt(r.slice(1, 3), 16)}, ${parseInt(r.slice(3, 5), 16)}, ${parseInt(r.slice(5, 7), 16)}, ${Math.round((parseInt(alpha, 16) / 255) * 100) / 100})`; }
    return alpha ? dst + alpha : dst;
  });
}

// Distance perçue entre couleurs (OKLab) : pour rapprocher une palette de la charte.
function oklab(hex: string): [number, number, number] {
  const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const r = lin(parseInt(hex.slice(1, 3), 16)), g = lin(parseInt(hex.slice(3, 5), 16)), b = lin(parseInt(hex.slice(5, 7), 16));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export const chroma = (hex: string) => { const [, a, b] = oklab(hex); return Math.hypot(a, b); };
export const lightness = (hex: string) => oklab(hex)[0];
export function nearest(hex: string, choices: string[]): string | null {
  const [l, a, b] = oklab(hex);
  let best: string | null = null, d = Infinity;
  for (const c of choices) { const [l2, a2, b2] = oklab(c); const e = Math.hypot(l - l2, a - a2, b - b2); if (e < d) { d = e; best = c; } }
  return best;
}

/** Les couleurs franches rapprochées de la teinte la plus proche de la charte ; les neutres (gris, noir, blanc) restent. */
export function toBrand(text: string, brand: string[]): { text: string; changes: number } {
  const targets = brand.map((c) => toHex(c)?.hex).filter((c): c is string => !!c);
  if (!targets.length) return { text, changes: 0 };
  let out = text, changes = 0;
  for (const { hex } of palette(text)) {
    if (chroma(hex) < 0.045 || targets.includes(hex)) continue;
    const to = nearest(hex, targets.filter((t) => chroma(t) >= 0.045));
    if (to && to !== hex) { out = replaceColor(out, hex, to); changes++; }
  }
  return { text: out, changes };
}

export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// ── Les polices ────────────────────────────────────────────────────────────

export const firstFamily = (v: string) => (v.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "").trim();
const quoteFamily = (f: string) => (/\s/.test(f) && !/^["']/.test(f) ? `'${f}'` : f);
const GENERIC = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "inherit", "initial", "ui-sans-serif", "ui-serif", "ui-monospace"]);

function withFirstFamily(v: string, to: string): string {
  const parts = v.split(",");
  parts[0] = quoteFamily(to);
  return parts.join(",");
}

function eachFontDecl(root: Element, visit: (get: () => string, set: (v: string) => void) => void) {
  const scope = root.ownerDocument.documentElement;
  for (const el of [scope, ...Array.from(scope.querySelectorAll("*"))]) {
    if (el.hasAttribute("font-family")) visit(() => el.getAttribute("font-family")!, (v) => el.setAttribute("font-family", v));
    const s = el.getAttribute("style");
    if (s && /font-family/i.test(s)) {
      const m = styleMap(el);
      visit(() => m.get("font-family") ?? "", (v) => { m.set("font-family", v); writeStyle(el, m); });
    }
    if (el.localName === "style") {
      const css = el.textContent ?? "";
      const decls: Array<{ start: number; end: number; value: string }> = [];
      const re = /font-family\s*:\s*((?:[^;}"']|"[^"]*"|'[^']*')+)/gi;
      for (let m; (m = re.exec(css)); ) decls.push({ start: m.index + m[0].length - m[1]!.length, end: m.index + m[0].length, value: m[1]!.trim() });
      for (const d of decls.reverse()) visit(() => d.value, (v) => { el.textContent = (el.textContent ?? "").slice(0, d.start) + v + (el.textContent ?? "").slice(d.end); });
    }
  }
}

export function fontsUsed(text: string, kind: DocKind): Array<{ family: string; count: number }> {
  return read(text, kind, (root) => {
    const counts = new Map<string, number>();
    eachFontDecl(root, (get) => { const f = firstFamily(get()); if (f && !GENERIC.has(f.toLowerCase())) counts.set(f, (counts.get(f) ?? 0) + 1); });
    return [...counts].map(([family, count]) => ({ family, count })).sort((a, b) => b.count - a.count);
  }, []);
}

/** Les polices proposées, avec les graisses que Google Fonts sert réellement (une graisse absente fait échouer tout l'import). */
export const FONTS: Array<{ family: string; axis: string; kind: "sans" | "serif" | "display" | "mono" | "hand" }> = [
  { family: "Inter", axis: "wght@300..800", kind: "sans" }, { family: "Manrope", axis: "wght@300..800", kind: "sans" }, { family: "DM Sans", axis: "wght@300..800", kind: "sans" },
  { family: "Plus Jakarta Sans", axis: "wght@300..800", kind: "sans" }, { family: "Work Sans", axis: "wght@300..800", kind: "sans" }, { family: "Montserrat", axis: "wght@300..800", kind: "sans" },
  { family: "Space Grotesk", axis: "wght@300..700", kind: "sans" }, { family: "Archivo", axis: "wght@300..800", kind: "sans" }, { family: "IBM Plex Sans", axis: "wght@300;400;500;600;700", kind: "sans" },
  { family: "Poppins", axis: "wght@300;400;500;600;700;800", kind: "sans" }, { family: "Oswald", axis: "wght@300..700", kind: "display" }, { family: "Bebas Neue", axis: "", kind: "display" },
  { family: "Archivo Black", axis: "", kind: "display" }, { family: "Playfair Display", axis: "wght@400..800", kind: "serif" }, { family: "Fraunces", axis: "wght@300..800", kind: "serif" },
  { family: "DM Serif Display", axis: "", kind: "serif" }, { family: "Lora", axis: "wght@400..700", kind: "serif" }, { family: "Libre Baskerville", axis: "wght@400;700", kind: "serif" },
  { family: "Roboto Slab", axis: "wght@300..800", kind: "serif" }, { family: "IBM Plex Mono", axis: "wght@300;400;500;600;700", kind: "mono" }, { family: "JetBrains Mono", axis: "wght@300..800", kind: "mono" },
  { family: "Caveat", axis: "wght@400..700", kind: "hand" },
];
const SYSTEM_FONTS = new Set(["arial", "helvetica", "georgia", "times new roman", "verdana", "courier new", "system-ui", "trebuchet ms"]);

export function fontUrl(family: string): string | null {
  if (SYSTEM_FONTS.has(family.toLowerCase())) return null;
  const f = FONTS.find((x) => x.family.toLowerCase() === family.toLowerCase());
  const name = encodeURIComponent(f?.family ?? family).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${name}${f?.axis ? `:${f.axis}` : ""}&display=swap`;
}

function ensureFont(root: Element, doc: Document, family: string) {
  const url = fontUrl(family);
  if (!url) return;
  const name = url.slice(url.indexOf("family=") + 7).split(/[:&]/)[0]!;
  const all = root.ownerDocument.documentElement.outerHTML;
  if (all.includes(`family=${name}`)) return;
  if (isSvgEl(root)) {
    const style = doc.createElementNS(SVG_NS, "style");
    style.textContent = `@import url('${url}');`;
    root.insertBefore(style, root.firstChild);
  } else {
    const link = doc.createElement("link");
    link.setAttribute("rel", "stylesheet");
    link.setAttribute("href", url);
    doc.head.appendChild(link);
  }
}

export function replaceFont(text: string, kind: DocKind, from: string, to: string): string {
  if (!to || from.toLowerCase() === to.toLowerCase()) return text;
  return edit(text, kind, (root, doc) => {
    let n = 0;
    eachFontDecl(root, (get, set) => { const v = get(); if (firstFamily(v).toLowerCase() === from.toLowerCase()) { set(withFirstFamily(v, to)); n++; } });
    if (!n) return false;
    ensureFont(root, doc, to);
  });
}

/** Une police posée sur un seul élément, avec son import. */
export function setFont(text: string, kind: DocKind, path: Path, family: string): string {
  return edit(text, kind, (root, doc) => {
    const el = at(root, path);
    if (!el) return false;
    const cur = styleValue(el, "font-family");
    setStyle(el, "font-family", cur ? withFirstFamily(cur, family) : `${quoteFamily(family)}, sans-serif`);
    ensureFont(root, doc, family);
  });
}

// ── Les traits (dessin technique) ──────────────────────────────────────────

const STROKE_RE = /(stroke-width\s*=\s*["']\s*)([\d.]+)((?:px|mm)?\s*["'])|(stroke-width\s*:\s*)([\d.]+)((?:px|mm)?)/gi;

export function strokes(text: string): Array<{ width: number; count: number }> {
  const counts = new Map<number, number>();
  text.replace(STROKE_RE, (_m, _a, v1: string | undefined, _c, _d, v2: string | undefined) => { const v = Number(v1 ?? v2); if (Number.isFinite(v)) counts.set(v, (counts.get(v) ?? 0) + 1); return _m; });
  return [...counts].map(([width, count]) => ({ width, count })).sort((a, b) => a.width - b.width);
}

export function replaceStroke(text: string, from: number, to: number): string {
  if (!(to >= 0) || from === to) return text;
  return text.replace(STROKE_RE, (m, a: string | undefined, v1: string | undefined, c: string | undefined, d: string | undefined, v2: string | undefined, f: string | undefined) => {
    const v = Number(v1 ?? v2);
    if (v !== from) return m;
    return a !== undefined ? `${a}${round(to)}${c}` : `${d}${round(to)}${f ?? ""}`;
  });
}

const DASH_RE = /(stroke-dasharray\s*=\s*["'])([^"']+)(["'])|(stroke-dasharray\s*:\s*)([^;"'}]+)/gi;
export function dashes(text: string): Array<{ value: string; count: number }> {
  const counts = new Map<string, number>();
  text.replace(DASH_RE, (m, _a, v1: string | undefined, _c, _d, v2: string | undefined) => { const v = (v1 ?? v2 ?? "").trim().replace(/\s*,\s*|\s+/g, " "); if (v && v !== "none") counts.set(v, (counts.get(v) ?? 0) + 1); return m; });
  return [...counts].map(([value, count]) => ({ value, count }));
}
export function replaceDash(text: string, from: string, to: string): string {
  const norm = (v: string) => v.trim().replace(/\s*,\s*|\s+/g, " ");
  return text.replace(DASH_RE, (m, a: string | undefined, v1: string | undefined, c: string | undefined, d: string | undefined, v2: string | undefined) => {
    if (norm(v1 ?? v2 ?? "") !== norm(from)) return m;
    return a !== undefined ? `${a}${to}${c}` : `${d}${to}`;
  });
}

/** « 1:20 », « 1/50 », « Échelle 1 : 2,5 » → combien de fois le réel est plus grand que le papier. */
export function parseScale(s: string | null | undefined): number | null {
  const m = (s ?? "").match(/(\d+(?:[.,]\d+)?)\s*[:/]\s*(\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const a = Number(m[1]!.replace(",", ".")), b = Number(m[2]!.replace(",", "."));
  return a > 0 && b > 0 ? b / a : null;
}

export const fmt = (n: number, digits = 1) => n.toLocaleString("fr-FR", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

/** La police est-elle chargée par l'œuvre (import Google Fonts, @font-face) ou disponible partout ? */
export function fontLoaded(text: string, family: string): boolean {
  const url = fontUrl(family);
  if (!url) return true;
  const name = url.slice(url.indexOf("family=") + 7).split(/[:&]/)[0]!;
  return text.includes(`family=${name}`) || new RegExp(`@font-face[^}]*${family.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(text);
}

export function importFont(text: string, kind: DocKind, family: string): string {
  return edit(text, kind, (root, doc) => { if (fontLoaded(text, family)) return false; ensureFont(root, doc, family); });
}
