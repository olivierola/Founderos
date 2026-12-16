import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowClockwiseIcon, ArrowLeftIcon, ArrowSquareOutIcon, CaretDownIcon, CheckIcon, CircleNotchIcon, ClockCounterClockwiseIcon, CodeIcon,
  DeviceMobileIcon, DeviceTabletIcon, GlobeIcon, ListIcon, MonitorIcon, PlusIcon, RocketLaunchIcon, ShareNetworkIcon, SidebarSimpleIcon,
  TerminalWindowIcon,
} from "@phosphor-icons/react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ago, cl, fixTask, shortSha, useApp, useEnvs, useTasks, type ClApp, type ClEnv, type ClTask } from "../api";
import { ALL_SECTIONS } from "../nav";
import { CodeBrowser } from "../tabs/Code";
import { LogBox, useAction, useConfirm } from "../ui";
import { Enter, Glide } from "../motion";
import { StudioChat, type Selection } from "./StudioChat";

// Le Studio : l'atelier d'une application, plein écran. À gauche la
// discussion avec l'équipe d'agents, à droite l'application qui se construit
// (aperçu sur main, ou sur la branche d'une tâche), son code et son journal.

type View = "preview" | "code" | "logs";
type Device = "desktop" | "tablet" | "mobile";
const WIDTH: Record<Device, string> = { desktop: "100%", tablet: "820px", mobile: "390px" };
const CHAT_W = "w-[440px] 2xl:w-[480px]";

interface TreeEntry { path: string; type: "blob" | "tree" }

/** Les pages de l'application, lues dans src/app (routeur de Next). */
function routesOf(entries: TreeEntry[]): Array<{ path: string; label: string; dynamic: boolean }> {
  const out = entries
    .filter((e) => e.type === "blob" && /^src\/app\/(.+\/)?page\.(tsx|ts|jsx|js|mdx)$/.test(e.path))
    .map((e) => {
      const segs = e.path.replace(/^src\/app\/?/, "").split("/").slice(0, -1).filter((s) => !/^\(.+\)$/.test(s) && !s.startsWith("@"));
      const path = `/${segs.join("/")}`;
      return { path, label: path === "/" ? "Page d'accueil" : path, dynamic: segs.some((s) => s.startsWith("[")) };
    });
  return [...new Map(out.map((r) => [r.path, r])).values()].sort((a, b) => (a.path === "/" ? -1 : b.path === "/" ? 1 : a.path.localeCompare(b.path)));
}

export function Studio({ app, base, root, apps }: { app: ClApp; base: string; root: string; workspaceId: string; apps: ClApp[] }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: appData } = useApp(app.id);
  const team = appData?.team ?? [];
  const { data: tasks } = useTasks(app.id);
  const { data: envs } = useEnvs(app.id);
  const preview = envs?.find((e) => e.kind === "preview");
  const ready = app.status === "ready";

  const [view, setView] = useState<View>("preview");
  const [chatOpen, setChatOpen] = useState(true);
  const [device, setDevice] = useState<Device>("desktop");
  const [path, setPath] = useState("/");
  const [livePath, setLivePath] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [codeRef, setCodeRef] = useState<string | undefined>(undefined);
  const [taskPreview, setTaskPreview] = useState<{ id: string; title: string; url: string } | null>(null);
  const [inspectorVersion, setInspectorVersion] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [loading, setLoading] = useState(false);
  const [updated, setUpdated] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  const url = taskPreview?.url ?? (preview?.status === "running" ? preview.url : null);

  // L'aperçu démarre de lui-même : l'atelier montre toujours l'application.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!ready || !preview || preview.status !== "stopped" || autoStarted.current) return;
    autoStarted.current = true;
    void cl("POST", `/environments/${preview.id}/start`, {}).then(() => qc.invalidateQueries({ queryKey: ["cl", "envs", app.id] })).catch(() => {});
  }, [ready, preview, app.id, qc]);

  // Une fusion dans main : l'aperçu se recharge et le dit.
  const merged = (tasks ?? []).filter((t) => t.status === "merged");
  const mergedCount = useRef<number | null>(null);
  useEffect(() => {
    if (mergedCount.current !== null && merged.length > mergedCount.current && !taskPreview) {
      setFrameKey((k) => k + 1);
      const last = [...merged].sort((a, b) => String(b.finished_at).localeCompare(String(a.finished_at)))[0];
      if (last) { toast.success(`Dans l'aperçu : ${last.title}`); setUpdated(last.title); }
    }
    mergedCount.current = merged.length;
  }, [merged.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Le lien avec l'aperçu (src/core/inspector.tsx du template).
  const post = useCallback((data: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ source: "cyberlogie", ...data }, "*"), []);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { source?: string; type?: string; version?: string; path?: string; tag?: string; text?: string; selector?: string };
      if (d?.source !== "cyber-app") return;
      if (d.type === "pong") setInspectorVersion(d.version ?? "1");
      if (d.type === "route" && d.path) setLivePath(d.path);
      if (d.type === "inspect-off") setInspecting(false);
      if (d.type === "selected") {
        setSelection({ path: d.path ?? "/", tag: d.tag ?? "div", text: d.text ?? "", selector: d.selector ?? "" });
        setInspecting(false);
        setChatOpen(true);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  useEffect(() => { post({ type: "inspect", on: inspecting }); }, [inspecting, post]);
  useEffect(() => { setInspectorVersion(null); setLivePath(null); if (url) setLoading(true); }, [url, frameKey]);
  useEffect(() => { if (!updated) return; const t = setTimeout(() => setUpdated(null), 4000); return () => clearTimeout(t); }, [updated]);

  // Ctrl B : masquer ou montrer la discussion ; Ctrl Maj R : recharger l'aperçu.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === "b") { e.preventDefault(); setChatOpen((o) => !o); }
      if (k === "r" && e.shiftKey) { e.preventDefault(); setFrameKey((n) => n + 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const inspect = (on: boolean) => { setView("preview"); setInspecting(on); };

  const tree = useQuery({
    queryKey: ["cl", "tree", app.id, app.default_branch],
    enabled: ready,
    queryFn: () => cl<{ entries: TreeEntry[] }>("GET", `/apps/${app.id}/tree?ref=${encodeURIComponent(app.default_branch)}`).then((r) => r.entries),
  });
  const routes = useMemo(() => routesOf(tree.data ?? []), [tree.data]);

  const working = (tasks ?? []).filter((t) => t.status === "running" || t.status === "checking").length;
  const toReview = (tasks ?? []).filter((t) => t.status === "review").length;

  return (
    <TooltipProvider delayDuration={300}>
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[hsl(var(--sd-ground))] text-foreground">
      {/* ── La barre du haut ── */}
      <header className="flex h-[52px] shrink-0 items-center gap-2 pl-2 pr-3">
        <div className={cn("flex shrink-0 items-center gap-1", chatOpen ? CHAT_W : "")}>
          <NavMenu base={base} root={root} />
          <AppSwitcher app={app} apps={apps} root={root} />
          <div className="flex-1" />
          <HistoryButton app={app} onPick={(sha) => { setCodeRef(sha); setView("code"); }} />
          <IconButton label={chatOpen ? "Masquer la discussion (Ctrl B)" : "Afficher la discussion (Ctrl B)"} onClick={() => setChatOpen((o) => !o)}>
            <SidebarSimpleIcon className="h-[18px] w-[18px]" />
          </IconButton>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-2 pl-1">
          <div className="flex items-center rounded-full border border-border/80 bg-background p-0.5">
            {([["preview", "Aperçu", GlobeIcon], ["code", "Code", CodeIcon], ["logs", "Journal", TerminalWindowIcon]] as const).map(([v, label, Icon]) => (
              <Tooltip key={v}>
                <TooltipTrigger asChild>
                  <motion.button layout onClick={() => setView(v)} aria-pressed={view === v} transition={{ type: "spring", stiffness: 520, damping: 40 }}
                    className={cn("relative isolate inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-colors", view === v ? "font-medium text-background" : "text-muted-foreground hover:text-foreground")}>
                    {view === v && <Glide id="studio-view" className="rounded-full bg-foreground" />}
                    <Icon className="h-4 w-4" />{view === v && label}
                  </motion.button>
                </TooltipTrigger>
                {view !== v && <TooltipContent>{label}</TooltipContent>}
              </Tooltip>
            ))}
          </div>

          {view === "preview" && (
            <div className="mx-auto flex min-w-0 max-w-[560px] flex-1 items-center gap-1 rounded-full border border-border/80 bg-background px-1 py-0.5">
              <DeviceMenu device={device} onChange={setDevice} />
              <IconButton label="Recharger (Ctrl Maj R)" small onClick={() => setFrameKey((k) => k + 1)} disabled={!url}><ArrowClockwiseIcon className={cn("h-4 w-4", loading && "animate-spin [animation-duration:900ms]")} /></IconButton>
              <RoutePicker routes={routes} current={livePath ?? path} onGo={(p) => { setPath(p); setLivePath(null); setFrameKey((k) => k + 1); }} />
              <IconButton label="Ouvrir dans un onglet" small disabled={!url} onClick={() => url && window.open(`${url}${livePath ?? path}`, "_blank", "noopener")}><ArrowSquareOutIcon className="h-4 w-4" /></IconButton>
            </div>
          )}
          {view !== "preview" && <div className="flex-1" />}

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {(working > 0 || toReview > 0) && (
              <Link to={`${base}/tasks`} className="hidden items-center gap-2 rounded-full px-2 text-[12.5px] text-muted-foreground hover:text-foreground lg:inline-flex">
                {working > 0 && <><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />{working} au travail</>}
                {toReview > 0 && <span className="text-amber-700 dark:text-amber-400">{toReview} à valider</span>}
              </Link>
            )}
            <ShareButton envs={envs} />
            <PublishButton app={app} envs={envs} base={base} />
          </div>
        </div>
      </header>

      {/* ── L'atelier ── */}
      <div className="flex min-h-0 flex-1 gap-2 pb-2 pr-2">
        {chatOpen && (
          <StudioChat
            app={app} base={base} team={team} tasks={tasks ?? []}
            selection={selection} onClearSelection={() => setSelection(null)}
            inspecting={inspecting} onInspect={inspect} inspectorReady={!!inspectorVersion && view === "preview"}
            previewTaskId={taskPreview?.id ?? null}
            onPreviewTask={(t: ClTask, u: string) => { setTaskPreview({ id: t.id, title: t.title, url: u }); setView("preview"); setPath("/"); setFrameKey((k) => k + 1); }}
            className={cn(CHAT_W, "shrink-0 pl-2")}
          />
        )}
        <div className={cn("relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/60 bg-background", !chatOpen && "ml-2")}>
          {taskPreview && view === "preview" && (
            <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/60 bg-[#257de0]/[0.06] px-3 text-[12.5px]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#257de0]" />
              <span className="min-w-0 flex-1 truncate">Branche de la tâche « {taskPreview.title} »</span>
              <button className="inline-flex items-center gap-1 font-medium hover:underline" onClick={() => { setTaskPreview(null); setFrameKey((k) => k + 1); }}>
                <ArrowLeftIcon className="h-3.5 w-3.5" />Revenir à main
              </button>
            </div>
          )}
          {view === "preview" && loading && url && <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[2px] overflow-hidden"><div className="cl-progress" /></div>}
          <AnimatePresence>
            {updated && view === "preview" && (
              <motion.div key={updated} className="pointer-events-none absolute right-3 top-3 z-20 flex max-w-[320px] items-center gap-2 rounded-full border border-border/70 bg-background/95 px-3 py-1.5 text-[12.5px] shadow-sm"
                initial={{ opacity: 0, y: -8, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
                <CheckIcon weight="bold" className="h-3.5 w-3.5 shrink-0 text-emerald-600" /><span className="truncate">Mis à jour : {updated}</span>
              </motion.div>
            )}
          </AnimatePresence>
          {view === "preview" && (
            <PreviewPane
              app={app} env={preview} url={url} path={path} frameKey={frameKey} device={device} frame={frame} inspecting={inspecting}
              onLoad={() => { setLoading(false); post({ type: "ping" }); }}
            />
          )}
          {view === "code" && (
            <Enter id="code" className="flex min-h-0 flex-1 flex-col">
              {codeRef && (
                <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border/60 px-3 text-[12.5px]">
                  <span>Révision <span className="font-mono">{shortSha(codeRef)}</span></span>
                  <button className="ml-auto font-medium hover:underline" onClick={() => setCodeRef(undefined)}>Revenir à {app.default_branch}</button>
                </div>
              )}
              {ready ? <CodeBrowser app={app} gitRef={codeRef} className="min-h-0 flex-1 rounded-none border-0" /> : <Centered>Le dépôt se prépare.</Centered>}
            </Enter>
          )}
          {view === "logs" && <Enter id="logs" className="flex min-h-0 flex-1 flex-col"><LogsPane env={preview} /></Enter>}
        </div>
      </div>
    </div>
    </TooltipProvider>
  );
}

// ── L'aperçu ────────────────────────────────────────────────────────────────

const CREATE_STEPS = ["Copie du template", "Dépôt Gitea", "Installation des dépendances", "Prêt"];

function PreviewPane({ app, env, url, path, frameKey, device, frame, inspecting, onLoad }: {
  app: ClApp; env: ClEnv | undefined; url: string | null; path: string; frameKey: number; device: Device;
  frame: React.RefObject<HTMLIFrameElement | null>; inspecting: boolean; onLoad: () => void;
}) {
  const { act, busy } = useAction();
  const logs = useQuery({
    queryKey: ["cl", "logs", env?.id],
    enabled: !!env && (env.status === "starting" || env.status === "failed"),
    queryFn: () => cl<{ logs: string[] }>("GET", `/environments/${env!.id}/logs?tail=${env!.status === "failed" ? 40 : 8}`).then((r) => r.logs),
    refetchInterval: (q) => (env?.status === "starting" ? 1500 : false),
  });

  if (app.status === "creating") {
    const at = Math.max(0, CREATE_STEPS.findIndex((s) => (app.status_detail ?? "").startsWith(s)));
    return (
      <Centered>
        <div className="w-[300px]">
          <div className="text-[15px] font-medium tracking-tight">L'atelier se prépare</div>
          <p className="mt-1 text-[12.5px] text-muted-foreground">Le template {app.template} devient votre application.</p>
          <ol className="mt-5 space-y-2.5">
            {CREATE_STEPS.filter((s) => s !== "Dépôt Gitea" || app.git_provider === "gitea").map((s) => {
              const i = CREATE_STEPS.indexOf(s);
              return (
                <li key={s} className={cn("flex items-center gap-2.5 text-[13px] transition-colors duration-500", i > at && "text-muted-foreground/60", i === at && "cl-shimmer")}>
                  {i < at ? <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 500, damping: 22 }}><CheckIcon weight="bold" className="h-4 w-4 text-emerald-600" /></motion.span> : i === at ? <CircleNotchIcon className="h-4 w-4 animate-spin" /> : <span className="mx-[5px] h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />}
                  {s}
                </li>
              );
            })}
          </ol>
        </div>
      </Centered>
    );
  }
  if (app.status === "error") return <Centered><div className="max-w-md text-center text-[13px] text-red-700 dark:text-red-400">{app.status_detail ?? "La création a échoué."}</div></Centered>;
  if (!env) return <Centered><CircleNotchIcon className="h-5 w-5 animate-spin text-muted-foreground" /></Centered>;

  if (!url) {
    const starting = env.status === "starting";
    const failed = env.status === "failed";
    const reason = env.settings?.last_error;
    return (
      <Centered>
        <div className={cn("text-center", failed ? "w-[min(560px,100%)]" : "w-[360px]")}>
          {starting ? <CircleNotchIcon className="mx-auto h-6 w-6 animate-spin text-muted-foreground" /> : <MonitorIcon className="mx-auto h-7 w-7 text-muted-foreground" />}
          <div className="mt-3 text-[15px] font-medium tracking-tight">{starting ? "L'aperçu démarre" : failed ? "L'aperçu n'a pas pu démarrer" : "L'aperçu est arrêté"}</div>
          <p className="mt-1 text-[12.5px] text-muted-foreground">{starting ? "Installation, migrations, première compilation." : failed ? "Voici ce que le serveur de dev a dit. Relancez, ou confiez la correction à un agent." : "Le serveur de dev tourne sur main : chaque fusion s'y voit aussitôt."}</p>
          {failed && (reason || (logs.data ?? []).length > 0) && (
            <pre className="mt-4 max-h-[220px] overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted/50 p-3 text-left font-mono text-[11px] leading-relaxed text-muted-foreground scrollbar-hide">
              {reason ?? (logs.data ?? []).slice(-14).join("\n")}
            </pre>
          )}
          {starting && (logs.data ?? []).length > 0 && (
            <pre className="mt-4 max-h-[132px] overflow-hidden whitespace-pre-wrap break-all rounded-lg bg-muted/50 p-2.5 text-left font-mono text-[11px] leading-relaxed text-muted-foreground">{(logs.data ?? []).slice(-6).join("\n")}</pre>
          )}
          {!starting && (
            <div className="mt-5 flex items-center justify-center gap-2">
              <button disabled={busy === "start"} onClick={() => act("start", () => cl("POST", `/environments/${env.id}/start`, {}))}
                className="rounded-full bg-foreground px-4 py-2 text-[13px] font-medium text-background disabled:opacity-50">
                {busy === "start" ? "Démarrage…" : failed ? "Relancer l'aperçu" : "Démarrer l'aperçu"}
              </button>
              {failed && app.status === "ready" && (
                <button disabled={busy === "fix"}
                  onClick={() => act("fix", () => fixTask(app.id, "Réparer le démarrage de l'aperçu", `Le serveur de dev (npm run dev) de l'application ne démarre pas ou ne répond pas sur /api/health. Trouve la cause dans le code, corrige-la et vérifie que l'application démarre.\n\nCe que le serveur a dit :\n${reason ?? (logs.data ?? []).slice(-30).join("\n")}`), "Tâche de réparation confiée à l'équipe")}
                  className="rounded-full border border-border px-4 py-2 text-[13px] font-medium hover:bg-accent disabled:opacity-50">
                  {busy === "fix" ? "Envoi…" : "Corriger avec un agent"}
                </button>
              )}
            </div>
          )}
        </div>
      </Centered>
    );
  }

  return (
    <div className={cn("relative flex min-h-0 flex-1 justify-center overflow-auto", device !== "desktop" && "bg-[radial-gradient(hsl(var(--border))_1px,transparent_1px)] [background-size:16px_16px] py-6")}>
      <div className={cn("h-full shrink-0 overflow-hidden bg-white transition-[width] duration-300", device !== "desktop" && "rounded-[22px] border border-border shadow-sm", inspecting && "ring-2 ring-[#6d5bd0]/60")} style={{ width: WIDTH[device], maxWidth: "100%" }}>
        <iframe ref={frame} key={`${url}-${frameKey}`} src={`${url}${path}`} title="Aperçu" onLoad={onLoad} className="h-full w-full border-0 bg-white" />
      </div>
      {inspecting && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-[#6d5bd0] px-3.5 py-1.5 text-[12.5px] font-medium text-white">
          Cliquez un élément · Échap pour annuler
        </div>
      )}
    </div>
  );
}

function LogsPane({ env }: { env: ClEnv | undefined }) {
  const logs = useQuery({
    queryKey: ["cl", "logs", env?.id, "studio"],
    enabled: !!env && env.status !== "stopped",
    queryFn: () => cl<{ logs: string[] }>("GET", `/environments/${env!.id}/logs?tail=400`).then((r) => r.logs),
    refetchInterval: 2500,
  });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollTo({ top: ref.current.scrollHeight }); }, [logs.data?.length]);
  if (!env || env.status === "stopped") return <Centered>L'aperçu est arrêté : rien à lire.</Centered>;
  return (
    <div ref={ref} className="min-h-0 flex-1 overflow-auto bg-zinc-950 scrollbar-hide">
      <LogBox text={(logs.data ?? []).join("\n")} className="max-h-none rounded-none" />
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-[13px] text-muted-foreground">{children}</div>;
}

// ── Les commandes de la barre ───────────────────────────────────────────────

function IconButton({ label, onClick, children, disabled, small }: { label: string; onClick?: () => void; children: React.ReactNode; disabled?: boolean; small?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button onClick={onClick} disabled={disabled} aria-label={label}
          className={cn("grid shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35", small ? "h-7 w-7" : "h-8 w-8")}>
          {children}
        </button>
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
        <DropdownMenuItem onClick={() => navigate(root)}><ArrowLeftIcon className="mr-2 h-4 w-4" />Toutes les applications</DropdownMenuItem>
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

function AppSwitcher({ app, apps, root }: { app: ClApp; apps: ClApp[]; root: string }) {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-[14px] font-medium hover:bg-accent">
          <span className="truncate">{app.name}</span><CaretDownIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {apps.map((a) => (
          <DropdownMenuItem key={a.id} onClick={() => navigate(`${root}/${a.id}/studio`)}>
            <CheckIcon className={cn("mr-2 h-3.5 w-3.5", a.id === app.id ? "opacity-100" : "opacity-0")} /><span className="truncate">{a.name}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate(root)}><PlusIcon className="mr-2 h-3.5 w-3.5" />Nouvelle application</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HistoryButton({ app, onPick }: { app: ClApp; onPick: (sha: string) => void }) {
  const [open, setOpen] = useState(false);
  const commits = useQuery({
    queryKey: ["cl", "commits", app.id, app.default_branch],
    enabled: open && app.status === "ready",
    queryFn: () => cl<{ commits: Array<{ sha: string; author: string; date: string; subject: string }> }>("GET", `/apps/${app.id}/commits?ref=${encodeURIComponent(app.default_branch)}`).then((r) => r.commits),
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button aria-label="Historique" className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"><ClockCounterClockwiseIcon className="h-[18px] w-[18px]" /></button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] p-0">
        <div className="border-b border-border/60 px-4 py-2.5 text-[13px] font-medium">Historique de {app.default_branch}</div>
        <div className="max-h-[420px] overflow-y-auto py-1 scrollbar-hide">
          {(commits.data ?? []).map((c) => (
            <button key={c.sha} onClick={() => { onPick(c.sha); setOpen(false); }} className="flex w-full items-start gap-3 px-4 py-2 text-left hover:bg-accent/50">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px]">{c.subject}</span>
                <span className="block text-[11.5px] text-muted-foreground">{c.author} · {ago(c.date)} · <span className="font-mono">{shortSha(c.sha)}</span></span>
              </span>
            </button>
          ))}
          {commits.isLoading && <div className="px-4 py-3 text-[12.5px] text-muted-foreground">Chargement…</div>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function DeviceMenu({ device, onChange }: { device: Device; onChange: (d: Device) => void }) {
  const Icon = device === "mobile" ? DeviceMobileIcon : device === "tablet" ? DeviceTabletIcon : MonitorIcon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button aria-label="Taille d'écran" className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"><Icon className="h-4 w-4" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {([["desktop", "Ordinateur", MonitorIcon], ["tablet", "Tablette", DeviceTabletIcon], ["mobile", "Mobile", DeviceMobileIcon]] as const).map(([d, label, I]) => (
          <DropdownMenuItem key={d} onClick={() => onChange(d)}><I className="mr-2 h-4 w-4" />{label}{d === device && <CheckIcon className="ml-auto h-3.5 w-3.5" />}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RoutePicker({ routes, current, onGo }: { routes: Array<{ path: string; label: string; dynamic: boolean }>; current: string; onGo: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const label = routes.find((r) => r.path === current)?.label ?? current;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setTyped(current); }}>
      <PopoverTrigger asChild>
        <button className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1 text-[13px] hover:bg-accent">
          <span className="truncate">{label}</span><CaretDownIcon className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" className="w-[340px] p-0">
        <form onSubmit={(e) => { e.preventDefault(); const p = typed.trim(); if (p) { onGo(p.startsWith("/") ? p : `/${p}`); setOpen(false); } }} className="border-b border-border/60 p-2">
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus placeholder="/chemin" className="h-8 w-full rounded-lg bg-muted/50 px-2.5 font-mono text-[12.5px] outline-none" />
        </form>
        <div className="max-h-[320px] overflow-y-auto py-1 scrollbar-hide">
          {routes.map((r) => (
            <button key={r.path} disabled={r.dynamic} onClick={() => { onGo(r.path); setOpen(false); }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-accent/50 disabled:opacity-45">
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              {r.path !== "/" && r.label !== r.path ? <span className="font-mono text-[11.5px] text-muted-foreground">{r.path}</span> : null}
              {r.path === current && <CheckIcon className="h-3.5 w-3.5 shrink-0" />}
            </button>
          ))}
          {!routes.length && <div className="px-3 py-2 text-[12.5px] text-muted-foreground">Aucune page lue pour l'instant.</div>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ShareButton({ envs }: { envs: ClEnv[] | undefined }) {
  const live = (envs ?? []).filter((e) => e.status === "running" && e.url);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-[13px] font-medium hover:bg-accent"><ShareNetworkIcon className="h-4 w-4" />Partager</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">Copier le lien d'un environnement</DropdownMenuLabel>
        {live.map((e) => (
          <DropdownMenuItem key={e.id} onClick={() => { void navigator.clipboard.writeText(e.url!); toast.success(`Lien ${e.name} copié`); }}>
            <span className="w-20 shrink-0 capitalize">{e.name}</span><span className="truncate font-mono text-[11.5px] text-muted-foreground">{e.url}</span>
          </DropdownMenuItem>
        ))}
        {!live.length && <div className="px-2 py-1.5 text-[12.5px] text-muted-foreground">Aucun environnement en ligne.</div>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PublishButton({ app, envs, base }: { app: ClApp; envs: ClEnv[] | undefined; base: string }) {
  const { act, busy } = useAction();
  const [dialog, ask] = useConfirm();
  const navigate = useNavigate();
  const targets = (envs ?? []).filter((e) => e.kind !== "preview");
  async function publish(env: ClEnv) {
    if (env.kind === "production" && !(await ask({
      title: "Publier main en production ?",
      body: env.requires_approval ? "Le déploiement attendra votre validation dans Environnements, après le build et les migrations prévues." : "Le build, les migrations puis la bascule se font aussitôt.",
      confirm: "Publier",
    }))) return;
    const r = await act(`pub-${env.id}`, () => cl<{ deployment: { status: string } }>("POST", `/environments/${env.id}/deploy`, {}));
    if (r) toast.success(r.deployment.status === "awaiting_approval" ? "En attente de votre validation" : `Publication en ${env.name} lancée`, { action: { label: "Suivre", onClick: () => navigate(`${base}/deploy`) } });
  }
  return (
    <>
      {dialog}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button disabled={app.status !== "ready" || !!busy} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background disabled:opacity-40">
            {busy ? <CircleNotchIcon className="h-4 w-4 animate-spin" /> : <RocketLaunchIcon className="h-4 w-4" />}Publier
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {targets.map((e) => {
            const dep = e.deployments.find((d) => d.id === e.current_deployment_id);
            return (
              <DropdownMenuItem key={e.id} onClick={() => void publish(e)} className="items-start gap-2 py-2">
                <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", e.status === "running" ? "bg-emerald-500" : "bg-muted-foreground/40")} />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium">Publier en {e.name}</div>
                  <div className="truncate text-[12px] text-muted-foreground">{dep?.sha ? `En ligne : ${shortSha(dep.sha)}, ${ago(dep.finished_at ?? dep.created_at)}` : "Jamais publié"}{e.requires_approval ? " · validation requise" : ""}</div>
                </div>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate(`${base}/releases`)}>Créer une release</DropdownMenuItem>
          <DropdownMenuItem onClick={() => navigate(`${base}/delivery`)}>Voir la livraison</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
