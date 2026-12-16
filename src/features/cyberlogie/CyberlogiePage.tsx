import { useEffect, useState, type ComponentType } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AppWindowIcon, ArrowRightIcon, CaretDownIcon, CaretRightIcon, ChatsCircleIcon, CheckIcon, MagnifyingGlassIcon, NotePencilIcon, PlusIcon, RobotIcon, SidebarSimpleIcon,
  RocketLaunchIcon, SquaresFourIcon, StackIcon, TrayIcon, type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Logo } from "@/components/Logo";
import { Loader2 } from "lucide-react";
import { useCurrentContext } from "@/hooks/useCurrentContext";
import { useLockDocumentScroll } from "@/hooks/useLockDocumentScroll";
import { SidebarProfileFooter } from "@/features/service-dashboards/SidebarProfileFooter";
import { cn } from "@/lib/utils";
import { useApp, useApps, useEnvs, useInbox, useStatus, useTasks, type ClApp } from "./api";
import { SUITE } from "./ProductSwitcher";
import { Status } from "./ui";
import { AppsHome } from "./AppsHome";
import { ALL_SECTIONS, resolveTab, sectionOfTab, type NavItem } from "./nav";
import { LiveTicker } from "./live";
import { Enter, Glide, useFlash } from "./motion";
import { Studio } from "./studio/Studio";
import { Overview } from "./tabs/Overview";
import { SpecTab } from "./tabs/Spec";
import { TasksTab } from "./tabs/Tasks";
import { CodeTab } from "./tabs/Code";
import { PipelinesTab } from "./tabs/Pipelines";
import { DeployTab } from "./tabs/Deploy";
import { DomainsTab } from "./tabs/Domains";
import { DatabaseTab } from "./tabs/Database";
import { SecretsTab } from "./tabs/Secrets";
import { TeamTab } from "./tabs/Team";
import { SettingsTab } from "./tabs/Settings";
import { TargetsTab } from "./tabs/Targets";
import { SecurityTab } from "./tabs/Security";
import { WatchTab } from "./tabs/Watch";
import { ReleasesTab } from "./tabs/Releases";
import { DeliveryTab } from "./tabs/Delivery";
import { ObservabilityTab } from "./tabs/Observability";
import { LogsTab } from "./tabs/Logs";
import { RevenueTab } from "./tabs/Revenue";
import { CustomersTab } from "./tabs/Customers";
import { AutopilotTab } from "./tabs/Autopilot";

/**
 * Cyberlogie, le deuxième outil de la suite Cyber : construire des logiciels
 * (SaaS) avec les agents de Cyberpo, toujours à partir d'un template.
 *
 * L'accueil est une invite (« que voulez-vous construire ? ») ; une application
 * s'ouvre sur son Studio, plein écran : la discussion avec l'équipe d'agents à
 * gauche, l'aperçu vivant à droite. Les autres pages gardent le gabarit de
 * Cyberpo : un RAIL de sections, un PANNEAU, le contenu.
 */

export interface TabProps { app: ClApp; base: string; sub?: string; workspaceId: string }

const VIEWS: Record<string, ComponentType<TabProps>> = {
  overview: Overview, spec: SpecTab, tasks: TasksTab, code: CodeTab,
  delivery: DeliveryTab, ci: PipelinesTab, deploy: DeployTab, releases: ReleasesTab, domains: DomainsTab,
  observe: ObservabilityTab, logs: LogsTab,
  security: SecurityTab, watch: WatchTab,
  database: DatabaseTab, secrets: SecretsTab,
  revenue: RevenueTab, customers: CustomersTab,
  team: TeamTab, autopilot: AutopilotTab,
  settings: SettingsTab, targets: TargetsTab,
};

export function CyberlogiePage() {
  useLockDocumentScroll();
  const { workspaceSlug, projectSlug, appId, tab: rawTab = "studio", sub } = useParams();
  const tab = resolveTab(rawTab);
  const { workspaceId, workspace } = useCurrentContext();
  const navigate = useNavigate();
  const root = `/app/${workspaceSlug}/${projectSlug}/logie`;
  const base = appId ? `${root}/${appId}` : root;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { data: inbox } = useInbox(workspaceId);
  const inboxCount = inbox ? inbox.tasks.length + inbox.deployments.length + inbox.specs.length : 0;
  const { data: apps } = useApps(workspaceId);
  const { data: appData, isError } = useApp(appId);
  const app = appData?.app;
  const section = appId ? sectionOfTab(tab) : null;
  const item = section?.items.find((i) => i.tab === tab) ?? section?.items[0];
  const View = item ? VIEWS[item.tab] : undefined;
  const { data: tasks } = useTasks(appId);
  const { data: envs } = useEnvs(appId);
  const { data: status } = useStatus();
  const toReview = (tasks ?? []).filter((t) => t.status === "review").length;
  const working = (tasks ?? []).filter((t) => t.status === "running" || t.status === "checking").length;
  const queued = (tasks ?? []).filter((t) => t.status === "queued").length;
  const toApprove = (envs ?? []).reduce((n, e) => n + e.deployments.filter((d) => d.status === "awaiting_approval").length, 0);
  const badges: Record<string, number> = { tasks: toReview, deploy: toApprove };
  const live: Record<string, boolean> = {
    tasks: working > 0,
    deploy: (envs ?? []).some((e) => ["starting", "deploying"].includes(e.status) || e.deployments.some((d) => ["queued", "building", "migrating", "starting"].includes(d.status))),
  };

  // Ctrl B : masquer ou montrer la barre latérale.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") { e.preventDefault(); setSidebarOpen((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Le Studio occupe tout l'écran (comme un atelier) : sa propre barre, son menu.
  if (appId && item?.tab === "studio" && !isError) {
    if (app && workspaceId) return <Studio app={app} base={base} root={root} workspaceId={workspaceId} apps={apps ?? []} />;
    return <div className="flex h-screen w-full items-center justify-center bg-[hsl(var(--sd-ground))]"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <TooltipProvider delayDuration={500}>
    <div className="flex h-screen w-full overflow-hidden bg-[hsl(var(--sd-ground))] text-foreground">
      {/* ── La barre latérale, une seule (comme Lovable) ── */}
      <aside className={cn("h-full shrink-0 overflow-hidden transition-[width] duration-300", sidebarOpen ? "w-[272px]" : "w-0")}>
        <Sidebar
          workspaceName={workspace?.name ?? ""} workspaceSlug={workspaceSlug} projectSlug={projectSlug} root={root} base={base}
          apps={apps ?? []} app={appId ? app : undefined} tab={tab} badges={badges} live={live} inbox={inboxCount}
          agents={status?.agents} harness={status ? status.harness : true} onCollapse={() => setSidebarOpen(false)}
        />
      </aside>

      {/* ── Le contenu, posé sur le sol ── */}
      <div className={cn("flex min-w-0 flex-1 flex-col py-2 pr-2", !sidebarOpen && "pl-2")}>
        <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/60 bg-background">
          {appId && app && (
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/50 px-3">
              {!sidebarOpen && <ShowSidebar onClick={() => setSidebarOpen(true)} />}
              <Link to={`${base}/studio`} className="truncate rounded-md px-1.5 py-1 text-[13.5px] font-medium hover:bg-accent">{app.name}</Link>
              {section && <><span className="text-muted-foreground/50">/</span><span className="text-[13px] text-muted-foreground">{section.label}</span></>}
              {item && <><span className="text-muted-foreground/50">/</span><span className="truncate text-[13px]">{item.label}</span></>}
              {app.status !== "ready" && <Status value={app.status} />}
              <LiveTicker appId={app.id} base={base} className="ml-2 hidden lg:flex" />
              <div className="ml-auto flex items-center gap-2 text-[12.5px]">
                {(working > 0 || queued > 0) && (
                  <Link to={`${base}/tasks`} className="hidden items-center gap-2 rounded-full border border-border/70 px-3 py-1 text-muted-foreground hover:text-foreground md:inline-flex">
                    <span className={cn("h-1.5 w-1.5 rounded-full", working ? "animate-pulse bg-sky-500" : "bg-muted-foreground/50")} />
                    {working ? `${working} agent${working > 1 ? "s" : ""} au travail` : ""}{working && queued ? " · " : ""}{queued ? `${queued} en file` : ""}
                  </Link>
                )}
                {toReview + toApprove > 0 && (
                  <Link to={`${base}/${toReview ? "tasks" : "deploy"}`} className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/14 px-3 py-1 font-medium text-amber-800 dark:text-amber-300">
                    {toReview + toApprove} à valider
                  </Link>
                )}
                <Link to={`${base}/studio`} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background">
                  <ChatsCircleIcon className="h-4 w-4" />Studio
                </Link>
              </div>
            </div>
          )}
          {!appId && !sidebarOpen && <div className="absolute left-3 top-3 z-10"><ShowSidebar onClick={() => setSidebarOpen(true)} light /></div>}
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hide">
            {!workspaceId ? (
              <Centered><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></Centered>
            ) : !appId ? (
              <Enter id="home"><AppsHome workspaceId={workspaceId} root={root} /></Enter>
            ) : isError ? (
              <Centered><p className="text-sm text-muted-foreground">Application introuvable.</p></Centered>
            ) : !app ? (
              <Centered><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></Centered>
            ) : View && item ? (
              <Enter id={`${app.id}-${item.tab}`}><View key={`${app.id}-${item.tab}`} app={app} base={base} sub={sub} workspaceId={workspaceId} /></Enter>
            ) : null}
          </div>
        </main>
      </div>
    </div>
    </TooltipProvider>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex h-full items-center justify-center">{children}</div>;
}

function ShowSidebar({ onClick, light }: { onClick: () => void; light?: boolean }) {
  return (
    <button onClick={onClick} aria-label="Afficher la barre latérale"
      className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-colors", light ? "bg-black/25 text-white hover:bg-black/40" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
      <SidebarSimpleIcon className="h-[18px] w-[18px]" />
    </button>
  );
}

/** La barre latérale unique : la suite, les raccourcis, l'application ouverte et ses sections, les applications, le compte. */
function Sidebar({ workspaceName, workspaceSlug, projectSlug, root, base, apps, app, tab, badges, live, inbox, agents, harness, onCollapse }: {
  workspaceName: string; workspaceSlug?: string; projectSlug?: string; root: string; base: string; apps: ClApp[]; app: ClApp | undefined; tab: string;
  badges: Record<string, number>; live: Record<string, boolean>; inbox: number; agents?: { running: number; queued: number; max: number }; harness: boolean; onCollapse: () => void;
}) {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [searchOpen, setSearchOpen] = useState(false);
  const [more, setMore] = useState(false);
  const current = app ? sectionOfTab(tab).key : null;
  const [open, setOpen] = useState<Set<string>>(() => new Set(current ? [current] : []));
  useEffect(() => { if (current) setOpen((s) => (s.has(current) ? s : new Set([...s, current]))); }, [current]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearchOpen((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const shown = more ? apps : apps.slice(0, 6);
  const cyberpo = `/app/${workspaceSlug}/${projectSlug}`;

  return (
    <div className="flex h-full w-[272px] flex-col px-3 pb-3 pt-3">
      <div className="flex items-center justify-between px-1.5">
        <Link to={root} aria-label="Cyberlogie" className="grid h-8 w-8 place-items-center rounded-lg lv-ramp-bg text-white"><Logo size={16} color="#ffffff" /></Link>
        <button onClick={onCollapse} aria-label="Masquer la barre latérale" title="Masquer la barre latérale (Ctrl B)" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><SidebarSimpleIcon className="h-[18px] w-[18px]" /></button>
      </div>

      {/* La suite et l'espace de travail */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="mt-3 flex w-full items-center gap-2.5 rounded-xl border border-border/80 bg-background/40 px-2.5 py-2 text-left transition-colors hover:bg-accent/60">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[#ef7d4d] text-[12px] font-semibold text-white">{(workspaceName || "C").slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium leading-tight">Cyberlogie</span>
              {workspaceName && <span className="block truncate text-[11.5px] leading-tight text-muted-foreground">{workspaceName}</span>}
            </span>
            <CaretDownIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[248px]">
          <DropdownMenuLabel className="font-mono text-[10.5px] font-normal uppercase tracking-wider text-muted-foreground">Suite Cyber</DropdownMenuLabel>
          {SUITE.map((p) => (
            <DropdownMenuItem key={p.key} asChild>
              <Link to={`${cyberpo}${p.path}`} className="flex items-start gap-3 py-2">
                <p.icon className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-medium">{p.name}</span><span className="block text-[12px] text-muted-foreground">{p.blurb}</span></span>
                {p.key === "logie" && <CheckIcon className="mt-0.5 h-3.5 w-3.5" />}
              </Link>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate("/orgs")}>Changer d'espace de travail</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Les raccourcis */}
      <nav className="mt-3 space-y-0.5">
        <SideLink to={`${root}?focus=1`} icon={NotePencilIcon} label="Nouvelle application" on={false} />
        <button onClick={() => setSearchOpen(true)} className="nav-off flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-[14px] text-sidebar-foreground transition-colors">
          <MagnifyingGlassIcon className="h-[18px] w-[18px] shrink-0" /><span className="flex-1 text-left">Rechercher</span><kbd className="font-mono text-[10.5px] text-muted-foreground">Ctrl K</kbd>
        </button>
        <SideLink to={root} icon={SquaresFourIcon} label="Applications" on={!app} />
        <SideLink to={`${root}?tab=inbox`} icon={TrayIcon} label="À décider" on={false} badge={inbox} />
        <SideLink to={`${root}?tab=templates`} icon={StackIcon} label="Templates" on={false} />
      </nav>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto scrollbar-hide">
        {/* L'application ouverte et ses sections */}
        {app && (
          <div className="mb-4">
            <div className="flex items-center gap-2 px-2.5 pb-1.5">
              <AppBadge app={app} />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{app.name}</span>
            </div>
            <SideLink to={`${base}/studio`} icon={ChatsCircleIcon} label="Studio" on={false} />
            {ALL_SECTIONS.map((s) => {
              const isOpen = open.has(s.key);
              const items = s.items.filter((i) => i.tab !== "studio");
              const badge = items.reduce((n, i) => n + (badges[i.tab] ?? 0), 0);
              return (
                <div key={s.key}>
                  <button onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(s.key)) n.delete(s.key); else n.add(s.key); return n; })}
                    className={cn("nav-off flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-[14px] transition-colors", current === s.key ? "font-medium text-foreground" : "text-sidebar-foreground")}>
                    <s.icon className="h-[18px] w-[18px] shrink-0" />
                    <span className="flex-1 text-left">{s.label}</span>
                    {!isOpen && items.some((i) => live[i.tab]) && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />}
                    {!isOpen && badge > 0 && <Badge n={badge} />}
                    <CaretRightIcon className={cn("h-3 w-3 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div key="items" className="overflow-hidden"
                        initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }}
                        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
                        <div className="mb-1 ml-[21px] space-y-0.5 border-l border-border/70 pl-2.5">
                          {items.map((i) => <SubLink key={i.tab} item={i} to={`${base}/${i.tab}`} on={i.tab === tab} badge={badges[i.tab]} live={live[i.tab]} />)}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        )}

        {/* Les applications */}
        <div className="px-2.5 pb-1.5 text-[13px] text-muted-foreground">Applications</div>
        <div className="space-y-0.5">
          {shown.map((a) => (
            <Link key={a.id} to={`${root}/${a.id}/studio`} className={cn("flex items-center gap-3 rounded-xl px-2.5 py-1.5 text-[14px] transition-colors", a.id === app?.id ? "nav-on font-medium" : "nav-off text-sidebar-foreground")}>
              <AppBadge app={a} />
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              {a.status === "creating" && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
            </Link>
          ))}
          {apps.length > 6 && <button onClick={() => setMore((m) => !m)} className="px-2.5 py-1.5 text-[13.5px] text-muted-foreground hover:text-foreground">{more ? "Afficher moins" : "Afficher plus"}</button>}
          {!apps.length && <p className="px-2.5 py-1 text-[12.5px] text-muted-foreground">Aucune pour l'instant.</p>}
        </div>
      </div>

      {/* Les agents de Cyberpo */}
      <Link to={cyberpo} className="mt-3 flex items-center gap-3 overflow-hidden rounded-2xl border border-border/70 bg-card py-2.5 pl-3.5 pr-2.5 transition-colors hover:border-foreground/20">
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-medium">Agents de Cyberpo</span>
          <span className="block truncate text-[12px] text-muted-foreground">
            {!harness ? "Moteur arrêté" : agents ? (agents.running || agents.queued ? `${agents.running} au travail · ${agents.queued} en file` : `${agents.max} en parallèle au plus`) : "Votre équipe"}
          </span>
        </span>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl lv-ramp-bg text-white"><RobotIcon weight="fill" className="h-5 w-5" /></span>
      </Link>
      <div className="mt-2"><SidebarProfileFooter /></div>

      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} apps={apps} app={app} root={root} base={base} />
    </div>
  );
}

function AppBadge({ app }: { app: ClApp }) {
  return <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md border border-border/80 bg-background text-[10.5px] font-medium text-muted-foreground">{app.name.slice(0, 1).toUpperCase()}</span>;
}

function SideLink({ to, icon: Icon, label, on, badge }: { to: string; icon: PhosphorIcon; label: string; on: boolean; badge?: number }) {
  return (
    <Link to={to} className={cn("relative isolate flex items-center gap-3 rounded-xl px-2.5 py-2 text-[14px] transition-colors", on ? "font-medium text-foreground" : "nav-off text-sidebar-foreground")}>
      {on && <Glide id="cl-side" className="nav-on rounded-xl" />}
      <Icon className="h-[18px] w-[18px] shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!badge && <Badge n={badge} />}
    </Link>
  );
}

/** Une page de l'application : son repère glisse, son infobulle dit à quoi elle sert. */
function SubLink({ item, to, on, badge, live }: { item: NavItem; to: string; on: boolean; badge?: number; live?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link to={to} className={cn("relative isolate flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors", on ? "font-medium text-foreground" : "nav-off text-sidebar-foreground")}>
          {on && <Glide id="cl-side" className="nav-on rounded-lg" />}
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {live && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-sky-500" />}
          {!!badge && <Badge n={badge} />}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-[240px] text-[12px]">{item.hint}</TooltipContent>
    </Tooltip>
  );
}

/** Un compteur à décider : il s'éclaire quand il change. */
function Badge({ n }: { n: number }) {
  const flash = useFlash(n);
  return (
    <span className={cn("rounded-full bg-amber-500/16 px-1.5 font-mono text-[11px] text-amber-800 transition-shadow duration-500 dark:text-amber-300", flash && "shadow-[0_0_0_3px_rgba(245,158,11,0.35)]")}>
      <motion.span key={n} initial={{ y: -6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="inline-block">{n}</motion.span>
    </span>
  );
}

/** Ctrl K : aller à une application ou à une page de l'application ouverte. */
function SearchDialog({ open, onOpenChange, apps, app, root, base }: { open: boolean; onOpenChange: (o: boolean) => void; apps: ClApp[]; app: ClApp | undefined; root: string; base: string }) {
  const navigate = useNavigate();
  const go = (to: string) => { onOpenChange(false); navigate(to); };
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Une application, une page…" />
      <CommandList>
        <CommandEmpty>Rien ne correspond.</CommandEmpty>
        {app && (
          <CommandGroup heading="Actions">
            <CommandItem value="demander aux agents studio construire modifier" onSelect={() => go(`${base}/studio`)}><ChatsCircleIcon className="mr-2 h-4 w-4 text-muted-foreground" />Demander quelque chose aux agents</CommandItem>
            <CommandItem value="valider relire tâches à valider" onSelect={() => go(`${base}/tasks`)}><TrayIcon className="mr-2 h-4 w-4 text-muted-foreground" />Relire ce qui attend ma validation</CommandItem>
            <CommandItem value="publier déployer staging production" onSelect={() => go(`${base}/deploy`)}><RocketLaunchIcon className="mr-2 h-4 w-4 text-muted-foreground" />Publier une version</CommandItem>
            <CommandItem value="corriger failles sécurité" onSelect={() => go(`${base}/security`)}><ArrowRightIcon className="mr-2 h-4 w-4 text-muted-foreground" />Corriger la sécurité</CommandItem>
          </CommandGroup>
        )}
        {app && <CommandSeparator />}
        {app && (
          <CommandGroup heading={app.name}>
            {ALL_SECTIONS.flatMap((s) => s.items.map((i) => (
              <CommandItem key={i.tab} value={`${s.label} ${i.label} ${i.hint}`} onSelect={() => go(`${base}/${i.tab}`)} className="items-start py-2">
                <i.icon className="mr-2 mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block">{i.label}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{i.hint}</span>
                </span>
                <span className="ml-3 shrink-0 text-[11.5px] text-muted-foreground">{s.label}</span>
              </CommandItem>
            )))}
          </CommandGroup>
        )}
        <CommandGroup heading="Applications">
          {apps.map((a) => (
            <CommandItem key={a.id} value={`app ${a.name} ${a.description ?? ""}`} onSelect={() => go(`${root}/${a.id}/studio`)}>
              <AppWindowIcon className="mr-2 h-4 w-4 text-muted-foreground" />{a.name}
            </CommandItem>
          ))}
          <CommandItem value="nouvelle application créer" onSelect={() => go(`${root}?focus=1`)}><PlusIcon className="mr-2 h-4 w-4 text-muted-foreground" />Nouvelle application</CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
