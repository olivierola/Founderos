import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { cb, pixelSize, sizeOf, type Artifact, type Project } from "../../api";
import type { ElementInfo, FrameKey, SceneHandle } from "../../render/ArtifactView";
import { at, duplicate, edit, nudge, removeAt, restack, type DocKind, type Path } from "./doc";
import { nodeFromSvgId } from "./mermaid";
import { duplicateObj, readSpec, removeObj, writeSpec } from "./sceneSpec";
import { defaultView, studioOf, type StudioKind, type ViewOpts } from "./studios";
import { useDraft, type Draft } from "./useDraft";

// Le cerveau d'un studio : le brouillon, ce qui est sélectionné, l'affichage,
// les contrôles mesurés, et les gestes communs (clavier, déplacer, dupliquer).

export interface AskTarget { target: string | null; tag: string; text: string; x?: number; y?: number }

export interface RenderIssue { level: "major" | "minor"; kind: "overflow" | "contrast" | "size" | "image" | "error"; text: string; box?: { x: number; y: number; w: number; h: number } }

export interface StudioCtl {
  project: Project; artifact: Artifact; kind: StudioKind; docKind: DocKind | null; draft: Draft;
  size: { w: number; h: number }; unit: "px" | "mm"; pxPerMm: number | null;
  brand: Array<{ name: string; hex: string }>;
  sel: ElementInfo | null; selPath: Path | null; onFrameSelect: (i: ElementInfo | null) => void; selectPath: (p: Path | null) => void;
  node: string | null; setNode: (id: string | null) => void;
  scenePath: Path | null; setScenePath: (p: Path | null) => void;
  hidden: string[]; toggleHidden: (id: string) => void; setHidden: (ids: string[]) => void;
  view: ViewOpts; setView: (p: Partial<ViewOpts>) => void;
  checks: { issues: RenderIssue[] | null; loading: boolean; error: string | null; run: () => void; hover: number | null; setHover: (i: number | null) => void; skipped: boolean };
  focusTick: number; focusText: () => void;
  pointer: { x: number; y: number } | null; setPointer: (p: { x: number; y: number } | null) => void;
  scene: RefObject<SceneHandle | null>;
  editDoc: (fn: (root: Element, doc: Document) => boolean | void, label: string, mergeKey?: string) => void;
  editSel: (fn: (el: Element, root: Element, doc: Document) => boolean | void, label: string, mergeKey?: string) => void;
  onMove: (path: Path, dx: number, dy: number) => void;
  onKey: (k: FrameKey) => boolean;
  ask: (t: AskTarget | null) => void;
}

const NONE = { id: "", project_id: "", name: "", format: "svg", discipline: "", width: 1, height: 1, unit: "px", preset: null, status: "draft", version: 0, parent_id: null, position: 0, created_at: "", updated_at: "" } as Artifact;

/** null tant qu'aucune œuvre n'est ouverte (les hooks tournent quand même, dans le même ordre). */
export function useStudio({ project, artifact: open, content, roles, scene, checksOn, onAsk }: {
  project: Project; artifact: Artifact | null; content: string | null; roles: string[]; scene: RefObject<SceneHandle | null>; checksOn: boolean; onAsk: (t: AskTarget | null) => void;
}): StudioCtl | null {
  const artifact = open ?? NONE;
  const kind = studioOf(artifact, project, { roles, content });
  const docKind: DocKind | null = artifact.format === "svg" ? "svg" : artifact.format === "html" ? "html" : null;
  const draft = useDraft(open, content);
  const size = pixelSize(artifact);
  const unit = artifact.unit === "mm" ? "mm" : "px";
  const pxPerMm = unit === "mm" ? size.w / sizeOf(artifact).width : null;
  const brand = useMemo(() => (project.brand?.colors ?? []).filter((c) => c?.hex), [project.brand?.colors]);

  const [sel, setSel] = useState<ElementInfo | null>(null);
  const [selPath, setSelPath] = useState<Path | null>(null);
  const [node, setNode] = useState<string | null>(null);
  const [scenePath, setScenePath] = useState<Path | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [view, setViewState] = useState<ViewOpts>(() => defaultView(kind, unit));
  const [focusTick, setFocusTick] = useState(0);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setSel(null); setSelPath(null); setNode(null); setScenePath(null); setHidden([]); setViewState(defaultView(kind, unit));
  }, [artifact.id, kind, unit]);

  const setView = useCallback((p: Partial<ViewOpts>) => setViewState((v) => ({ ...v, ...p })), []);
  const onFrameSelect = useCallback((info: ElementInfo | null) => {
    if (kind === "diagram") { setNode(nodeFromSvgId(info?.node)); setSel(null); setSelPath(null); return; }
    setSel(info);
    setSelPath(info?.path ?? null);
  }, [kind]);
  const selectPath = useCallback((p: Path | null) => { setSelPath(p); if (!p) setSel(null); }, []);

  const text = draft.text;
  const editDoc = useCallback((fn: (root: Element, doc: Document) => boolean | void, label: string, mergeKey?: string) => {
    if (!docKind) return;
    const next = edit(text, docKind, fn);
    if (next !== text) draft.set(next, label, mergeKey);
  }, [docKind, text, draft]);
  const editSel = useCallback((fn: (el: Element, root: Element, doc: Document) => boolean | void, label: string, mergeKey?: string) => {
    if (!selPath) return;
    editDoc((root, doc) => {
      const el = at(root, selPath);
      if (!el || (sel && el.localName.toLowerCase() !== sel.tag)) return false;
      return fn(el, root, doc);
    }, label, mergeKey);
  }, [selPath, sel, editDoc]);

  const onMove = useCallback((path: Path, dx: number, dy: number) => {
    if (!docKind || (!dx && !dy)) return;
    editDoc((root) => { const el = at(root, path); if (!el) return false; nudge(el, dx, dy); }, "élément déplacé");
  }, [docKind, editDoc]);

  // Les gestes au clavier, qu'ils viennent du cadre de l'œuvre ou de la page.
  const onKey = useCallback((k: FrameKey): boolean => {
    const key = k.key.toLowerCase();
    if (k.ctrl && key === "z") { if (k.shift) draft.redo(); else draft.undo(); return true; }
    if (k.ctrl && key === "y") { draft.redo(); return true; }
    if (k.ctrl && key === "s") { void draft.save(); return true; }
    if (kind === "scene") {
      const spec = readSpec(text);
      if (!spec || !scenePath) return false;
      if (k.ctrl && key === "d") { const r = duplicateObj(spec, scenePath); draft.set(writeSpec(r.spec), "objet dupliqué"); setScenePath(r.path); return true; }
      if (key === "delete" || key === "backspace") { draft.set(writeSpec(removeObj(spec, scenePath)), "objet supprimé"); setScenePath(null); return true; }
      if (key === "escape") { setScenePath(null); return true; }
      return false;
    }
    if (!docKind || !selPath) return false;
    if (key === "escape") { selectPath(null); return true; }
    if (k.ctrl && key === "d") { let np: Path | null = null; editDoc((root) => { np = duplicate(root, selPath); return !!np; }, "élément dupliqué"); if (np) setSelPath(np); return true; }
    if (key === "delete" || key === "backspace") { editDoc((root) => removeAt(root, selPath), "élément supprimé"); selectPath(null); return true; }
    const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    const a = arrows[key];
    if (a) { const n = k.shift ? 10 : 1; editDoc((root) => { const el = at(root, selPath); if (!el) return false; nudge(el, a[0] * n, a[1] * n); }, "élément déplacé", `nudge:${selPath.join(".")}`); return true; }
    if (k.ctrl && (key === "]" || key === "[")) { let np: Path | null = null; editDoc((root) => { np = restack(root, selPath, key === "]" ? 1 : -1); return !!np; }, key === "]" ? "élément avancé" : "élément reculé"); if (np) setSelPath(np); return true; }
    return false;
  }, [draft, kind, text, scenePath, docKind, selPath, selectPath, editDoc]);

  // Les contrôles mesurés sur le brouillon (débordements, contrastes, tailles de texte).
  const [issues, setIssues] = useState<RenderIssue[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const skipped = !open || artifact.format === "scene3d" || artifact.format === "image";
  const runId = useRef(0);
  const run = useCallback(() => {
    if (skipped || !text) return;
    const id = ++runId.current;
    setLoading(true);
    setError(null);
    cb<{ issues: RenderIssue[] }>("POST", `/artifacts/${artifact.id}/check`, { content: text })
      .then((r) => { if (id === runId.current) setIssues(r.issues ?? []); })
      .catch((e) => { if (id === runId.current) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (id === runId.current) setLoading(false); });
  }, [artifact.id, text, skipped]);
  useEffect(() => { setIssues(null); setError(null); }, [artifact.id]);
  useEffect(() => {
    if (!checksOn || skipped) return;
    const t = window.setTimeout(run, issues ? 1200 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checksOn, text, artifact.id]);

  if (!open) return null;
  return {
    project, artifact, kind, docKind, draft, size, unit, pxPerMm, brand,
    sel, selPath, onFrameSelect, selectPath, node, setNode, scenePath, setScenePath,
    hidden, toggleHidden: (id) => setHidden((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id])), setHidden,
    view, setView,
    checks: { issues, loading, error, run, hover, setHover, skipped },
    focusTick, focusText: () => setFocusTick((n) => n + 1),
    pointer, setPointer, scene, editDoc, editSel, onMove, onKey, ask: onAsk,
  };
}
