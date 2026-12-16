import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CircleNotchIcon, CubeIcon, WarningIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { cbBase, pixelSize, type Artifact, type Comment } from "../api";
import { buildScene, disposeScene, newRenderer, parseScene, sceneThumbnail } from "./scene3d";

// Le rendu d'une œuvre, quel que soit son format : SVG et HTML dans un cadre
// isolé (sandbox, sans accès à l'application), schéma Mermaid, scène 3D,
// image. Plein écran dans le Studio (zoom, sélection et retouche directe d'un
// élément, épingles), ou en vignette.

export type PickMode = "none" | "select" | "pin" | "edit";
export interface PickInfo { target: string | null; tag: string; text: string; x: number; y: number }
export type CameraView = "front" | "side" | "top" | "three";
export interface SceneHandle {
  snapshot: () => string | null;
  exportGltf: () => Promise<Blob>;
  resetView: () => void;
  camera: () => { position: [number, number, number]; target: [number, number, number]; fov: number } | null;
  setView: (v: CameraView) => void;
}
/** L'élément choisi dans l'œuvre, tel que le cadre le voit (styles calculés, boîte en fractions de l'œuvre). */
export interface ElementInfo {
  path: number[]; tag: string; id: string | null; text: string; svg: boolean; node: string | null; field: string | null;
  ancestors: Array<{ tag: string; id: string | null; path: number[] }>;
  styles: Record<string, string>;
  box: { x: number; y: number; w: number; h: number };
}
export interface FrameKey { key: string; ctrl: boolean; shift: boolean; alt: boolean }

/** Les images citées (cyber-asset:ID) deviennent leurs liens signés. */
export function resolveAssets(content: string, assets: Record<string, string> | undefined): string {
  if (!assets) return content;
  return content.replace(/cyber-asset:([0-9a-f-]{36})/gi, (m, id: string) => {
    const url = assets[id.toLowerCase()];
    return url ? `${cbBase()}${url}` : m;
  });
}

/* eslint-disable no-var */
// Le script glissé dans le cadre. Il tourne dans le document de l'œuvre, sans
// accès à l'application : il ne connaît que les messages qu'on lui envoie.
// Écrit en ES5 et sans variable extérieure (il est copié tel quel).
function inspector() {
  var mode = "none", hover: HTMLDivElement | null = null, selBox: HTMLDivElement | null = null, selPath: number[] | null = null, hidden: string[] = [], track = false;
  var drag: { el: Element; x: number; y: number; moved: boolean; deeper: Element | null; svg: boolean; t0: string; tr0: string; inv: DOMMatrix | null } | null = null;
  var SHOWN = ["fill", "stroke", "strokeWidth", "opacity", "fontSize", "fontFamily", "fontWeight", "color", "backgroundColor", "letterSpacing", "lineHeight", "textAlign", "textAnchor", "strokeDasharray"];
  function root(): Element {
    var b = document.body, f = b && b.firstElementChild;
    return document.documentElement.getAttribute("data-cb-root") === "svg" && f && f.tagName.toLowerCase() === "svg" ? f : b;
  }
  function frame(kind: "hover" | "sel") {
    var el = kind === "hover" ? hover : selBox;
    if (el) return el;
    el = document.createElement("div");
    el.style.cssText = "position:fixed;pointer-events:none;z-index:2147483647;display:none;border-radius:1px;" + (kind === "hover" ? "outline:1px dashed rgba(109,91,208,.9);outline-offset:1px" : "outline:1.5px solid #6d5bd0;outline-offset:1px;background:rgba(109,91,208,.06)");
    document.documentElement.appendChild(el);
    if (kind === "hover") hover = el; else selBox = el;
    return el;
  }
  function place(el: HTMLDivElement, t: Element | null) {
    if (!t || !(t as HTMLElement).getBoundingClientRect) { el.style.display = "none"; return; }
    var r = t.getBoundingClientRect();
    el.style.display = "block"; el.style.left = r.left + "px"; el.style.top = r.top + "px"; el.style.width = r.width + "px"; el.style.height = r.height + "px";
  }
  function pathOf(el: Element | null): number[] | null {
    var r = root(), p: number[] = [], e = el;
    while (e && e !== r) { var par: Element | null = e.parentElement; if (!par) return null; p.unshift(Array.prototype.indexOf.call(par.children, e)); e = par; }
    return e === r ? p : null;
  }
  function at(p: number[] | null): Element | null {
    if (!p) return null;
    var e: Element | null = root();
    for (var i = 0; i < p.length; i++) { e = e && e.children[p[i]!] ? e.children[p[i]!]! : null; if (!e) return null; }
    return e;
  }
  function named(el: Element | null) { for (var e = el; e && e !== document.documentElement; e = e.parentElement) if (e.id) return e; return null; }
  function pickable(t: EventTarget | null): Element | null {
    var el = t as Element | null, r = root();
    if (!el || !el.tagName) return null;
    var tag = el.tagName.toLowerCase();
    if (tag === "tspan" && el.parentElement && el.parentElement.tagName.toLowerCase() === "text" && !el.hasAttribute("data-field")) el = el.parentElement;
    if (el === r || el === document.body || el === document.documentElement) return null;
    return pathOf(el) ? el : null;
  }
  function info(el: Element) {
    var cs = getComputedStyle(el), st: Record<string, string> = {}, r = el.getBoundingClientRect();
    for (var i = 0; i < SHOWN.length; i++) st[SHOWN[i]!] = (cs as unknown as Record<string, string>)[SHOWN[i]!] || "";
    var anc: Array<{ tag: string; id: string | null; path: number[] }> = [];
    for (var e = el.parentElement; e && e !== root(); e = e.parentElement) anc.unshift({ tag: e.tagName.toLowerCase(), id: e.id || null, path: pathOf(e) || [] });
    var node: string | null = null;
    for (var n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) if (n.classList && n.classList.contains("node") && n.id) { node = n.id; break; }
    var field: string | null = null;
    for (var f: Element | null = el; f && f !== document.documentElement; f = f.parentElement) if (f.getAttribute && f.getAttribute("data-field")) { field = f.getAttribute("data-field"); break; }
    return {
      path: pathOf(el) || [], tag: el.tagName.toLowerCase(), id: el.id || null, text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 300),
      svg: el.namespaceURI === "http://www.w3.org/2000/svg", node: node, field: field, ancestors: anc, styles: st,
      box: { x: r.left / innerWidth, y: r.top / innerHeight, w: r.width / innerWidth, h: r.height / innerHeight },
    };
  }
  function post(m: Record<string, unknown>) { m.source = "cyberbuild-art"; parent.postMessage(m, "*"); }
  function select(el: Element | null, quiet?: boolean) {
    selPath = el ? pathOf(el) : null;
    place(frame("sel"), el);
    if (!quiet) post({ type: "selected", info: el ? info(el) : null });
  }
  function refresh() {
    var el = at(selPath);
    if (selPath && !el) { selPath = null; post({ type: "selected", info: null }); }
    place(frame("sel"), el);
    if (el) post({ type: "selected", info: info(el) });
  }
  function applyHidden() {
    var all = document.querySelectorAll("[data-cb-hidden]");
    for (var i = 0; i < all.length; i++) { (all[i] as HTMLElement).style.display = all[i]!.getAttribute("data-cb-hidden") || ""; all[i]!.removeAttribute("data-cb-hidden"); }
    for (var j = 0; j < hidden.length; j++) {
      var el = document.getElementById(hidden[j]!) as HTMLElement | null;
      if (el && el.style) { el.setAttribute("data-cb-hidden", el.style.display || ""); el.style.display = "none"; }
    }
  }
  function css() {
    document.documentElement.style.cursor = mode === "select" || mode === "pin" ? "crosshair" : "";
    if (mode === "none" && hover) hover.style.display = "none";
    if (mode !== "edit" && selBox) selBox.style.display = "none";
  }
  window.addEventListener("message", function (e) {
    var d = e.data || {};
    if (d.source !== "cyberbuild") return;
    if (d.type === "mode") { mode = d.mode; css(); if (mode === "edit") refresh(); }
    else if (d.type === "select") { select(at(d.path || null), true); var el = at(selPath); if (el) post({ type: "selected", info: info(el) }); }
    else if (d.type === "hide") { hidden = d.ids || []; applyHidden(); refresh(); }
    else if (d.type === "track") track = !!d.on;
    else if (d.type === "patch") {
      if (d.kind === "html") {
        var nd = new DOMParser().parseFromString(d.markup, "text/html");
        if (document.head.innerHTML !== nd.head.innerHTML) document.head.innerHTML = nd.head.innerHTML;
        var ba = nd.body.attributes, bb = document.body;
        while (bb.attributes.length) bb.removeAttribute(bb.attributes[0]!.name);
        for (var k = 0; k < ba.length; k++) bb.setAttribute(ba[k]!.name, ba[k]!.value);
        bb.innerHTML = nd.body.innerHTML;
      } else {
        var holder = document.createElement("div");
        holder.innerHTML = d.markup;
        var svg = holder.querySelector("svg"), old = root();
        if (svg && old && old.tagName.toLowerCase() === "svg") old.replaceWith(svg);
      }
      applyHidden();
      if (hover) hover.style.display = "none";
      if (mode === "edit") refresh();
    }
  });
  document.addEventListener("mousemove", function (e) {
    if (track) post({ type: "pointer", x: e.clientX, y: e.clientY });
    if (drag) {
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true;
      if (hover) hover.style.display = "none";
      if (drag.svg && drag.inv) {
        var ux = drag.inv.a * dx + drag.inv.c * dy, uy = drag.inv.b * dx + drag.inv.d * dy;
        drag.el.setAttribute("transform", ("translate(" + ux + " " + uy + ") " + drag.t0).trim());
      } else {
        var m0 = (drag.tr0 || "").match(/(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?/);
        (drag.el as HTMLElement).style.translate = ((m0 ? +m0[1]! : 0) + dx) + "px " + ((m0 && m0[2] ? +m0[2] : 0) + dy) + "px";
      }
      place(frame("sel"), drag.el);
      return;
    }
    if (mode === "none") return;
    var t = mode === "edit" ? pickable(e.target) : named(e.target as Element) || (e.target as Element);
    place(frame("hover"), t && t !== at(selPath) ? t : null);
  }, true);
  document.addEventListener("mouseleave", function () { if (hover) hover.style.display = "none"; if (track) post({ type: "pointer", x: -1, y: -1 }); });
  document.addEventListener("mousedown", function (e) {
    if (mode !== "edit" || e.button !== 0) return;
    var t = pickable(e.target), cur = at(selPath);
    if (!t) { select(null); return; }
    e.preventDefault();
    var target = cur && cur !== t && cur.contains(t) ? cur : t;
    if (target !== cur) select(target);
    var svg = target.namespaceURI === "http://www.w3.org/2000/svg", inv: DOMMatrix | null = null;
    if (svg) { var pm = (target.parentNode as SVGGraphicsElement).getScreenCTM && (target.parentNode as SVGGraphicsElement).getScreenCTM(); inv = pm ? pm.inverse() : null; }
    drag = { el: target, x: e.clientX, y: e.clientY, moved: false, deeper: target === cur && cur !== t ? t : null, svg: svg, t0: target.getAttribute("transform") || "", tr0: (target as HTMLElement).style ? (target as HTMLElement).style.translate : "", inv: inv };
  }, true);
  document.addEventListener("mouseup", function (e) {
    if (!drag) return;
    var d = drag; drag = null;
    if (d.moved) {
      var dx = e.clientX - d.x, dy = e.clientY - d.y, ux = dx, uy = dy;
      if (d.svg && d.inv) { ux = d.inv.a * dx + d.inv.c * dy; uy = d.inv.b * dx + d.inv.d * dy; d.el.setAttribute("transform", ("translate(" + ux + " " + uy + ") " + d.t0).trim()); }
      post({ type: "moved", path: pathOf(d.el), dx: ux, dy: uy });
    } else if (d.deeper) select(d.deeper);
  }, true);
  document.addEventListener("click", function (e) {
    if (mode === "none") return;
    e.preventDefault(); e.stopPropagation();
    if (mode === "edit") return;
    var el = e.target as Element, n = named(el);
    var t = (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
    post({ type: "pick", target: n ? "#" + n.id : null, tag: (el.tagName || "").toLowerCase(), text: t, x: e.clientX / innerWidth, y: e.clientY / innerHeight });
  }, true);
  document.addEventListener("dblclick", function (e) { if (mode === "edit") { e.preventDefault(); post({ type: "dblclick" }); } }, true);
  document.addEventListener("keydown", function (e) {
    var k = e.key, ctrl = e.ctrlKey || e.metaKey;
    if (k === "Escape") { post({ type: "escape" }); return; }
    if (mode === "none") return;
    var mine = ctrl && /^[zysd]$/i.test(k) || (mode === "edit" && /^(Arrow(Up|Down|Left|Right)|Delete|Backspace)$/.test(k));
    if (!mine && !(ctrl && /^[0-9+=-]$/.test(k))) return;
    e.preventDefault();
    post({ type: "key", key: k, ctrl: ctrl, shift: e.shiftKey, alt: e.altKey });
  }, true);
  window.addEventListener("resize", function () { if (mode === "edit") place(frame("sel"), at(selPath)); });
}
/* eslint-enable no-var */

const INSPECTOR = `<script>(${inspector.toString()})();</script>`;

function svgDoc(svg: string, interactive: boolean, fit: "fill" | "contain" = "fill") {
  const css = fit === "fill"
    ? "html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}body>svg{display:block;width:100%;height:100%}"
    : "html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#fff;display:flex;align-items:center;justify-content:center;font-family:Inter,Arial,Helvetica,sans-serif}body>svg{display:block;max-width:96%;max-height:96%;width:auto;height:auto}";
  return `<!doctype html><html data-cb-root="svg"><head><meta charset="utf-8"><style>${css}</style></head><body>${svg}${interactive ? INSPECTOR : ""}</body></html>`;
}

function htmlDoc(html: string, interactive: boolean) {
  if (!interactive) return html;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${INSPECTOR}</body>`) : `${html}${INSPECTOR}`;
}

// ── Mermaid (chargé à la demande) ──────────────────────────────────────────

let mermaidReady: Promise<typeof import("mermaid").default> | null = null;
let seq = 0;
const diagrams = new Map<string, string>();

function loadMermaid() {
  mermaidReady ??= import("mermaid").then((m) => {
    m.default.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", fontFamily: "Inter, system-ui, sans-serif" });
    return m.default;
  });
  return mermaidReady;
}

/** Vérifie un code Mermaid sans rien dessiner : null s'il est lisible, sinon le message d'erreur. */
export async function checkMermaid(code: string): Promise<string | null> {
  const mermaid = await loadMermaid();
  try { await mermaid.parse(code); return null; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

export async function renderMermaid(code: string): Promise<string> {
  const hit = diagrams.get(code);
  if (hit) return hit;
  const mermaid = await loadMermaid();
  await mermaid.parse(code);
  const id = `cbm${++seq}`;
  try {
    const { svg } = await mermaid.render(id, code);
    if (diagrams.size > 40) diagrams.delete(diagrams.keys().next().value!);
    diagrams.set(code, svg);
    return svg;
  } finally {
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
  }
}

/** Le dernier rendu lisible reste affiché quand le code devient invalide (on est peut-être en train de l'écrire). */
function useMermaid(code: string | null) {
  const [state, setState] = useState<{ svg: string | null; error: string | null }>({ svg: null, error: null });
  useEffect(() => {
    if (code === null) return;
    let alive = true;
    const t = window.setTimeout(() => {
      renderMermaid(code).then((svg) => alive && setState({ svg, error: null }), (e) => alive && setState((s) => ({ svg: s.svg, error: e instanceof Error ? e.message : String(e) })));
    }, diagrams.has(code) ? 0 : 120);
    return () => { alive = false; window.clearTimeout(t); };
  }, [code]);
  return state;
}

// ── La vue ────────────────────────────────────────────────────────────────

export interface ScenePick { selected: number[] | null; onSelect: (path: number[] | null) => void; autoRotate?: boolean }

export const ArtifactView = forwardRef<SceneHandle | null, {
  artifact: Pick<Artifact, "format" | "width" | "height" | "unit" | "name">;
  content: string | null | undefined;
  assets?: Record<string, string>;
  thumb?: boolean;
  zoom?: number | "fit";
  pickMode?: PickMode;
  onPick?: (p: PickInfo) => void;
  onEscape?: () => void;
  pins?: Comment[];
  activePin?: string | null;
  onPinClick?: (c: Comment) => void;
  onScale?: (s: number) => void;
  className?: string;
  overlay?: ReactNode;
  /** Les retouches arrivent sans recharger le cadre. */
  live?: boolean;
  selectedPath?: number[] | null;
  onSelect?: (info: ElementInfo | null) => void;
  onMove?: (path: number[], dx: number, dy: number) => void;
  onKey?: (k: FrameKey) => void;
  onDoubleClick?: () => void;
  onPointer?: (p: { x: number; y: number } | null) => void;
  hiddenIds?: string[];
  /** Posé sur le plan de travail, à l'échelle de l'œuvre (repères, mesures, contrôles). */
  artOverlay?: ReactNode;
  surface?: string;
  artStyle?: CSSProperties;
  scenePick?: ScenePick;
}>(function ArtifactView(props, ref) {
  const { artifact, content, assets, thumb, zoom = "fit", pickMode = "none", onPick, onEscape, pins, activePin, onPinClick, onScale, className, overlay, live, selectedPath, onSelect, onMove, onKey, onDoubleClick, onPointer, hiddenIds, artOverlay, surface, artStyle, scenePick } = props;
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const { w, h } = pixelSize(artifact);
  const interactive = !thumb && !!onPick;
  const text = content ?? "";
  const mermaid = useMermaid(artifact.format === "diagram" && text ? text : null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const pad = thumb ? 0 : 48;
  const fit = size.w && size.h ? Math.min((size.w - pad) / w, (size.h - pad) / h) : 0;
  const scale = Math.max(0.02, zoom === "fit" ? Math.min(fit, thumb ? 10 : 1.5) : zoom);
  useEffect(() => { onScale?.(scale); }, [scale, onScale]);

  // Ce qui part vers le cadre.
  const post = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ source: "cyberbuild", ...m }, "*");
  const loaded = useRef(false);
  const sent = useRef<{ sel: string | null; hide: string; mode: string; track: boolean }>({ sel: null, hide: "", mode: "", track: false });
  const selKey = selectedPath ? selectedPath.join(".") : null;
  const hideKey = (hiddenIds ?? []).join("|");
  const sync = (force = false) => {
    if (!loaded.current) return;
    const s = sent.current;
    if (force || s.mode !== pickMode) { post({ type: "mode", mode: pickMode }); s.mode = pickMode; }
    if (force || s.hide !== hideKey) { post({ type: "hide", ids: hiddenIds ?? [] }); s.hide = hideKey; }
    if (force || s.track !== !!onPointer) { post({ type: "track", on: !!onPointer }); s.track = !!onPointer; }
    if (force || s.sel !== selKey) { post({ type: "select", path: selectedPath ?? null }); s.sel = selKey; }
  };
  useEffect(() => { sync(); });

  const handlers = useRef({ onPick, onEscape, onSelect, onMove, onKey, onDoubleClick, onPointer });
  handlers.current = { onPick, onEscape, onSelect, onMove, onKey, onDoubleClick, onPointer };
  useEffect(() => {
    if (!interactive) return;
    const on = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as Record<string, unknown> & Partial<PickInfo>;
      if (d?.source !== "cyberbuild-art") return;
      const hd = handlers.current;
      if (d.type === "pick") hd.onPick?.({ target: (d.target as string) ?? null, tag: (d.tag as string) ?? "", text: (d.text as string) ?? "", x: Number(d.x) || 0, y: Number(d.y) || 0 });
      else if (d.type === "selected") { const info = (d.info as ElementInfo | null) ?? null; sent.current.sel = info ? info.path.join(".") : null; hd.onSelect?.(info); }
      else if (d.type === "moved" && Array.isArray(d.path)) hd.onMove?.(d.path as number[], Number(d.dx) || 0, Number(d.dy) || 0);
      else if (d.type === "key") hd.onKey?.({ key: String(d.key), ctrl: !!d.ctrl, shift: !!d.shift, alt: !!d.alt });
      else if (d.type === "dblclick") hd.onDoubleClick?.();
      else if (d.type === "pointer") hd.onPointer?.(Number(d.x) < 0 ? null : { x: Number(d.x), y: Number(d.y) });
      else if (d.type === "escape") hd.onEscape?.();
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [interactive]);

  // Le contenu : le cadre se charge une fois, les retouches suivantes y sont glissées.
  const markup = useMemo(() => {
    if (!text) return null;
    if (artifact.format === "svg" || artifact.format === "html") return resolveAssets(text, assets);
    if (artifact.format === "diagram") return mermaid.svg;
    return null;
  }, [text, artifact.format, assets, mermaid.svg]);
  const doc = useMemo(() => {
    if (!markup) return null;
    return artifact.format === "html" ? htmlDoc(markup, interactive) : svgDoc(markup, interactive, artifact.format === "diagram" ? "contain" : "fill");
  }, [markup, artifact.format, interactive]);
  const patchable = !!live && interactive && !!markup && (artifact.format !== "html" || !/<script/i.test(markup));
  const [frameDoc, setFrameDoc] = useState<string | null>(doc);
  const shown = useRef<string | null>(doc);
  useEffect(() => {
    if (doc === shown.current) return;
    if (patchable && frameDoc && loaded.current && markup) {
      post({ type: "patch", kind: artifact.format === "html" ? "html" : "svg", markup });
      shown.current = doc;
      return;
    }
    shown.current = doc;
    loaded.current = false;
    setFrameDoc(doc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);

  const scene = artifact.format === "scene3d";
  const sceneHandle = useRef<SceneHandle | null>(null);
  useImperativeHandle(ref, () => ({
    snapshot: () => sceneHandle.current?.snapshot() ?? null,
    exportGltf: () => sceneHandle.current?.exportGltf() ?? Promise.reject(new Error("pas de scène")),
    resetView: () => sceneHandle.current?.resetView(),
    camera: () => sceneHandle.current?.camera() ?? null,
    setView: (v) => sceneHandle.current?.setView(v),
  }), []);

  let body: ReactNode;
  if (!text) body = <Placeholder thumb={thumb}>{thumb ? null : "Pas encore de contenu"}</Placeholder>;
  else if (artifact.format === "image") {
    const src = resolveAssets(text.trim(), assets);
    body = src.startsWith("http") ? <img src={src} alt={artifact.name} className="h-full w-full object-contain" draggable={false} /> : <Placeholder thumb={thumb}>Image introuvable</Placeholder>;
  } else if (scene) {
    body = thumb ? <SceneThumb text={text} /> : <SceneView ref={sceneHandle} text={text} pick={scenePick} />;
  } else if (artifact.format === "diagram" && mermaid.error && !mermaid.svg) {
    body = <Placeholder thumb={thumb} error>{thumb ? null : `Schéma illisible : ${mermaid.error}`}</Placeholder>;
  } else if (!frameDoc) {
    body = <Placeholder thumb={thumb}><CircleNotchIcon className="h-4 w-4 animate-spin" /></Placeholder>;
  } else {
    body = (
      <iframe ref={frame} title={artifact.name} srcDoc={frameDoc} sandbox={interactive ? "allow-scripts" : ""} tabIndex={thumb ? -1 : 0} aria-hidden={thumb || undefined}
        onLoad={() => { loaded.current = true; sync(true); if (shown.current !== frameDoc && patchable && markup) post({ type: "patch", kind: artifact.format === "html" ? "html" : "svg", markup }); }}
        className={cn("block border-0 bg-transparent", thumb && "pointer-events-none")} style={{ width: w, height: h }} />
    );
  }

  // La 3D et l'image remplissent la zone ; le reste se pose sur un plan de travail à l'échelle.
  if (scene || artifact.format === "image") {
    return (
      <div ref={box} className={cn("relative h-full w-full overflow-hidden", className)}>
        {artifact.format === "image" && !thumb ? <div className="absolute inset-6">{body}</div> : body}
        {overlay}
      </div>
    );
  }

  return (
    <div ref={box} className={cn("relative h-full w-full overflow-auto scrollbar-hide", thumb && "overflow-hidden", className)}>
      <div className="flex min-h-full min-w-full items-center justify-center" style={{ padding: thumb ? 0 : pad / 2 }}>
        <div className={cn("relative shrink-0", !thumb && "shadow-[0_1px_3px_rgba(0,0,0,0.08),0_8px_24px_-12px_rgba(0,0,0,0.25)]")} style={{ width: w * scale, height: h * scale, background: surface ?? "#fff", ...artStyle }}>
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: w, height: h, transform: `scale(${scale})` }}>{body}</div>
          {artOverlay}
          {artifact.format === "diagram" && mermaid.error && mermaid.svg && !thumb && (
            <div className="absolute inset-x-3 bottom-3 z-10 flex items-start gap-2 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-[12px] text-red-700 dark:border-red-900">
              <WarningIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="line-clamp-2">Code invalide, l'aperçu montre la dernière version lisible. {mermaid.error}</span>
            </div>
          )}
          {pins?.map((c, i) => c.x === null || c.y === null ? null : (
            <button key={c.id} onClick={() => onPinClick?.(c)} title={c.text}
              className={cn("absolute z-10 grid h-6 w-6 -translate-x-1/2 -translate-y-full place-items-center rounded-full rounded-bl-none border-2 border-white text-[11px] font-semibold text-white shadow",
                c.resolved ? "bg-muted-foreground/70" : "bg-[#6d5bd0]", activePin === c.id && "ring-2 ring-[#6d5bd0]/40")}
              style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}>
              {i + 1}
            </button>
          ))}
        </div>
      </div>
      {overlay}
    </div>
  );
});

function Placeholder({ children, thumb, error }: { children?: ReactNode; thumb?: boolean; error?: boolean }) {
  return (
    <div className={cn("grid h-full w-full place-items-center p-4 text-center text-[12.5px]", thumb ? "bg-muted" : "bg-white", error ? "text-red-700" : "text-muted-foreground")}>
      <div className="flex max-w-[44ch] items-center gap-2">{error && <WarningIcon className="h-4 w-4 shrink-0" />}{children}</div>
    </div>
  );
}

function SceneThumb({ text }: { text: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setUrl(sceneThumbnail(text)), 30);
    return () => window.clearTimeout(id);
  }, [text]);
  return url ? <img src={url} alt="" className="h-full w-full object-cover" draggable={false} /> : <div className="grid h-full w-full place-items-center bg-muted"><CubeIcon className="h-6 w-6 text-muted-foreground" /></div>;
}

const samePath = (a: unknown, b: number[] | null | undefined) => Array.isArray(a) && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

/** La scène 3D vivante : on tourne autour, on choisit un objet, on capture, on exporte en glTF. La caméra tient entre deux retouches. */
const SceneView = forwardRef<SceneHandle | null, { text: string; pick?: ScenePick }>(function SceneView({ text, pick }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const api = useRef<{
    renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; controls: OrbitControls; built: ReturnType<typeof buildScene> | null;
    camKey: string | null; home: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null; helper: THREE.BoxHelper | null;
  } | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;

  useImperativeHandle(ref, () => ({
    snapshot: () => { const a = api.current; if (!a?.built) return null; a.renderer.render(a.built.scene, a.camera); return a.renderer.domElement.toDataURL("image/png"); },
    exportGltf: async () => {
      const a = api.current;
      if (!a?.built) throw new Error("pas de scène");
      const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
      const out = await new GLTFExporter().parseAsync(a.built.root, { binary: true });
      return new Blob([out as ArrayBuffer], { type: "model/gltf-binary" });
    },
    resetView: () => { const a = api.current; if (!a?.home) return; a.camera.position.copy(a.home.pos); a.camera.fov = a.home.fov; a.camera.updateProjectionMatrix(); a.controls.target.copy(a.home.target); a.controls.update(); },
    camera: () => {
      const a = api.current;
      if (!a) return null;
      const r = (n: number) => Math.round(n * 1000) / 1000;
      return { position: [r(a.camera.position.x), r(a.camera.position.y), r(a.camera.position.z)], target: [r(a.controls.target.x), r(a.controls.target.y), r(a.controls.target.z)], fov: Math.round(a.camera.fov) };
    },
    setView: (v) => {
      const a = api.current;
      if (!a?.built) return;
      const b = new THREE.Box3().setFromObject(a.built.root);
      if (b.isEmpty()) return;
      const c = b.getCenter(new THREE.Vector3());
      const r = Math.max(0.3, b.getSize(new THREE.Vector3()).length() / 2);
      const d = (r / Math.sin(THREE.MathUtils.degToRad(a.camera.fov) / 2)) * 1.05;
      const dir = v === "front" ? new THREE.Vector3(0, 0, 1) : v === "side" ? new THREE.Vector3(1, 0, 0) : v === "top" ? new THREE.Vector3(0, 1, 0.0001) : new THREE.Vector3(0.62, 0.48, 0.62);
      a.camera.position.copy(c.clone().add(dir.normalize().multiplyScalar(d)));
      a.controls.target.copy(c);
      a.controls.update();
    },
  }), []);

  // Le moteur : monté une fois.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = newRenderer(); } catch { setError("WebGL indisponible dans ce navigateur"); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 500);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotateSpeed = 1.2;
    api.current = { renderer, camera, controls, built: null, camKey: null, home: null, helper: null };
    const resize = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    let raf = 0;
    const loop = () => {
      const a = api.current;
      if (a?.built) { controls.autoRotate = !!pickRef.current?.autoRotate; controls.update(); a.helper?.update(); renderer.render(a.built.scene, camera); }
      raf = requestAnimationFrame(loop);
    };
    loop();
    // Un clic sans glisser choisit un objet : le premier niveau d'abord, puis on descend d'un cran à chaque clic.
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      const a = api.current, p = pickRef.current;
      if (!down || !a?.built || !p) return;
      const moved = Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y);
      down = null;
      if (moved > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(a.built.root.children, true).find((i) => Array.isArray(i.object.userData.path));
      if (!hit) { p.onSelect(null); return; }
      const deep = hit.object.userData.path as number[];
      const cur = p.selected;
      const inside = cur && cur.length < deep.length && cur.every((x, i) => x === deep[i]);
      p.onSelect(inside ? deep.slice(0, cur!.length + 1) : deep.slice(0, 1));
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose();
      if (api.current?.built) disposeScene(api.current.built.scene);
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
  }, []);

  // La scène : reconstruite à chaque retouche, la caméra ne bouge que si la scène en impose une nouvelle.
  useEffect(() => {
    const a = api.current, el = host.current;
    if (!a || !el) return;
    const { spec, error: e } = parseScene(text);
    if (!spec) { setError(e); return; }
    setError(null);
    const built = buildScene(spec, Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight), a.renderer);
    const old = a.built;
    a.built = built;
    if (a.helper) { old?.scene.remove(a.helper); a.helper.dispose(); a.helper = null; }
    if (old) disposeScene(old.scene);
    const camKey = JSON.stringify(spec.camera ?? null);
    if (!old || camKey !== a.camKey) {
      a.camera.position.copy(built.camera.position);
      a.camera.fov = built.camera.fov;
      a.camera.updateProjectionMatrix();
      a.controls.target.copy(built.target);
      a.controls.update();
      a.home = { pos: built.camera.position.clone(), target: built.target.clone(), fov: built.camera.fov };
      a.camKey = camKey;
    }
    markSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const selKey = pick?.selected ? pick.selected.join(".") : "";
  function markSelection() {
    const a = api.current;
    if (!a?.built) return;
    if (a.helper) { a.built.scene.remove(a.helper); a.helper.dispose(); a.helper = null; }
    const path = pickRef.current?.selected;
    if (!path) return;
    let target: THREE.Object3D | null = null;
    a.built.root.traverse((o) => { if (!target && samePath(o.userData.path, path)) target = o; });
    if (!target) return;
    a.helper = new THREE.BoxHelper(target, 0x6d5bd0);
    a.built.scene.add(a.helper);
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { markSelection(); }, [selKey]);

  return (
    <div ref={host} className="relative h-full w-full">
      {error && (
        api.current?.built
          ? <div className="absolute inset-x-3 bottom-3 z-10 flex items-start gap-2 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-[12px] text-red-700"><WarningIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="line-clamp-2">Scène illisible, l'aperçu montre la dernière version lisible. {error}</span></div>
          : <div className="absolute inset-0"><Placeholder error>Scène illisible : {error}</Placeholder></div>
      )}
    </div>
  );
});
