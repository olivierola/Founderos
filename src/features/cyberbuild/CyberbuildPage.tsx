import { useEffect, useState, type ComponentType } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CaretDownIcon, CaretRightIcon, ChatsCircleIcon, CheckIcon, NotePencilIcon, RobotIcon, SidebarSimpleIcon, SquaresFourIcon, TrayIcon } from "@phosphor-icons/react";
import { Loader2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Logo } from "@/components/Logo";
import { useCurrentContext } from "@/hooks/useCurrentContext";
import { useLockDocumentScroll } from "@/hooks/useLockDocumentScroll";
import { SidebarProfileFooter } from "@/features/service-dashboards/SidebarProfileFooter";
import { Enter, Glide } from "@/features/cyberlogie/motion";
import { SUITE } from "@/features/cyberlogie/ProductSwitcher";
import { cn } from "@/lib/utils";
import { useCbInbox, useCbStatus, useJobs, useProject, useProjects, type Project } from "./api";
import { BuildHome, DISCIPLINE_ICON } from "./Home";
import { ALL_SECTIONS, sectionOfTab, type NavItem } from "./nav";
import { BuildStudio } from "./studio/Studio";
import { AutopilotTab, BrandTab, ReferencesTab, SettingsTab, TeamTab } from "./tabs/Brand";
import { GalleryTab, JobsTab, OverviewTab } from "./tabs/Work";

/**
 * Cyberbuild, le troisième outil de la suite Cyber : créer en tout genre
 * (design graphique, dessin technique, marketing, affiches, schémas, 3D,
 * illustrations) avec les agents de Cyberpo.
 *
 * Même interface que Cyberlogie : un accueil-invite, un Studio plein écran
 * (la direction artistique à gauche, l'œuvre à droite), et des pages rangées
 * dans une barre latérale.
 */

export interface TabProps { project: Project; base: string; root: string; sub?: string; workspaceId: string }

const VIEWS: Record<string, ComponentType<TabProps>> = {
  overview: OverviewTab, jobs: JobsTab, gallery: GalleryTab,
  brand: BrandTab, references: ReferencesTab,
  team: TeamTab, autopilot: AutopilotTab, settings: SettingsTab,
};

export function CyberbuildPage() {
  useLockDocumentScroll();
  const { workspaceSlug, projectSlug, projectId, tab = "studio", sub } = useParams();
  const { workspaceId, workspace } = useCurrentContext();
  const root = `/app/${workspaceSlug}/${projectSlug}/build`;
  const base = projectId ? `${root}/${projectId}` : root;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const { data: projectsData } = useProjects(workspaceId);
  const projects = projectsData?.projects ?? [];
  const { data: inbox } = useCbInbox(workspaceId);
  const { data: status } = useCbStatus();
  const { data: pd, isError } = useProject(projectId);
  const project = pd?.project;
  const { data: jobs } = useJobs(projectId);
  const section = projectId ? sectionOfTab(tab) : null;
  const item = section?.items.find((i) => i.tab === tab) ?? section?.items[0];
  const View = item ? VIEWS[item.tab] : undefined;
  const toReview = (jobs ?? []).filter((j) => j.status === "review").length;
  const working = (jobs ?? []).filter((j) => j.status === "running").length;
  const badges: Record<string, number> = { jobs: toReview };
  const live: Record<string, boolean> = { jobs: working > 0 };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") { e.preventDefault(); setSidebarOpen((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (projectId && item?.tab === "studio" && !isError) {
    if (project && workspaceId) return <BuildStudio project={project} base={base} root={root} projects={projects} artifactId={sub} />;
    return <div className="flex h-screen w-full items-center justify-center bg-[hsl(var(--sd-ground))]"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <TooltipProvider delayDuration={500}>
      <div className="flex h-screen w-full overflow-hidden bg-[hsl(var(--sd-ground))] text-foreground">
        <aside className={cn("h-full shrink-0 overflow-hidden transition-[width] duration-300", sidebarOpen ? "w-[272px]" : "w-0")}>
          <Sidebar workspaceName={workspace?.name ?? ""} workspaceSlug={workspaceSlug} projectSlug={projectSlug} root={root} base={base}
            projects={projects} project={projectId ? project : undefined} tab={tab} badges={badges} live={live} inbox={inbox?.length ?? 0}
            agents={status?.agents} harness={status ? status.harness : true} onCollapse={() => setSidebarOpen(false)} />
        </aside>
        <div className={cn("flex min-w-0 flex-1 flex-col py-2 pr-2", !sidebarOpen && "pl-2")}>
          <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/60 bg-background">
            {projectId && project && (
              <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/50 px-3">
                {!sidebarOpen && <ShowSidebar onClick={() => setSidebarOpen(true)} />}
                <Link to={`${base}/studio`} className="truncate rounded-md px-1.5 py-1 text-[13.5px] font-medium hover:bg-accent">{project.name}</Link>
                {section && <><span className="text-muted-foreground/50">/</span><span className="text-[13px] text-muted-foreground">{section.label}</span></>}
                {item && <><span className="text-muted-foreground/50">/</span><span className="truncate text-[13px]">{item.label}</span></>}
                <div className="ml-auto flex items-center gap-2 text-[12.5px]">
                  {working > 0 && <span className="hidden items-center gap-2 rounded-full border border-border/70 px-3 py-1 text-muted-foreground md:inline-flex"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />{working} agent{working > 1 ? "s" : ""} au travail</span>}
                  {toReview > 0 && <Link to={`${base}/jobs`} className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/14 px-3 py-1 font-medium text-amber-800 dark:text-amber-300">{toReview} à valider</Link>}
                  <Link to={`${base}/studio`} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] font-medium text-background"><ChatsCircleIcon className="h-4 w-4" />Studio</Link>
                </div>
              </div>
            )}
            {!projectId && !sidebarOpen && <div className="absolute left-3 top-3 z-10"><ShowSidebar onClick={() => setSidebarOpen(true)} light /></div>}
            <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hide">
              {!workspaceId ? <Centered><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></Centered>
                : !projectId ? <Enter id="home"><BuildHome workspaceId={workspaceId} root={root} /></Enter>
                  : isError ? <Centered><p className="text-sm text-muted-foreground">Projet introuvable.</p></Centered>
                    : !project ? <Centered><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></Centered>
                      : View && item ? <Enter id={`${project.id}-${item.tab}`}><View key={`${project.id}-${item.tab}`} project={project} base={base} root={root} sub={sub} workspaceId={workspaceId} /></Enter>
                        : null}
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

function Sidebar({ workspaceName, workspaceSlug, projectSlug, root, base, projects, project, tab, badges, live, inbox, agents, harness, onCollapse }: {
  workspaceName: string; workspaceSlug?: string; projectSlug?: string; root: string; base: string; projects: Project[]; project: Project | undefined; tab: string;
  badges: Record<string, number>; live: Record<string, boolean>; inbox: number; agents?: { running: number; queued: number; max: number }; harness: boolean; onCollapse: () => void;
}) {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const [more, setMore] = useState(false);
  const current = project ? sectionOfTab(tab).key : null;
  const [open, setOpen] = useState<Set<string>>(() => new Set(current ? [current] : []));
  useEffect(() => { if (current) setOpen((s) => (s.has(current) ? s : new Set([...s, current]))); }, [current]);
  const shown = more ? projects : projects.slice(0, 8);
  const cyberpo = `/app/${workspaceSlug}/${projectSlug}`;

  return (
    <div className="flex h-full w-[272px] flex-col px-3 pb-3 pt-3">
      <div className="flex items-center justify-between px-1.5">
        <Link to={root} aria-label="Cyberbuild" className="grid h-8 w-8 place-items-center rounded-lg lv-ramp-bg text-white"><Logo size={16} color="#ffffff" /></Link>
        <button onClick={onCollapse} aria-label="Masquer la barre latérale" title="Masquer la barre latérale (Ctrl B)" className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><SidebarSimpleIcon className="h-[18px] w-[18px]" /></button>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="mt-3 flex w-full items-center gap-2.5 rounded-xl border border-border/80 bg-background/40 px-2.5 py-2 text-left transition-colors hover:bg-accent/60">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[#ef7d4d] text-[12px] font-semibold text-white">{(workspaceName || "C").slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium leading-tight">Cyberbuild</span>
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
                {p.key === "build" && <CheckIcon className="mt-0.5 h-3.5 w-3.5" />}
              </Link>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate("/orgs")}>Changer d'espace de travail</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <nav className="mt-3 space-y-0.5">
        <SideLink to={`${root}?focus=1`} icon={NotePencilIcon} label="Nouveau projet" on={false} />
        <SideLink to={root} icon={SquaresFourIcon} label="Projets" on={!project} />
        <SideLink to={`${root}?tab=inbox`} icon={TrayIcon} label="À valider" on={false} badge={inbox} />
      </nav>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto scrollbar-hide">
        {project && (
          <div className="mb-4">
            <div className="flex items-center gap-2 px-2.5 pb-1.5">
              <ProjectBadge project={project} />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{project.name}</span>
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
                      <motion.div key="items" className="overflow-hidden" initial={reduce ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduce ? undefined : { height: 0, opacity: 0 }} transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}>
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
        <div className="px-2.5 pb-1.5 text-[13px] text-muted-foreground">Projets</div>
        <div className="space-y-0.5">
          {shown.map((p) => (
            <Link key={p.id} to={`${root}/${p.id}/studio`} className={cn("flex items-center gap-3 rounded-xl px-2.5 py-1.5 text-[14px] transition-colors", p.id === project?.id ? "nav-on font-medium" : "nav-off text-sidebar-foreground")}>
              <ProjectBadge project={p} />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {(p.jobs?.running ?? 0) > 0 && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-500" />}
            </Link>
          ))}
          {projects.length > 8 && <button onClick={() => setMore((m) => !m)} className="px-2.5 py-1.5 text-[13.5px] text-muted-foreground hover:text-foreground">{more ? "Afficher moins" : "Afficher plus"}</button>}
          {!projects.length && <p className="px-2.5 py-1 text-[12.5px] text-muted-foreground">Aucun pour l'instant.</p>}
        </div>
      </div>

      <Link to={cyberpo} className="mt-3 flex items-center gap-3 overflow-hidden rounded-2xl border border-border/70 bg-card py-2.5 pl-3.5 pr-2.5 transition-colors hover:border-foreground/20">
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-medium">Agents de Cyberpo</span>
          <span className="block truncate text-[12px] text-muted-foreground">{!harness ? "Moteur arrêté" : agents ? (agents.running || agents.queued ? `${agents.running} au travail · ${agents.queued} en file` : `${agents.max} en parallèle au plus`) : "Votre équipe"}</span>
        </span>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl lv-ramp-bg text-white"><RobotIcon weight="fill" className="h-5 w-5" /></span>
      </Link>
      <div className="mt-2"><SidebarProfileFooter /></div>
    </div>
  );
}

function ProjectBadge({ project }: { project: Project }) {
  const Icon = DISCIPLINE_ICON[project.discipline] ?? SquaresFourIcon;
  return <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md border border-border/80 bg-background text-muted-foreground"><Icon className="h-3 w-3" /></span>;
}

function SideLink({ to, icon: Icon, label, on, badge }: { to: string; icon: React.ComponentType<{ className?: string }>; label: string; on: boolean; badge?: number }) {
  return (
    <Link to={to} className={cn("relative isolate flex items-center gap-3 rounded-xl px-2.5 py-2 text-[14px] transition-colors", on ? "font-medium text-foreground" : "nav-off text-sidebar-foreground")}>
      {on && <Glide id="cb-side" className="nav-on rounded-xl" />}
      <Icon className="h-[18px] w-[18px] shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!badge && <Badge n={badge} />}
    </Link>
  );
}

function SubLink({ item, to, on, badge, live }: { item: NavItem; to: string; on: boolean; badge?: number; live?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link to={to} className={cn("relative isolate flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors", on ? "font-medium text-foreground" : "nav-off text-sidebar-foreground")}>
          {on && <Glide id="cb-side" className="nav-on rounded-lg" />}
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {live && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-sky-500" />}
          {!!badge && <Badge n={badge} />}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-[240px] text-[12px]">{item.hint}</TooltipContent>
    </Tooltip>
  );
}

function Badge({ n }: { n: number }) {
  return <span className="rounded-full bg-amber-500/16 px-1.5 font-mono text-[11px] text-amber-800 dark:text-amber-300">{n}</span>;
}
