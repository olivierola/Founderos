import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowArcLeftIcon, ArrowArcRightIcon, ArrowCounterClockwiseIcon, ArrowLeftIcon, ArrowsClockwiseIcon, ArrowsInIcon, BinocularsIcon, CaretDownIcon, CheckIcon, CircleHalfIcon, CodeIcon,
  CopyIcon, CubeIcon, DeviceMobileIcon, DownloadSimpleIcon, GridFourIcon, ImageIcon, ListIcon, MapPinIcon, MinusIcon, PlusIcon, RulerIcon, SidebarSimpleIcon, StackIcon, UploadSimpleIcon,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Glide } from "@/features/cyberlogie/motion";
import { field } from "@/features/cyberlogie/ui";
import { cn } from "@/lib/utils";
import {
  ago, ARTIFACT_LABEL, cb, FORMAT_LABEL, pixelSize, sizeLabel, useArtifact, useArtifacts, useCatalog, useCbAction, useComments, useJobs, useMissions, useProject, useVersion,
  type Artifact, type Comment, type Format, type Project,
} from "../api";
import { ALL_SECTIONS } from "../nav";
import { ArtifactView, type ElementInfo, type PickInfo, type PickMode, type SceneHandle } from "../render/ArtifactView";
import { EXPORTS, exportArtifact, type ExportKind } from "../render/export";
import { BuildChat, type ArtSelection } from "./Chat";
import { Score } from "./JobCard";
import { Situation } from "./tools/MarketingTools";
import { ArtOverlays } from "./tools/Overlays";
import { ToolPanel, type PanelTab } from "./tools/ToolPanel";
import { ToolButton } from "./tools/ui";
import { useStudio, type AskTarget, type StudioCtl } from "./tools/useStudio";

// Le Studio de Cyberbuild : l'atelier d'un projet, plein écran. À gauche la
// direction artistique et son équipe ; au centre l'œuvre ouverte, qu'on
// retouche directement (brouillon, annuler, enregistrer) ; à droite les outils
// de son métier (graphisme, impression, campagne, dessin technique, schémas,
// 3D), la revue et les remarques ; en bas la planche des œuvres du projet.

type View = "art" | "code" | "versions";
const CHAT_W = "w-[400px] 2xl:w-[440px]";
const snapped = new Set<string>();
const editable = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)); };

export function BuildStudio({ project, base, root, projects, artifactId }: { project: Project; base: string; root: string; projects: Project[]; artifactId?: string }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: projectData } = useProject(project.id);
  const team = projectData?.team ?? [];
  const { data: jobs } = useJobs(project.id);
  const working = (jobs ?? []).some((j) => j.status === "running" || j.status === "queued");
  const { data: artData } = useArtifacts(project.id, working);
  const { data: missions } = useMissions(project.id);
  const artifacts = useMemo(() => artData?.artifacts ?? [], [artData]);
  const assets = artData?.assets ?? {};

  const openId = artifactId && artifacts.some((a) => a.id === artifactId) ? artifactId : artifacts.find((a) => a.status === "review")?.id ?? artifacts[0]?.id ?? null;
  const open = (id: string) => navigate(`${base}/studio/${id}`, { replace: true });
  const { data: art } = useArtifact(openId);
  const current = art?.artifact ?? artifacts.find((a) => a.id === openId) ?? null;
  const content = art?.content ?? current?.content ?? null;
  const allAssets = useMemo(() => ({ ...assets, ...(art?.assets ?? {}) }), [assets, art?.assets]);

  const [view, setView] = useState<View>("art");
  const [chatOpen, setChatOpen] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const [tab, setTab] = useState<PanelTab>("tools");
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [scale, setScale] = useState(1);
  const [picking, setPicking] = useState(false);
  const [selection, setSelection] = useState<ArtSelection | null>(null);
  const [draftPin, setDraftPin] = useState<PickInfo | null>(null);
  const [activePin, setActivePin] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const scene = useRef<SceneHandle | null>(null);
  const { data: comments } = useComments(openId);
  const openComments = (comments ?? []).filter((c) => !c.resolved);
  const annotating = panelOpen && tab === "notes" && view === "art" && !!current && current.format !== "scene3d" && current.format !== "image";

  const onAsk = useCallback((t: AskTarget | null) => {
    if (!current) return;
    setSelection({ artifactId: current.id, artifactName: current.name, target: t?.target ?? null, tag: t?.tag ?? "", text: t?.text ?? "", x: t?.x ?? 0.5, y: t?.y ?? 0.5 });
    setChatOpen(true);
  }, [current]);
  const roles = useMemo(() => (jobs ?? []).filter((j) => openId && (j.artifact_id === openId || j.outputs?.some((o) => o.artifact_id === openId))).map((j) => j.role), [jobs, openId]);
  const ctl = useStudio({ project: projectData?.project ?? project, artifact: current, content, roles, scene, checksOn: panelOpen && tab === "review" && view === "art", onAsk });

  useEffect(() => { setZoom("fit"); setPicking(false); setDraftPin(null); setActivePin(null); }, [openId]);
  useEffect(() => { if (view !== "art") setPicking(false); }, [view]);
  useEffect(() => { if (!annotating) setDraftPin(null); }, [annotating]);

  // Le travail qui a produit l'œuvre : c'est lui qu'on valide.
  const reviewJob = (jobs ?? []).find((j) => j.status === "review" && (j.artifact_id === openId || j.outputs?.some((o) => o.artifact_id === openId))) ?? null;
  const critique = reviewJob?.critique ?? (jobs ?? []).find((j) => j.critique?.artifact_id === openId || j.artifact_id === openId)?.critique ?? null;

  // Une scène 3D se capture une fois par version : la critique et les vignettes du serveur s'en servent.
  useEffect(() => {
    if (!current || current.format !== "scene3d" || !content || view !== "art" || ctl?.draft.dirty) return;
    const key = `${current.id}:${current.version}`;
    if (snapped.has(key)) return;
    const t = window.setTimeout(() => {
      const data = scene.current?.snapshot();
      if (!data) return;
      snapped.add(key);
      void cb("POST", `/artifacts/${current.id}/snapshot`, { version: current.version, data }).catch(() => snapped.delete(key));
    }, 1800);
    return () => window.clearTimeout(t);
  }, [current, content, view, ctl?.draft.dirty]);

  const onPick = useCallback((p: PickInfo) => {
    if (!current) return;
    if (annotating) { setDraftPin(p); return; }
    setSelection({ artifactId: current.id, artifactName: current.name, ...p });
    setPicking(false);
    setChatOpen(true);
  }, [annotating, current]);
  const editableArt = !!current && (current.format === "svg" || current.format === "html" || current.format === "diagram");
  const pickMode: PickMode = picking ? "select" : annotating ? "pin" : editableArt && panelOpen && tab === "tools" && !ctl?.view.measure ? "edit" : "none";

  // Le clavier : annuler, rétablir, enregistrer partout ; les gestes sur l'élément hors des champs de saisie.
  const ctlRef = useRef(ctl);
  ctlRef.current = ctl;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = ctlRef.current;
      if (e.key === "Escape") { setPicking(false); setDraftPin(null); }
      const inField = editable(e.target);
      const inStudio = !!(e.target as HTMLElement | null)?.closest?.("[data-cb-scope]");
      const ctrl = e.metaKey || e.ctrlKey;
      if (ctrl && e.key.toLowerCase() === "b") { e.preventDefault(); setChatOpen((o) => !o); return; }
      if (!c) return;
      if (ctrl && /^[zys]$/i.test(e.key) && (!inField || inStudio)) {
        if (c.onKey({ key: e.key, ctrl: true, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
        return;
      }
      if (inField) return;
      if (!ctrl && e.key.toLowerCase() === "m" && c.kind === "technical") { c.setView({ measure: !c.view.measure }); return; }
      if (!ctrl && e.key.toLowerCase() === "g" && c.docKind) { c.setView({ guides: !c.view.guides }); return; }
      if (c.onKey({ key: e.key, ctrl, shift: e.shiftKey, alt: e.altKey })) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Des retouches non enregistrées : on prévient avant de quitter la page.
  const dirty = !!ctl?.draft.dirty;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const { act, busy } = useCbAction();
  const shown = ctl?.draft.text ?? content;
  const doExport = async (kind: ExportKind) => {
    if (!current || !shown) return;
    try { await exportArtifact(current, shown, allAssets, kind, { snapshot: () => scene.current?.snapshot() ?? null, gltf: () => scene.current?.exportGltf() ?? Promise.reject(new Error("ouvrez la scène")) }); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  };
  const approve = async () => {
    if (!current) return;
    if (ctl?.draft.dirty && !(await ctl.draft.save())) return;
    await act("approve", () => (reviewJob ? cb("POST", `/jobs/${reviewJob.id}/approve`, {}) : cb("PATCH", `/artifacts/${current.id}`, { status: "approved" })), "Œuvre validée");
  };
  const far = !!ctl?.view.far && !!current && current.format !== "scene3d";
  const farZoom = current ? Math.min(1, 180 / Math.max(pixelSize(current).w, pixelSize(current).h)) : 1;
  const flat = !!current && current.format !== "scene3d" && current.format !== "image";

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-screen w-full flex-col overflow-hidden bg-[hsl(var(--sd-ground))] text-foreground">
        {/* ── La barre du haut ── */}
        <header className="flex h-[52px] shrink-0 items-center gap-2 pl-2 pr-3">
          <div className={cn("flex shrink-0 items-center gap-1", chatOpen ? CHAT_W : "")}>
            <NavMenu base={base} root={root} />
            <ProjectSwitcher project={project} projects={projects} root={root} />
            <div className="flex-1" />
            <IconButton label={chatOpen ? "Masquer la discussion (Ctrl B)" : "Afficher la discussion (Ctrl B)"} onClick={() => setChatOpen((o) => !o)}><SidebarSimpleIcon className="h-[18px] w-[18px]" /></IconButton>
          </div>

          <div className="flex min-w-0 flex-1 items-center gap-2 pl-1">
            <div className="flex items-center rounded-full border border-border/80 bg-background p-0.5">
              {([["art", "Œuvre", ImageIcon], ["code", "Code", CodeIcon], ["versions", "Versions", StackIcon]] as const).map(([v, label, Icon]) => (
                <button key={v} onClick={() => setView(v)} aria-pressed={view === v}
                  className={cn("relative isolate inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-colors", view === v ? "font-medium text-background" : "text-muted-foreground hover:text-foreground")}>
                  {view === v && <Glide id="cb-view" className="rounded-full bg-foreground" />}<Icon className="h-4 w-4" />{label}
                </button>
              ))}
            </div>
            {current && (
              <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-muted-foreground">
                <span className="truncate font-medium text-foreground">{current.name}</span>
                <span className="hidden shrink-0 xl:inline">{FORMAT_LABEL[current.format]} · {sizeLabel(current)} · v{current.version}</span>
                {critique && <Score value={critique.score} />}
              </div>
            )}
            <div className="flex-1" />
            {view === "art" && flat && !ctl?.view.situation && (
              <div className="flex items-center rounded-full border border-border/80 bg-background px-0.5 py-0.5">
                <IconButton small label="Dézoomer" onClick={() => setZoom(Math.max(0.05, (zoom === "fit" ? scale : zoom) / 1.25))}><MinusIcon className="h-3.5 w-3.5" /></IconButton>
                <button onClick={() => setZoom(zoom === "fit" ? 1 : "fit")} className="w-12 text-center font-mono text-[11.5px] tabular-nums text-muted-foreground hover:text-foreground" title={zoom === "fit" ? (current?.unit === "mm" ? "Taille réelle" : "Taille réelle (1 px = 1 px)") : "Ajuster"}>{Math.round(scale * 100)} %</button>
                <IconButton small label="Zoomer" onClick={() => setZoom(Math.min(8, (zoom === "fit" ? scale : zoom) * 1.25))}><PlusIcon className="h-3.5 w-3.5" /></IconButton>
                <IconButton small label="Ajuster à l'écran" onClick={() => setZoom("fit")}><ArrowsInIcon className="h-3.5 w-3.5" /></IconButton>
              </div>
            )}
            {view === "art" && current?.format === "scene3d" && (
              <button onClick={() => scene.current?.resetView()} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-[12.5px] hover:bg-accent"><ArrowCounterClockwiseIcon className="h-4 w-4" />Vue d'origine</button>
            )}
            {current && flat && (
              <button onClick={() => { setPanelOpen(true); setTab(annotating ? "tools" : "notes"); setView("art"); setPicking(false); }} aria-pressed={annotating}
                className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors", annotating ? "border-[#6d5bd0]/50 bg-[#6d5bd0]/10 text-[#6d5bd0]" : "border-border bg-background hover:bg-accent")}>
                <MapPinIcon className="h-4 w-4" />Remarques{openComments.length ? ` ${openComments.length}` : ""}
              </button>
            )}
            {current && shown && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-[12.5px] font-medium hover:bg-accent"><DownloadSimpleIcon className="h-4 w-4" />Exporter</button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  {ctl?.draft.dirty && <DropdownMenuLabel className="text-[11.5px] font-normal text-muted-foreground">Exporte le brouillon tel qu'affiché</DropdownMenuLabel>}
                  {EXPORTS[current.format].map((e) => <DropdownMenuItem key={e.kind} onClick={() => void doExport(e.kind)}>{e.label}</DropdownMenuItem>)}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => { void navigator.clipboard.writeText(shown); toast.success("Code copié"); }}><CopyIcon className="mr-2 h-4 w-4" />Copier le code</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {current && (reviewJob || current.status === "review") && (
              <button disabled={!!busy || !!ctl?.draft.saving} onClick={() => void approve()}
                title={ctl?.draft.dirty ? "Enregistre vos retouches puis valide" : undefined} className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background disabled:opacity-40"><CheckIcon className="h-4 w-4" />Valider</button>
            )}
            {current?.status === "approved" && !reviewJob && <span className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[12.5px] text-emerald-700 dark:text-emerald-400"><CheckIcon className="h-4 w-4" />Validée</span>}
            {current && <IconButton label={panelOpen ? "Masquer les outils" : "Afficher les outils"} onClick={() => setPanelOpen((o) => !o)}><SidebarSimpleIcon className="h-[18px] w-[18px] -scale-x-100" /></IconButton>}
          </div>
        </header>

        {/* ── L'atelier ── */}
        <div className="flex min-h-0 flex-1 gap-2 pb-2 pr-2">
          {chatOpen && (
            <BuildChat project={project} team={team} jobs={jobs ?? []} missions={missions ?? []} artifacts={artifacts} assets={allAssets}
              selection={selection} onClearSelection={() => setSelection(null)} picking={picking} onPick={(on) => { setView("art"); setPicking(on); }}
              onOpen={(id) => { open(id); setView("art"); }} openId={openId} className={cn(CHAT_W, "shrink-0 pl-2")} />
          )}
          <div className={cn("relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60 bg-background", !chatOpen && "ml-2")}>
            <div className="flex min-h-0 flex-1">
              <div data-cb-scope className="relative min-w-0 flex-1 bg-[radial-gradient(hsl(var(--border))_1px,transparent_1px)] [background-size:18px_18px]">
                {!current || !ctl ? (
                  <EmptyCanvas working={working} onCreate={() => setCreating(true)} />
                ) : view === "art" ? (
                  <>
                    {ctl.view.situation && flat ? (
                      <Situation ctl={ctl} assets={allAssets} />
                    ) : (
                      <ArtifactView key={current.id} ref={scene} artifact={current} content={ctl.draft.text || content} assets={allAssets} zoom={far ? farZoom : zoom} onScale={setScale}
                        pickMode={pickMode} onPick={onPick} onEscape={() => { setPicking(false); setDraftPin(null); ctl.selectPath(null); }}
                        live selectedPath={ctl.kind === "diagram" ? null : ctl.selPath} onSelect={ctl.onFrameSelect} onMove={ctl.onMove} onKey={(k) => { ctl.onKey(k); }}
                        onDoubleClick={() => { setPanelOpen(true); setTab("tools"); ctl.focusText(); }}
                        onPointer={ctl.kind === "technical" ? ctl.setPointer : undefined} hiddenIds={ctl.hidden}
                        artOverlay={<ArtOverlays ctl={ctl} scale={far ? farZoom : scale} showIssues={panelOpen && tab === "review"} />}
                        artStyle={ctl.view.gray ? { filter: "grayscale(1)" } : undefined}
                        scenePick={current.format === "scene3d" ? { selected: ctl.scenePath, onSelect: (p) => { ctl.setScenePath(p); if (p) { setPanelOpen(true); setTab("tools"); } }, autoRotate: ctl.view.autoRotate } : undefined}
                        pins={annotating ? [...(comments ?? []), ...(draftPin ? [{ id: "draft", artifact_id: current.id, version: current.version, x: draftPin.x, y: draftPin.y, target: draftPin.target, text: "", resolved: false, created_at: "" } as Comment] : [])] : openComments}
                        activePin={activePin} onPinClick={(c) => { setPanelOpen(true); setTab("notes"); setActivePin(c.id); }} />
                    )}
                    <CanvasTools ctl={ctl} />
                    {(picking || annotating) && !ctl.draft.dirty && (
                      <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-[#6d5bd0] px-3.5 py-1.5 text-[12.5px] font-medium text-white">
                        {annotating ? "Cliquez où poser une remarque" : "Cliquez un élément · Échap pour annuler"}
                      </div>
                    )}
                    {ctl.kind === "technical" && ctl.pointer && ctl.pxPerMm && (
                      <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-border bg-background/95 px-2 py-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                        x {(ctl.pointer.x / ctl.pxPerMm).toFixed(1).replace(".", ",")} · y {(ctl.pointer.y / ctl.pxPerMm).toFixed(1).replace(".", ",")} mm
                      </div>
                    )}
                  </>
                ) : view === "code" ? (
                  <CodeView ctl={ctl} />
                ) : (
                  <VersionsView artifact={current} versions={art?.versions ?? []} assets={allAssets} currentContent={content} />
                )}
                {current && ctl && view !== "versions" && <SaveBar ctl={ctl} />}
              </div>
              {current && ctl && panelOpen && view === "art" && (
                <ToolPanel ctl={ctl} tab={tab} onTab={(t) => { setTab(t); setPicking(false); }} critique={critique} reviewJob={reviewJob}
                  comments={comments ?? []} draftPin={draftPin} onCancelPin={() => setDraftPin(null)} onPosted={() => setDraftPin(null)} activePin={activePin} onActivePin={setActivePin} />
              )}
            </div>
            <Filmstrip artifacts={artifacts} assets={assets} openId={openId} onOpen={(id) => { open(id); setView("art"); }} onCreate={() => setCreating(true)} jobs={jobs ?? []} />
          </div>
        </div>
      </div>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Nouvelle œuvre</DialogTitle></DialogHeader>
          {creating && <NewArtifact project={project} onDone={(id) => { setCreating(false); if (id) { open(id); void qc.invalidateQueries({ queryKey: ["cb", "artifacts", project.id] }); } }} />}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}

function EmptyCanvas({ working, onCreate }: { working: boolean; onCreate: () => void }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <div className="text-[15px] font-medium tracking-tight">{working ? "L'équipe est au travail" : "Rien sur la planche pour l'instant"}</div>
        <p className="mt-1 text-[12.5px] text-muted-foreground">{working ? "Les œuvres apparaissent ici dès leur première version." : "Décrivez ce qu'il faut créer à gauche, ou partez d'un format vide."}</p>
        {!working && <button onClick={onCreate} className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-4 py-2 text-[13px] font-medium hover:bg-accent"><PlusIcon className="h-4 w-4" />Nouvelle œuvre</button>}
      </div>
    </div>
  );
}

/** Les bascules d'affichage du métier, posées sur le coin du plan de travail. */
function CanvasTools({ ctl }: { ctl: StudioCtl }) {
  const { kind, view, setView } = ctl;
  const items: Array<{ key: string; label: string; shortcut?: string; icon: React.ReactNode; active: boolean; on: () => void }> = [];
  if (ctl.docKind) items.push({ key: "guides", label: "Repères", shortcut: "G", icon: <GridFourIcon className="h-4 w-4" />, active: view.guides, on: () => setView({ guides: !view.guides }) });
  if (kind === "technical") items.push({ key: "measure", label: "Mesurer", shortcut: "M", icon: <RulerIcon className="h-4 w-4" />, active: view.measure, on: () => setView({ measure: !view.measure }) });
  if (kind === "visual" || kind === "print" || kind === "marketing") {
    items.push({ key: "gray", label: "Niveaux de gris", icon: <CircleHalfIcon className="h-4 w-4" />, active: view.gray, on: () => setView({ gray: !view.gray }) });
    items.push({ key: "far", label: kind === "marketing" ? "Vue au défilement" : "Vue à distance", icon: <BinocularsIcon className="h-4 w-4" />, active: view.far, on: () => setView({ far: !view.far, situation: false }) });
  }
  if (kind === "marketing" || kind === "print") items.push({ key: "situation", label: kind === "print" ? "Au mur, à l'échelle" : "En situation", icon: <DeviceMobileIcon className="h-4 w-4" />, active: view.situation, on: () => setView({ situation: !view.situation, far: false }) });
  if (kind === "scene") {
    items.push({ key: "rotate", label: "Tourner autour", icon: <ArrowsClockwiseIcon className="h-4 w-4" />, active: view.autoRotate, on: () => setView({ autoRotate: !view.autoRotate }) });
    items.push({ key: "three", label: "Vue 3/4", icon: <CubeIcon className="h-4 w-4" />, active: false, on: () => ctl.scene.current?.setView("three") });
  }
  if (!items.length) return null;
  return (
    <div className="absolute left-3 top-3 z-20 flex flex-col gap-0.5 rounded-lg border border-border bg-background p-1">
      {items.map((i) => <ToolButton key={i.key} label={i.label} shortcut={i.shortcut} active={i.active} onClick={i.on}>{i.icon}</ToolButton>)}
    </div>
  );
}

/** Les retouches en cours : annuler, rétablir, abandonner, enregistrer en une version. */
function SaveBar({ ctl }: { ctl: StudioCtl }) {
  const d = ctl.draft;
  if (!d.dirty) return null;
  return (
    <div className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-background py-1 pl-3.5 pr-1 text-[12.5px] shadow-[0_4px_16px_-6px_rgba(0,0,0,0.25)]">
      <span className="mr-1 whitespace-nowrap text-muted-foreground" title={d.labels.join(" ; ")}>
        {d.stale ? "Une version plus récente est arrivée" : d.dirty ? `${d.count} retouche${d.count > 1 ? "s" : ""}` : "Retouches annulées"}
      </span>
      <IconButton small label="Annuler (Ctrl Z)" onClick={d.undo} disabled={!d.canUndo}><ArrowArcLeftIcon className="h-4 w-4" /></IconButton>
      <IconButton small label="Rétablir (Ctrl Maj Z)" onClick={d.redo} disabled={!d.canRedo}><ArrowArcRightIcon className="h-4 w-4" /></IconButton>
      {d.dirty && <button onClick={d.discard} className="whitespace-nowrap rounded-full px-2.5 py-1 text-muted-foreground hover:text-foreground">{d.stale ? "Reprendre la dernière version" : "Tout abandonner"}</button>}
      {d.dirty && <button onClick={() => void d.save()} disabled={d.saving} title="Ctrl S" className="whitespace-nowrap rounded-full bg-foreground px-3.5 py-1.5 font-medium text-background disabled:opacity-40">{d.saving ? "Enregistrement…" : "Enregistrer"}</button>}
    </div>
  );
}

// ── Le code ─────────────────────────────────────────────────────────────────

function CodeView({ ctl }: { ctl: StudioCtl }) {
  const artifact = ctl.artifact;
  if (artifact.format === "image") return <div className="grid h-full place-items-center text-[13px] text-muted-foreground">Une image générée n'a pas de code.</div>;
  return (
    <div className="flex h-full flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/60 px-3 text-[12.5px] text-muted-foreground">
        <span>{artifact.format === "diagram" ? "Mermaid" : artifact.format === "scene3d" ? "Scène JSON" : artifact.format.toUpperCase()} · v{artifact.version}{ctl.draft.dirty ? " · brouillon" : ""}</span>
      </div>
      <textarea value={ctl.draft.text} onChange={(e) => ctl.draft.set(e.target.value, "code modifié", "code")} spellCheck={false}
        className="min-h-0 flex-1 resize-none bg-background p-4 pb-16 font-mono text-[12px] leading-relaxed outline-none scrollbar-hide" />
    </div>
  );
}

// ── La planche ──────────────────────────────────────────────────────────────

function Filmstrip({ artifacts, assets, openId, onOpen, onCreate, jobs }: { artifacts: Artifact[]; assets: Record<string, string>; openId: string | null; onOpen: (id: string) => void; onCreate: () => void; jobs: Array<{ artifact_id: string | null; status: string }> }) {
  if (!artifacts.length) return null;
  return (
    <div className="flex h-[92px] shrink-0 items-center gap-2 overflow-x-auto border-t border-border/60 px-3 scrollbar-hide">
      {artifacts.map((a) => {
        const busy = jobs.some((j) => j.artifact_id === a.id && (j.status === "running" || j.status === "queued"));
        return (
          <button key={a.id} onClick={() => onOpen(a.id)} title={`${a.name} · ${ARTIFACT_LABEL[a.status]}`}
            className={cn("group relative h-[68px] w-[104px] shrink-0 overflow-hidden rounded-lg border bg-muted transition-colors", a.id === openId ? "border-foreground/60" : "border-border hover:border-foreground/30")}>
            <ArtifactView artifact={a} content={a.content} assets={assets} thumb className="pointer-events-none" />
            <span className={cn("absolute right-1 top-1 h-1.5 w-1.5 rounded-full", busy ? "animate-pulse bg-sky-500" : a.status === "approved" ? "bg-emerald-500" : a.status === "review" ? "bg-amber-500" : "bg-muted-foreground/40")} />
            <span className="absolute inset-x-0 bottom-0 truncate bg-background/90 px-1.5 py-0.5 text-left text-[10.5px] opacity-0 transition-opacity group-hover:opacity-100">{a.name}</span>
          </button>
        );
      })}
      <button onClick={onCreate} aria-label="Nouvelle œuvre" className="grid h-[68px] w-[68px] shrink-0 place-items-center rounded-lg border border-dashed border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground"><PlusIcon className="h-5 w-5" /></button>
    </div>
  );
}

// ── Les versions ───────────────────────────────────────────────────────────

function VersionsView({ artifact, versions, assets, currentContent }: { artifact: Artifact; versions: Array<{ version: number; note: string | null; created_at: string; agent?: { name: string } | null }>; assets: Record<string, string>; currentContent: string | null }) {
  const [picked, setPicked] = useState<number | null>(versions.find((v) => v.version !== artifact.version)?.version ?? null);
  const { data } = useVersion(artifact.id, picked);
  const { act, busy } = useCbAction();
  return (
    <div className="flex h-full">
      <div className="w-[240px] shrink-0 overflow-y-auto border-r border-border/60 bg-background py-2 scrollbar-hide">
        {versions.map((v) => (
          <button key={v.version} onClick={() => setPicked(v.version)} className={cn("flex w-full flex-col items-start px-3.5 py-2 text-left hover:bg-accent/50", picked === v.version && "bg-accent/60")}>
            <span className="text-[13px] font-medium">Version {v.version}{v.version === artifact.version ? " · actuelle" : ""}</span>
            <span className="line-clamp-2 text-[12px] text-muted-foreground">{v.note ?? ""}</span>
            <span className="text-[11.5px] text-muted-foreground">{v.agent?.name ? `${v.agent.name} · ` : ""}{ago(v.created_at)}</span>
          </button>
        ))}
      </div>
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-px bg-border">
        <div className="flex min-h-0 flex-col bg-background">
          <div className="flex h-9 shrink-0 items-center justify-between px-3 text-[12px] text-muted-foreground">
            <span>{picked ? `Version ${picked}` : "Choisissez une version"}</span>
            {picked && picked !== artifact.version && (
              <button disabled={!!busy} onClick={() => void act("restore", () => cb("POST", `/artifacts/${artifact.id}/restore`, { version: picked }), `Version ${picked} rétablie`)} className="inline-flex items-center gap-1 font-medium text-foreground hover:underline">
                <ArrowCounterClockwiseIcon className="h-3.5 w-3.5" />Revenir à celle-ci
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1">{data && <ArtifactView artifact={artifact} content={data.version.content} assets={{ ...assets, ...data.assets }} />}</div>
        </div>
        <div className="flex min-h-0 flex-col bg-background">
          <div className="flex h-9 shrink-0 items-center px-3 text-[12px] text-muted-foreground">Version {artifact.version} (actuelle)</div>
          <div className="min-h-0 flex-1"><ArtifactView artifact={artifact} content={currentContent} assets={assets} /></div>
        </div>
      </div>
    </div>
  );
}

// ── Une œuvre à la main ────────────────────────────────────────────────────

function NewArtifact({ project, onDone }: { project: Project; onDone: (id: string | null) => void }) {
  const { data: catalog } = useCatalog();
  const disc = catalog?.disciplines[project.discipline];
  const presets = catalog ? Object.entries(catalog.presets) : [];
  const [preset, setPreset] = useState<string>(disc?.presets[0] ?? "logo");
  const [name, setName] = useState("");
  const [content, setContent] = useState<string | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const { act, busy } = useCbAction();
  const file = useRef<HTMLInputElement>(null);
  const p = catalog?.presets[preset];
  const accept: Record<Format, string> = { svg: ".svg", html: ".html,.htm", diagram: ".mmd,.txt", scene3d: ".json", image: "" };
  async function create() {
    const r = await act("create", () => cb<{ artifact: Artifact }>("POST", `/projects/${project.id}/artifacts`, { name: name.trim() || p?.label || "Œuvre", preset, content: content ?? undefined }), content ? "Œuvre importée" : "Œuvre créée");
    onDone(r?.artifact.id ?? null);
  }
  return (
    <div className="space-y-4">
      <label className="block space-y-1.5"><span className="text-[12.5px] text-muted-foreground">Nom</span><input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder={p?.label ?? ""} /></label>
      <label className="block space-y-1.5">
        <span className="text-[12.5px] text-muted-foreground">Format</span>
        <select className={field} value={preset} onChange={(e) => { setPreset(e.target.value); setContent(null); setFileLabel(null); }}>
          {disc && <optgroup label={disc.label}>{disc.presets.map((k) => <option key={k} value={k}>{catalog!.presets[k]?.label} · {catalog!.presets[k]?.width}×{catalog!.presets[k]?.height} {catalog!.presets[k]?.unit}</option>)}</optgroup>}
          <optgroup label="Tous les formats">{presets.filter(([k]) => !disc?.presets.includes(k)).map(([k, v]) => <option key={k} value={k}>{v.label} · {v.width}×{v.height} {v.unit}</option>)}</optgroup>
        </select>
      </label>
      {p && p.format !== "image" && (
        <div className="flex items-center gap-2 text-[12.5px]">
          <input ref={file} type="file" hidden accept={accept[p.format]} onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setContent(await f.text()); setFileLabel(f.name); } e.target.value = ""; }} />
          <button onClick={() => file.current?.click()} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 hover:bg-accent"><UploadSimpleIcon className="h-4 w-4" />Importer un fichier {accept[p.format]}</button>
          {fileLabel && <span className="truncate text-muted-foreground">{fileLabel}</span>}
        </div>
      )}
      <p className="text-[12px] text-muted-foreground">{content ? "Le fichier devient la version 1 : demandez ensuite des retouches à l'équipe." : "Une œuvre vide, à faire remplir par un agent depuis la discussion."}</p>
      <div className="flex justify-end gap-2">
        <button onClick={() => onDone(null)} className="rounded-full px-4 py-2 text-[13px] text-muted-foreground hover:text-foreground">Annuler</button>
        <button onClick={() => void create()} disabled={!!busy} className="rounded-full bg-foreground px-4 py-2 text-[13px] font-medium text-background disabled:opacity-40">Créer</button>
      </div>
    </div>
  );
}

// ── Les commandes de la barre ───────────────────────────────────────────────

function IconButton({ label, onClick, children, disabled, small }: { label: string; onClick?: () => void; children: React.ReactNode; disabled?: boolean; small?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button onClick={onClick} disabled={disabled} aria-label={label}
          className={cn("grid shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35", small ? "h-7 w-7" : "h-8 w-8")}>{children}</button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function NavMenu({ base, root }: { base: string; root: string }) {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button aria-label="Menu" className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"><ListIcon className="h-[18px] w-[18px]" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[80vh] w-64 overflow-y-auto scrollbar-hide">
        <DropdownMenuItem onClick={() => navigate(root)}><ArrowLeftIcon className="mr-2 h-4 w-4" />Tous les projets</DropdownMenuItem>
        {ALL_SECTIONS.map((s) => (
          <div key={s.key}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="font-mono text-[10.5px] font-normal uppercase tracking-wider text-muted-foreground">{s.label}</DropdownMenuLabel>
            {s.items.filter((i) => i.tab !== "studio").map((i) => (
              <DropdownMenuItem key={i.tab} onClick={() => navigate(`${base}/${i.tab}`)}><i.icon className="mr-2 h-4 w-4 text-muted-foreground" />{i.label}</DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProjectSwitcher({ project, projects, root }: { project: Project; projects: Project[]; root: string }) {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-[14px] font-medium hover:bg-accent">
          <span className="truncate">{project.name}</span><CaretDownIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {projects.map((p) => (
          <DropdownMenuItem key={p.id} onClick={() => navigate(`${root}/${p.id}/studio`)}>
            <CheckIcon className={cn("mr-2 h-3.5 w-3.5", p.id === project.id ? "opacity-100" : "opacity-0")} /><span className="truncate">{p.name}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate(`${root}?focus=1`)}><PlusIcon className="mr-2 h-3.5 w-3.5" />Nouveau projet</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
