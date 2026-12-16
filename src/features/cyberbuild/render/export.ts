import { cbBase, cbBlob, downloadBlob, fileName, pixelSize, type Artifact } from "../api";
import { renderMermaid } from "./ArtifactView";

// Les exports d'une œuvre. Le serveur rend PNG et PDF à la taille exacte
// (navigateur sans tête) ; à défaut le navigateur s'en charge. Le reste se
// fait ici : SVG et HTML autonomes (images incluses), DXF pour la CAO,
// Mermaid, glTF pour la 3D.

export type ExportKind = "png" | "pdf" | "svg" | "html" | "dxf" | "mmd" | "glb" | "json";

export const EXPORTS: Record<Artifact["format"], Array<{ kind: ExportKind; label: string }>> = {
  svg: [{ kind: "png", label: "PNG" }, { kind: "pdf", label: "PDF (impression)" }, { kind: "svg", label: "SVG" }, { kind: "dxf", label: "DXF (CAO)" }],
  html: [{ kind: "png", label: "PNG" }, { kind: "pdf", label: "PDF" }, { kind: "html", label: "HTML" }],
  diagram: [{ kind: "svg", label: "SVG" }, { kind: "png", label: "PNG" }, { kind: "pdf", label: "PDF" }, { kind: "mmd", label: "Mermaid (.mmd)" }],
  scene3d: [{ kind: "png", label: "PNG (vue actuelle)" }, { kind: "glb", label: "glTF (.glb)" }, { kind: "json", label: "Scène (.json)" }],
  image: [{ kind: "png", label: "Image d'origine" }],
};

const blobToDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(b);
});

/** Les images citées deviennent des data URL : le fichier exporté se suffit à lui-même. */
export async function inlineAssets(content: string, assets: Record<string, string> | undefined): Promise<string> {
  const ids = [...new Set([...content.matchAll(/cyber-asset:([0-9a-f-]{36})/gi)].map((m) => m[1]!.toLowerCase()))];
  let out = content;
  for (const id of ids) {
    const url = assets?.[id];
    if (!url) continue;
    const data = await fetch(`${cbBase()}${url}`).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? blobToDataUrl(b) : null)).catch(() => null);
    if (data) out = out.split(`cyber-asset:${id}`).join(data);
  }
  return out;
}

async function svgToPng(svg: string, w: number, h: number, scale = 2): Promise<Blob> {
  const withSize = svg.replace(/<svg\b([^>]*)>/i, (m, attrs: string) => (/\swidth=/.test(attrs) ? m.replace(/\swidth="[^"]*"/, ` width="${w}"`).replace(/\sheight="[^"]*"/, ` height="${h}"`) : `<svg${attrs} width="${w}" height="${h}">`));
  const url = URL.createObjectURL(new Blob([withSize], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("le SVG ne se rastérise pas")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("export impossible"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function pngToPdf(png: Blob, a: Artifact): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const mm = a.unit === "mm";
  const W = a.width ?? 210, H = a.height ?? 297;
  const doc = new jsPDF({ orientation: W > H ? "landscape" : "portrait", unit: mm ? "mm" : "px", format: [W, H], hotfixes: ["px_scaling"] });
  doc.addImage(await blobToDataUrl(png), "PNG", 0, 0, W, H);
  return doc.output("blob");
}

export async function exportArtifact(a: Artifact, content: string, assets: Record<string, string> | undefined, kind: ExportKind, opts: { version?: number; snapshot?: () => string | null; gltf?: () => Promise<Blob> } = {}) {
  const name = fileName(a.name);
  const { w, h } = pixelSize(a);
  const q = `version=${opts.version ?? a.version}`;
  switch (kind) {
    case "svg": {
      const svg = a.format === "diagram" ? await renderMermaid(content) : await inlineAssets(content, assets);
      return downloadBlob(new Blob([svg], { type: "image/svg+xml" }), `${name}.svg`);
    }
    case "html": return downloadBlob(new Blob([await inlineAssets(content, assets)], { type: "text/html" }), `${name}.html`);
    case "mmd": return downloadBlob(new Blob([content], { type: "text/plain" }), `${name}.mmd`);
    case "json": return downloadBlob(new Blob([content], { type: "application/json" }), `${name}.json`);
    case "glb": {
      if (!opts.gltf) throw new Error("ouvrez la scène pour l'exporter");
      return downloadBlob(await opts.gltf(), `${name}.glb`);
    }
    case "dxf": return downloadBlob(new Blob([svgToDxf(content, a)], { type: "application/dxf" }), `${name}.dxf`);
    case "png": {
      if (a.format === "scene3d") {
        const shot = opts.snapshot?.();
        if (!shot) throw new Error("ouvrez la scène pour la capturer");
        return downloadBlob(await fetch(shot).then((r) => r.blob()), `${name}.png`);
      }
      if (a.format === "image") {
        const id = content.match(/cyber-asset:([0-9a-f-]{36})/i)?.[1]?.toLowerCase();
        const url = id ? assets?.[id] : null;
        if (!url) throw new Error("image introuvable");
        const blob = await fetch(`${cbBase()}${url}`).then((r) => r.blob());
        return downloadBlob(blob, `${name}.${blob.type.split("/")[1]?.replace("jpeg", "jpg").replace("svg+xml", "svg") ?? "png"}`);
      }
      try { return downloadBlob(await cbBlob(`/artifacts/${a.id}/export?format=png&scale=2&${q}`), `${name}.png`); } catch (e) {
        if (a.format === "html") throw e;
        const svg = a.format === "diagram" ? await renderMermaid(content) : await inlineAssets(content, assets);
        return downloadBlob(await svgToPng(svg, w, h), `${name}.png`);
      }
    }
    case "pdf": {
      try { return downloadBlob(await cbBlob(`/artifacts/${a.id}/export?format=pdf&${q}`), `${name}.pdf`); } catch (e) {
        if (a.format === "html") throw e;
        const svg = a.format === "diagram" ? await renderMermaid(content) : await inlineAssets(content, assets);
        return downloadBlob(await pngToPdf(await svgToPng(svg, w, h, 3), a), `${name}.pdf`);
      }
    }
  }
}

// ── SVG → DXF (R12) ────────────────────────────────────────────────────────
// Lignes, rectangles, cercles, ellipses, polylignes, chemins (courbes
// découpées en segments) et textes. Calques selon le trait : contours,
// cachés (tirets), axes (trait mixte). L'axe des y remonte, comme en CAO.

type M = [number, number, number, number, number, number];
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const apply = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function parseTransform(t: string | null): M {
  let m = I;
  if (!t) return m;
  for (const [, fn, raw] of t.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = raw!.split(/[\s,]+/).filter(Boolean).map(Number);
    let n: M = I;
    if (fn === "matrix" && v.length === 6) n = v as M;
    else if (fn === "translate") n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (fn === "scale") n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    else if (fn === "rotate") {
      const r = ((v[0] ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      n = [c, s, -s, c, 0, 0];
      if (v.length === 3) n = mul(mul([1, 0, 0, 1, v[1]!, v[2]!], n), [1, 0, 0, 1, -v[1]!, -v[2]!]);
    } else if (fn === "skewX") n = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else if (fn === "skewY") n = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    m = mul(m, n);
  }
  return m;
}

function pathPolylines(d: string): Array<Array<[number, number]>> {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const out: Array<Array<[number, number]>> = [];
  let cur: Array<[number, number]> = [];
  let x = 0, y = 0, sx = 0, sy = 0, cmd = "", lcx = 0, lcy = 0, lqx = 0, lqy = 0, i = 0;
  const n = () => Number(toks[i++]);
  const push = (px: number, py: number) => { cur.push([px, py]); x = px; y = py; };
  const cubic = (x1: number, y1: number, x2: number, y2: number, ex: number, ey: number) => {
    const x0 = x, y0 = y;
    for (let k = 1; k <= 16; k++) {
      const t = k / 16, u = 1 - t;
      push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey);
    }
    lcx = x2; lcy = y2;
  };
  const quad = (x1: number, y1: number, ex: number, ey: number) => {
    const x0 = x, y0 = y;
    for (let k = 1; k <= 12; k++) { const t = k / 12, u = 1 - t; push(u * u * x0 + 2 * u * t * x1 + t * t * ex, u * u * y0 + 2 * u * t * y1 + t * t * ey); }
    lqx = x1; lqy = y1;
  };
  const arc = (rx: number, ry: number, phi: number, large: number, sweep: number, ex: number, ey: number) => {
    if (!rx || !ry) { push(ex, ey); return; }
    const p = (phi * Math.PI) / 180, cp = Math.cos(p), sp = Math.sin(p);
    const dx = (x - ex) / 2, dy = (y - ey) / 2;
    const x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy;
    rx = Math.abs(rx); ry = Math.abs(ry);
    const l = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (l > 1) { rx *= Math.sqrt(l); ry *= Math.sqrt(l); }
    const sgn = large === sweep ? -1 : 1;
    const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    const co = sgn * Math.sqrt(Math.max(0, num / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
    const cxp = (co * rx * y1) / ry, cyp = (-co * ry * x1) / rx;
    const cx = cp * cxp - sp * cyp + (x + ex) / 2, cy = sp * cxp + cp * cyp + (y + ey) / 2;
    const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
    let dt = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
    const steps = Math.max(8, Math.ceil(Math.abs(dt) / (Math.PI / 24)));
    for (let k = 1; k <= steps; k++) {
      const t = t1 + (dt * k) / steps;
      push(cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp);
    }
  };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i]!)) cmd = toks[i++]!;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === "M") {
      if (cur.length > 1) out.push(cur);
      cur = [];
      const px = n() + ox, py = n() + oy;
      push(px, py); sx = px; sy = py;
      cmd = rel ? "l" : "L";
    } else if (C === "L") push(n() + ox, n() + oy);
    else if (C === "H") push(n() + ox, y);
    else if (C === "V") push(x, n() + (rel ? y : 0));
    else if (C === "C") { const a1 = n() + ox, a2 = n() + oy, b1 = n() + ox, b2 = n() + oy; cubic(a1, a2, b1, b2, n() + ox, n() + oy); }
    else if (C === "S") { const b1 = n() + ox, b2 = n() + oy; cubic(2 * x - lcx, 2 * y - lcy, b1, b2, n() + ox, n() + oy); }
    else if (C === "Q") { const a1 = n() + ox, a2 = n() + oy; quad(a1, a2, n() + ox, n() + oy); }
    else if (C === "T") quad(2 * x - lqx, 2 * y - lqy, n() + ox, n() + oy);
    else if (C === "A") { const rx = n(), ry = n(), phi = n(), la = n(), sw = n(); arc(rx, ry, phi, la, sw, n() + ox, n() + oy); }
    else if (C === "Z") { push(sx, sy); if (cur.length > 1) out.push(cur); cur = [[sx, sy]]; continue; }
    else { i++; continue; }
    if (C !== "C" && C !== "S") { lcx = x; lcy = y; }
    if (C !== "Q" && C !== "T") { lqx = x; lqy = y; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

export function svgToDxf(svgText: string, a: Pick<Artifact, "height" | "unit">): string {
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svg = doc.documentElement;
  const vb = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const H = vb.length === 4 && Number.isFinite(vb[3]) ? vb[3]! : a.height ?? 0;
  const ents: string[] = [];
  const f = (v: number) => (Math.round(v * 1000) / 1000).toString();
  const layerOf = (el: Element): { layer: string; ltype: string } => {
    let e: Element | null = el, dash: string | null = null;
    while (e && !dash) { dash = e.getAttribute("stroke-dasharray") ?? (e.getAttribute("style")?.match(/stroke-dasharray:\s*([^;]+)/)?.[1] ?? null); e = e.parentElement; }
    if (!dash || dash === "none") return { layer: "CONTOURS", ltype: "CONTINUOUS" };
    return dash.split(/[\s,]+/).filter(Boolean).length >= 4 ? { layer: "AXES", ltype: "CENTER" } : { layer: "CACHES", ltype: "DASHED" };
  };
  const line = (m: M, el: Element, p: Array<[number, number]>) => {
    const { layer, ltype } = layerOf(el);
    for (let k = 1; k < p.length; k++) {
      const [x1, y1] = apply(m, p[k - 1]![0], p[k - 1]![1]);
      const [x2, y2] = apply(m, p[k]![0], p[k]![1]);
      if (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6) continue;
      ents.push(`0\nLINE\n8\n${layer}\n6\n${ltype}\n10\n${f(x1)}\n20\n${f(H - y1)}\n11\n${f(x2)}\n21\n${f(H - y2)}`);
    }
  };
  const num = (el: Element, k: string, d = 0) => { const v = parseFloat(el.getAttribute(k) ?? ""); return Number.isFinite(v) ? v : d; };
  const walk = (el: Element, parent: M) => {
    const tag = el.localName;
    if (["defs", "pattern", "marker", "clipPath", "mask", "style", "title", "desc", "symbol"].includes(tag)) return;
    const m = mul(parent, parseTransform(el.getAttribute("transform")));
    switch (tag) {
      case "line": line(m, el, [[num(el, "x1"), num(el, "y1")], [num(el, "x2"), num(el, "y2")]]); break;
      case "rect": { const x = num(el, "x"), y = num(el, "y"), w = num(el, "width"), h = num(el, "height"); if (w && h) line(m, el, [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]); break; }
      case "polyline": case "polygon": {
        const v = (el.getAttribute("points") ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
        const pts: Array<[number, number]> = [];
        for (let k = 0; k + 1 < v.length; k += 2) pts.push([v[k]!, v[k + 1]!]);
        if (tag === "polygon" && pts.length) pts.push(pts[0]!);
        line(m, el, pts);
        break;
      }
      case "circle": case "ellipse": {
        const cx = num(el, "cx"), cy = num(el, "cy");
        const rx = tag === "circle" ? num(el, "r") : num(el, "rx"), ry = tag === "circle" ? rx : num(el, "ry");
        const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
        if (tag === "circle" && Math.abs(sx - sy) < 1e-6 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9) {
          const [px, py] = apply(m, cx, cy);
          const { layer, ltype } = layerOf(el);
          ents.push(`0\nCIRCLE\n8\n${layer}\n6\n${ltype}\n10\n${f(px)}\n20\n${f(H - py)}\n40\n${f(rx * sx)}`);
        } else {
          const pts: Array<[number, number]> = [];
          for (let k = 0; k <= 72; k++) { const t = (k / 72) * Math.PI * 2; pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
          line(m, el, pts);
        }
        break;
      }
      case "path": for (const p of pathPolylines(el.getAttribute("d") ?? "")) line(m, el, p); break;
      case "text": {
        const t = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!t) break;
        const size = num(el, "font-size", parseFloat(el.getAttribute("style")?.match(/font-size:\s*([\d.]+)/)?.[1] ?? "3.5") || 3.5);
        const [px, py] = apply(m, num(el, "x"), num(el, "y"));
        ents.push(`0\nTEXT\n8\nTEXTES\n10\n${f(px)}\n20\n${f(H - py)}\n40\n${f(size * Math.hypot(m[2], m[3]) * 0.75)}\n1\n${t.replace(/\n/g, " ")}`);
        break;
      }
      default: for (const c of [...el.children]) walk(c, m);
    }
  };
  walk(svg, I);
  const layers = [["CONTOURS", 7, "CONTINUOUS"], ["CACHES", 8, "DASHED"], ["AXES", 1, "CENTER"], ["TEXTES", 5, "CONTINUOUS"]] as const;
  return [
    "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n9\n$INSUNITS\n70\n" + (a.unit === "mm" ? "4" : "0") + "\n0\nENDSEC",
    "0\nSECTION\n2\nTABLES",
    "0\nTABLE\n2\nLTYPE\n70\n3",
    "0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0",
    "0\nLTYPE\n2\nDASHED\n70\n0\n3\nDashed __ __ __\n72\n65\n73\n2\n40\n4.5\n49\n3.0\n49\n-1.5",
    "0\nLTYPE\n2\nCENTER\n70\n0\n3\nCenter ____ _ ____\n72\n65\n73\n4\n40\n13.0\n49\n8.0\n49\n-2.0\n49\n1.0\n49\n-2.0",
    "0\nENDTAB",
    `0\nTABLE\n2\nLAYER\n70\n${layers.length}`,
    ...layers.map(([n, c, lt]) => `0\nLAYER\n2\n${n}\n70\n0\n62\n${c}\n6\n${lt}`),
    "0\nENDTAB\n0\nENDSEC",
    "0\nSECTION\n2\nENTITIES",
    ...ents,
    "0\nENDSEC\n0\nEOF\n",
  ].join("\n");
}
