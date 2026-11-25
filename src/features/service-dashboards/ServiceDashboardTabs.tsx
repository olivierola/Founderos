import { AgentAvatarTab } from "@/features/internal-agents/AgentAvatarTab";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { CircleNotchIcon as Loader2, XIcon as X } from "@phosphor-icons/react";
import {
  RobotIcon, PlusIcon, CalendarDotsIcon, CaretRightIcon,
  CheckCircleIcon, XCircleIcon, TargetIcon, PencilSimpleIcon, ArrowLeftIcon,
  GearSixIcon, FileTextIcon, BrainIcon, FlowArrowIcon,
  ChartBarIcon, PlugsConnectedIcon, PlayIcon, PauseIcon, TrashIcon, ClockCountdownIcon,
  WarningIcon, CalendarBlankIcon, CalendarCheckIcon, ArrowsClockwiseIcon, TimerIcon,
  FolderPlusIcon, DotsThreeIcon, SparkleIcon, GlobeIcon,
  RocketLaunchIcon, PackageIcon, TrayIcon, ShieldCheckIcon, ListChecksIcon, SmileyIcon, SquaresFourIcon,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import { AgentHome } from "./AgentHome";
import { DashboardsPage } from "@/features/agent-dashboards/DashboardsPage";
import { rememberAgentView } from "./agentView";
import { Button } from "@/components/ui/button";
import { ChromeButton } from "@/components/ui/chrome-button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatisticsCard7 } from "@/components/ui/statistics-card-7";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { supabase } from "@/lib/supabase";
import { callEdge } from "@/lib/edge";
import { useAuth } from "@/lib/auth-context";
import { useCurrentContext } from "@/hooks/useCurrentContext";
import { useResizableWidth } from "@/hooks/useResizableWidth";
import { AgentIdentity } from "@/components/AgentIdentity";
import { cn } from "@/lib/utils";
import { PAGE_PAD, PAGE_PAD_X, PAGE_SUB, PAGE_TITLE } from "@/components/PageHeader";
import { useAssistant } from "@/lib/assistant-context";
import {
  ChatTab, SettingsTab,
} from "@/features/internal-agents/InternalAgentDetail";
import { FloatingTabBar } from "./FloatingTabBar";
import { InstructionsEditor } from "@/features/internal-agents/InstructionsEditor";
import { AgentAutomationsTab } from "@/features/internal-agents/AgentAutomationsTab";
import { AgentEvaluationPanel } from "@/features/internal-agents/AgentEvaluationPanel";
import { type InternalAgent } from "@/features/internal-agents/shared";
import { type StudioKind } from "@/features/internal-agents/agentTemplates";

import { RoomLauncher } from "./RoomLauncher";
import { ArtifactViewer } from "./RoomArtifacts";
import { AgentAutonomyTab, AUTONOMY_META, type AutonomyLevel } from "./AgentAutonomyTab";
import { AgentTasksPanel } from "./AgentTasksPanel";
import { AgentEventTriggers } from "./AgentEventTriggers";
import { AgentGoals } from "./AgentGoals";
import { type ArtifactOpenTarget } from "@/features/internal-agents/UiBlocks";
import { AssetsHub } from "./AssetsHub";
import { useWorkbench } from "./workbench";
import { MemoryGraph } from "./MemoryGraph";
import { KnowledgeGraph } from "./KnowledgeGraph";
import { MemoryList } from "./MemoryList";
import { CatalogCard, type CatalogStatus } from "./CatalogCard";
import { useCollaboratorInbox, type InboxItem } from "./CollaboratorInbox";
import { GetStartedCard } from "./GetStarted";
import { useFirstName, useJourneyProfile } from "@/features/journey/api";
import { homeSuggestions } from "@/features/journey/personalize";
import {
  useComposioToolkits, useConnectorStatus, toolSlugsFromRows, resolveNeeds,
} from "./useToolkits";
import type { ComposioToolkit } from "@/features/integrations/ComposioCatalog";
import {
  fetchAgentFolders, createAgentFolder, renameAgentFolder, deleteAgentFolder, moveAgentToFolder,
  FOLDER_COLORS, type AgentFolder,
} from "./agentFolders";
import type { RangeKey } from "@/features/crm/overview/crmStats";
import { firstOccurrenceLocal, toAlignment, type Cadence, type Cadenced } from "./scheduleCadence";
import { useConfirm } from "@/components/ConfirmProvider";
import { RagSourcesPanel } from "@/features/rag-center/RagSourcesPanel";
import { AgentPoolsPanel } from "@/features/resource-pools/AgentPoolsPanel";

// Agents scoped to this dashboard drive every other tab (rooms, schedules,
// activity, artifacts are all their conversations / missions / runs / outputs).
// select("*") on purpose: naming columns makes the WHOLE query 400 the day one
// of them isn't in the schema (internal_agents has grown through best-effort
// migrations — `requires_approval`, for one, isn't there). And the error is
// rethrown so a failed fetch surfaces as an error, never as "no collaborateurs".
export interface DashboardAgent {
  id: string; name: string; description: string | null;
  avatar_url: string | null; avatar_style: "avatar" | "orb" | null; accent_color: string | null;
  created_by: string | null; chat_enabled: boolean; mission_enabled: boolean;
  is_orchestrator: boolean; created_at: string; studio: StudioKind | null;
  swarm_enabled: boolean | null; model: string | null;
  /** Folder it is filed under (migration 0161), null when unfiled. */
  folder_id?: string | null;
  /** Only present on databases where the column was added. */
  requires_approval?: boolean | null;
  /** What it may do alone (0266); absent on a database without the column. */
  autonomy_level?: AutonomyLevel | null;
  /** platform, ou embedded : il tourne dans son conteneur (0316). */
  deployment?: string | null;
}

export function useDashboardAgents(dashboardId: string) {
  const { projectId } = useCurrentContext();
  const own = useQuery({
    queryKey: ["sd_agents", dashboardId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("internal_agents")
        .select("*")
        .eq("service_dashboard_id", dashboardId).eq("is_archived", false)
        .order("is_orchestrator", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as DashboardAgent[];
    },
  });

  // Le Rédacteur belongs to the PROJECT, not to one dashboard: he writes the
  // reports of every service, so he shows up in each of their rosters. Fetched
  // apart, and never rethrown — on a database where migration 0206 has not run
  // the column is missing, and that must cost his row, not the whole roster.
  const reporter = useQuery({
    queryKey: ["sd_reporter", projectId],
    enabled: !!projectId,
    retry: false,
    queryFn: async () => {
      const { data } = await supabase
        .from("internal_agents").select("*")
        .eq("project_id", projectId!).eq("system_role", "reporter").eq("is_archived", false)
        .limit(1);
      return (data ?? []) as DashboardAgent[];
    },
  });

  const merged = useMemo(() => {
    const base = own.data ?? [];
    const extra = (reporter.data ?? []).filter((r) => !base.some((b) => b.id === r.id));
    return [...base, ...extra];
  }, [own.data, reporter.data]);

  return { ...own, data: merged };
}

/** A customer-facing agent (rag_agents) filed under this service dashboard. */
export interface DashboardPublicAgent {
  id: string; name: string; description: string | null; enabled: boolean;
  accent_color: string | null; onboarding_enabled: boolean; created_at: string;
}

export function useDashboardPublicAgents(dashboardId: string) {
  return useQuery({
    queryKey: ["sd_public_agents", dashboardId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("rag_agents")
        .select("id, name, description, enabled, accent_color, onboarding_enabled, created_at")
        .eq("service_dashboard_id", dashboardId)
        .order("created_at", { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as DashboardPublicAgent[];
    },
  });
}

const fmt = (s: string | null) => (s ? new Date(s).toLocaleString() : "—");
function Centered() { return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>; }
function Empty({ icon: Icon, title, hint }: { icon: PhosphorIcon; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border p-10 text-center">
      <Icon className="h-7 w-7 text-muted-foreground/50" />
      <div className="text-sm font-medium">{title}</div>
      {hint && <div className="max-w-sm text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

// ── Agents ───────────────────────────────────────────────────────────────────
// Creation itself lives in CreateAgent.tsx (…/agents/new) — this page only
// lists the roster and sends you there.
// ── What the roster is doing ────────────────────────────────────────────────
export interface RosterActivity {
  /** A run is going on right now. */
  live: boolean;
  /** What that run (or the last one) is about: its mission or conversation. */
  title: string | null;
  lastAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  /** Finished runs this week, for the success rate. */
  ok: number;
  failed: number;
}

// A run "running" for hours is a zombie the reconciler has not swept yet —
// showing it as « au travail » would be a lie.
const LIVE_WINDOW_MS = 2 * 60 * 60 * 1000;

export async function fetchRosterActivity(ids: string[]): Promise<Map<string, RosterActivity>> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase.from("internal_agent_runs")
    .select("id, agent_id, status, created_at, finished_at, mission_id, conversation_id, error_message")
    .in("agent_id", ids).is("parent_run_id", null).gte("created_at", since)
    .order("created_at", { ascending: false }).limit(600);
  if (error) throw new Error(error.message);
  type Run = { id: string; agent_id: string; status: string; created_at: string; finished_at: string | null;
    mission_id: string | null; conversation_id: string | null; error_message: string | null };
  const runs = (data ?? []) as Run[];

  const now = Date.now();
  const isLive = (r: Run) => (r.status === "running" || r.status === "queued")
    && now - new Date(r.created_at).getTime() < LIVE_WINDOW_MS;
  const head = new Map<string, Run>(); // the live run, else the latest one
  const out = new Map<string, RosterActivity>();
  for (const r of runs) {
    const cur = out.get(r.agent_id) ?? {
      live: false, title: null, lastAt: r.finished_at ?? r.created_at, lastStatus: r.status,
      lastError: r.error_message, ok: 0, failed: 0,
    };
    if (r.status === "succeeded") cur.ok += 1;
    if (r.status === "failed") cur.failed += 1;
    if (!cur.live && isLive(r)) { cur.live = true; head.set(r.agent_id, r); }
    if (!head.has(r.agent_id)) head.set(r.agent_id, r);
    out.set(r.agent_id, cur);
  }

  // Titles for the head runs only: one query per table, not one per card.
  const mids = [...new Set([...head.values()].map((r) => r.mission_id).filter(Boolean))] as string[];
  const cids = [...new Set([...head.values()].map((r) => r.conversation_id).filter(Boolean))] as string[];
  const [ms, cs] = await Promise.all([
    mids.length ? supabase.from("internal_agent_missions").select("id, title").in("id", mids) : Promise.resolve({ data: [] }),
    cids.length ? supabase.from("internal_agent_conversations").select("id, title").in("id", cids) : Promise.resolve({ data: [] }),
  ]);
  const titleOf = new Map<string, string>();
  for (const m of (ms.data ?? []) as Array<{ id: string; title: string | null }>) if (m.title) titleOf.set(m.id, m.title);
  for (const c of (cs.data ?? []) as Array<{ id: string; title: string | null }>) if (c.title) titleOf.set(c.id, c.title);
  for (const [agentId, r] of head) {
    const cur = out.get(agentId);
    if (cur) cur.title = titleOf.get(r.mission_id ?? "") ?? titleOf.get(r.conversation_id ?? "") ?? null;
  }
  return out;
}

/** One state per card, the one that calls for something first. */
function rosterStatus(act: RosterActivity | undefined, waiting: number, loaded: boolean): CatalogStatus | undefined {
  if (waiting > 0) return { tone: "waiting", label: waiting > 1 ? `Vous attend (${waiting})` : "Vous attend", detail: "dans « À valider »" };
  if (!loaded) return undefined;
  if (act?.live) return { tone: "working", label: "Au travail", detail: act.title ?? undefined };
  if (act?.lastStatus === "failed") {
    return { tone: "error", label: "En échec", detail: (act.lastError ?? "").split("\n")[0] || act.title || undefined };
  }
  if (act?.lastAt) return { tone: "idle", label: "Disponible", detail: `actif ${relTime(act.lastAt)}` };
  return { tone: "idle", label: "Disponible", detail: "rien cette semaine" };
}

function summarizeBlocking(items: InboxItem[]): string {
  const approvals = items.filter((i) => i.kind === "approval").length;
  const questions = items.filter((i) => i.kind === "question").length;
  return [
    approvals ? `${approvals} autorisation${approvals > 1 ? "s" : ""}` : "",
    questions ? `${questions} question${questions > 1 ? "s" : ""}` : "",
  ].filter(Boolean).join(", ");
}

export function AgentsTab({ dashboardId }: { dashboardId: string }) {
  const { user } = useAuth();
  const { workspaceSlug, projectSlug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { workspaceId, projectId } = useCurrentContext();
  const { data: allAgents, isLoading, error } = useDashboardAgents(dashboardId);
  // Trois sortes de collaborateurs : internes, publics, et embarqués (dans leur conteneur, 0316).
  const agents = (allAgents ?? []).filter((a) => !a.is_orchestrator && a.deployment !== "embedded");
  const embedded = (allAgents ?? []).filter((a) => a.deployment === "embedded");
  // Agent pages live INSIDE the dashboard — a card opens the agent's tabs
  // (chat / missions / customize / …) here, not in the AI Workforce module.
  const sbase = `/app/${workspaceSlug}/${projectSlug}/service/${dashboardId}`;
  // Public (customer-facing) agents of this service — same roster page, own
  // section: they are configured here too (0195), through their builder tabs.
  const { data: publicAgents } = useDashboardPublicAgents(dashboardId);

  // Tool + skill counts for the whole roster in two queries, grouped client-side.
  const ids = [...agents, ...embedded].map((a) => a.id);
  const { data: counts } = useQuery({
    queryKey: ["sd_agent_counts", dashboardId, ids.join(",")],
    enabled: ids.length > 0,
    queryFn: async () => {
      const [tools, skills, work, pools] = await Promise.all([
        supabase.from("internal_agent_tools").select("agent_id, kind, config").in("agent_id", ids),
        supabase.from("agent_skill_activations").select("agent_id").in("agent_id", ids),
        // Le travail QUI LUI EST CONFIÉ (0232). C'est ce qui manquait pour que
        // la fiche d'un agent dise autre chose que sa configuration : un agent
        // se juge à ce qu'il porte, pas au nombre d'outils qu'on lui a donnés.
        //
        // L'erreur n'est jamais relancée : sur une base où 0232 n'est pas
        // passée, la table n'existe pas, et cela doit coûter un badge — pas
        // tout le roster.
        supabase.from("pj_issue_agents").select("agent_id").in("agent_id", ids),
        // Ses lots de ressources (0291, seul accès depuis 0310) : sans lot, un
        // collaborateur n'a que les outils de base, et la carte doit le dire.
        supabase.from("agent_resource_pools").select("agent_id").in("agent_id", ids),
      ]);
      const map = new Map<string, { tools: number; skills: number; work: number; pools: number; slugs: string[] }>();
      const row = (id: string) => {
        const cur = map.get(id) ?? { tools: 0, skills: 0, work: 0, pools: 0, slugs: [] as string[] };
        map.set(id, cur);
        return cur;
      };
      for (const r of (work.data ?? []) as Array<{ agent_id: string }>) row(r.agent_id).work += 1;
      for (const r of (tools.data ?? []) as Array<{ agent_id: string; kind: string; config: Record<string, unknown> | null }>) {
        const cur = row(r.agent_id);
        cur.tools += 1;
        for (const s of toolSlugsFromRows([r])) if (!cur.slugs.includes(s)) cur.slugs.push(s);
      }
      for (const r of (skills.data ?? []) as Array<{ agent_id: string }>) row(r.agent_id).skills += 1;
      for (const r of (pools.data ?? []) as Array<{ agent_id: string }>) row(r.agent_id).pools += 1;
      return map;
    },
  });
  const countMap = counts ?? new Map<string, { tools: number; skills: number; work: number; pools: number; slugs: string[] }>();

  // What each collaborator is DOING — the card used to describe only how it was
  // configured. Polled: a run starts and ends while the roster is on screen.
  const { data: activity } = useQuery({
    queryKey: ["sd_agent_activity", dashboardId, ids.join(",")],
    enabled: ids.length > 0,
    refetchInterval: 20_000,
    queryFn: () => fetchRosterActivity(ids),
  });
  // What they wait for from a human: approvals and questions block the work.
  const { data: inbox } = useCollaboratorInbox(dashboardId);
  const blocking = (inbox ?? []).filter((i) => i.kind === "approval" || i.kind === "question");
  const waitingByAgent = new Map<string, number>();
  for (const i of blocking) waitingByAgent.set(i.agent_id, (waitingByAgent.get(i.agent_id) ?? 0) + 1);

  // Composio catalogue + this project's connection status, fetched once for the
  // whole grid so each card can show which of its apps still need connecting.
  const { data: toolkits } = useComposioToolkits();
  const { data: connStatus } = useConnectorStatus(workspaceId, projectId);

  // ── Folders (0161) ──
  const { data: folders } = useQuery({
    queryKey: ["agent_folders", dashboardId],
    queryFn: () => fetchAgentFolders(dashboardId),
  });
  const [editing, setEditing] = useState<AgentFolder | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const unfiled = (agents ?? []).filter((a) => !a.folder_id);

  async function move(agentId: string, folderId: string | null) {
    await moveAgentToFolder(agentId, folderId);
    queryClient.invalidateQueries({ queryKey: ["sd_agents", dashboardId] });
  }

  return (
    <div className={cn(PAGE_PAD, "min-h-full")}>
      <div>
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <h1 className={PAGE_TITLE}>Collaborateurs</h1>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" onClick={() => setCreatingFolder(true)} className="rounded-full">
              <FolderPlusIcon className="mr-1.5 h-3.5 w-3.5" /> Dossier
            </Button>
            {/* One entry point, two kinds of worker: the create page carries the
                Build / Templates / Public switch itself. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <ChromeButton>
                  <RocketLaunchIcon weight="fill" className="h-4 w-4" />
                  Déployer un collaborateur
                </ChromeButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64 rounded-xl">
                <DropdownMenuLabel className="text-[10px] uppercase text-muted-foreground">Type de collaborateur</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => navigate(`${sbase}/agents/new`)}>
                  <RobotIcon className="mr-2 h-4 w-4" />
                  <span className="min-w-0">
                    <span className="block text-sm">Collaborateur interne</span>
                    <span className="block text-[11px] text-muted-foreground">Travaille pour l'équipe de ce service.</span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate(`${sbase}/agents/new?type=public`)}>
                  <GlobeIcon className="mr-2 h-4 w-4" />
                  <span className="min-w-0">
                    <span className="block text-sm">Collaborateur public</span>
                    <span className="block text-[11px] text-muted-foreground">Face client, nourri par une base de connaissances.</span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate(`${sbase}/embedded?new=1`)}>
                  <PackageIcon className="mr-2 h-4 w-4" />
                  <span className="min-w-0">
                    <span className="block text-sm">Agent embarqué</span>
                    <span className="block text-[11px] text-muted-foreground">Dans son propre conteneur, piloté d'ici.</span>
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {blocking.length > 0 && (
          <div className="-mt-4 mb-8 flex flex-wrap items-center gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3">
            <TrayIcon className="h-5 w-5 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1 text-sm">
              <span className="font-medium">
                {blocking.length} demande{blocking.length > 1 ? "s" : ""} vous attend{blocking.length > 1 ? "ent" : ""}
              </span>
              <span className="text-muted-foreground">
                {" "}({summarizeBlocking(blocking)}). Vos collaborateurs ne peuvent pas avancer sans vous.
              </span>
            </div>
            <Button size="sm" className="rounded-md" onClick={() => navigate(`${sbase}/projects/inbox`)}>
              Ouvrir « À valider »
            </Button>
          </div>
        )}

        <FolderDialog
          open={creatingFolder || !!editing}
          folder={editing}
          onClose={() => { setCreatingFolder(false); setEditing(null); }}
          onSave={async (name, color) => {
            if (editing) await renameAgentFolder(editing.id, name, color);
            else if (workspaceId && projectId) await createAgentFolder(dashboardId, workspaceId, projectId, user?.id ?? null, { name, color });
            queryClient.invalidateQueries({ queryKey: ["agent_folders", dashboardId] });
          }}
          onDelete={editing ? async () => {
            await deleteAgentFolder(editing.id);
            queryClient.invalidateQueries({ queryKey: ["agent_folders", dashboardId] });
            queryClient.invalidateQueries({ queryKey: ["sd_agents", dashboardId] });
          } : undefined}
        />
        {isLoading ? <Centered />
          : error ? (
            <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-6 text-center">
              <WarningIcon className="mx-auto mb-2 h-6 w-6 text-destructive" />
              <div className="text-sm font-medium">Impossible de charger les collaborateurs</div>
              <div className="mt-1 text-xs text-muted-foreground">{error instanceof Error ? error.message : "Erreur inconnue"}</div>
            </div>
          )
          : (agents ?? []).length === 0 && (publicAgents ?? []).length === 0 && embedded.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border p-10 text-center">
              <RobotIcon className="mx-auto mb-2 h-7 w-7 text-muted-foreground/60" />
              <div className="text-sm font-medium">Aucun collaborateur dans ce service</div>
              <div className="mt-1 text-xs text-muted-foreground">Créez-en un ou partez d'un template.</div>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" className="rounded-md" onClick={() => navigate(`${sbase}/agents/new`)}>
                  <PlusIcon className="mr-1.5 h-3.5 w-3.5" /> Collaborateur interne
                </Button>
                <Button size="sm" variant="outline" className="rounded-md" onClick={() => navigate(`${sbase}/agents/new?type=public`)}>
                  <GlobeIcon className="mr-1.5 h-3.5 w-3.5" /> Collaborateur public
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-12">
              {/* Folders first: with a dozen agents a flat grid stops being
                  readable. "Unfiled" only appears when something is unfiled. */}
              {/* Les dossiers remplis d'abord ; un dossier vide tient en une ligne. */}
              {[...(folders ?? [])]
                .sort((x, y) => Number((agents ?? []).some((a) => a.folder_id === y.id)) - Number((agents ?? []).some((a) => a.folder_id === x.id)))
                .map((f) => (
                <AgentGallery
                  key={f.id}
                  title={f.name}
                  dot={f.color}
                  agents={(agents ?? []).filter((a) => a.folder_id === f.id)}
                  counts={countMap} countsLoaded={!!counts}
                  activity={activity}
                  waitingByAgent={waitingByAgent}
                  folders={folders ?? []}
                  toolkits={toolkits}
                  connStatus={connStatus}
                  onOpen={(id) => navigate(`${sbase}/agent/${id}`)}
                  onMove={move}
                  onEditFolder={() => setEditing(f)}
                  emptyHint="Vide. Rangez-y un collaborateur depuis le menu ⋯ de sa carte."
                />
              ))}
              {unfiled.length > 0 && (
                <AgentGallery
                  title={(folders ?? []).length > 0 ? "Sans dossier" : "All"}
                  agents={unfiled}
                  counts={countMap} countsLoaded={!!counts}
                  activity={activity}
                  waitingByAgent={waitingByAgent}
                  folders={folders ?? []}
                  toolkits={toolkits}
                  connStatus={connStatus}
                  onOpen={(id) => navigate(`${sbase}/agent/${id}`)}
                  onMove={move}
                />
              )}
              {(publicAgents ?? []).length > 0 && (
                <PublicAgentGallery
                  agents={publicAgents ?? []}
                  dashboardId={dashboardId}
                  onOpen={(id) => navigate(`${sbase}/public/${id}`)}
                />
              )}
              {embedded.length > 0 && (
                <AgentGallery
                  title="Agents embarqués"
                  agents={embedded}
                  counts={countMap} countsLoaded={!!counts}
                  activity={activity}
                  waitingByAgent={waitingByAgent}
                  folders={[]}
                  toolkits={toolkits}
                  connStatus={connStatus}
                  onOpen={(id) => navigate(`${sbase}/embedded?a=${id}`)}
                  onMove={move}
                />
              )}
            </div>
          )}
      </div>
    </div>
  );
}

// A titled gallery of catalogue cards — the agent's identity on its own plate,
// then its name, tool/skill counts, model + runtime pills and its created date.
function AgentGallery({ title, dot, agents, counts, countsLoaded = false, activity, waitingByAgent, folders, toolkits, connStatus, onOpen, onMove, onEditFolder, emptyHint }: {
  title: string;
  /** Tailwind bg class of the folder's colour dot, when this is a folder. */
  dot?: string;
  agents: DashboardAgent[];
  /** agentId → { tools, skills, work, pools }, fetched once for the whole roster. */
  counts: Map<string, { tools: number; skills: number; work: number; pools: number; slugs: string[] }>;
  /** Les comptes sont arrivés : avant, l'absence de lot ne veut rien dire. */
  countsLoaded?: boolean;
  /** agentId → what it did this week, fetched once for the whole roster. */
  activity: Map<string, RosterActivity> | undefined;
  /** agentId → approvals + questions waiting for a human. */
  waitingByAgent: Map<string, number>;
  /** Composio catalogue + connection status, to draw the app logos. */
  toolkits: ComposioToolkit[] | undefined;
  connStatus: Map<string, string> | undefined;
  folders: AgentFolder[];
  onOpen: (id: string) => void;
  onMove: (agentId: string, folderId: string | null) => void;
  onEditFolder?: () => void;
  emptyHint?: string;
}) {
  return (
    <section>
      <h2 className={cn("flex items-center gap-2 font-semibold tracking-tight", agents.length === 0 ? "mb-1 text-[15px]" : "mb-5 text-[19px]")}>
        {dot && <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", dot)} />}
        {title}
        <span className="text-[15px] font-normal text-muted-foreground">{agents.length}</span>
        {onEditFolder ? (
          <button onClick={onEditFolder} title="Renommer le dossier" className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <PencilSimpleIcon className="h-3.5 w-3.5" />
          </button>
        ) : <CaretRightIcon className="h-4 w-4 text-muted-foreground" />}
      </h2>
      {agents.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyHint ?? "Vide."}</p>
      ) : (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {agents.map((a) => {
          const c = counts.get(a.id);
          const act = activity?.get(a.id);
          const status = rosterStatus(act, waitingByAgent.get(a.id) ?? 0, !!activity);
          const finished = (act?.ok ?? 0) + (act?.failed ?? 0);
          return (
            <CatalogCard
              key={a.id}
              variant="wide"
              description={a.description}
              className={cn(a.studio && "studio-border")}
              onClick={() => onOpen(a.id)}
              action={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      title="Déplacer"
                      // La carte est noire dans les deux thèmes : le bouton
                      // aussi, sinon il ferait une pastille blanche en clair.
                      className="rounded-full border border-white/10 bg-black/60 p-1.5 text-white/70 backdrop-blur transition-colors hover:bg-white/10 hover:text-white"
                    >
                      <DotsThreeIcon className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="rounded-xl">
                    <DropdownMenuLabel className="text-[10px] uppercase text-muted-foreground">Déplacer vers</DropdownMenuLabel>
                    {folders.map((f) => (
                      <DropdownMenuItem key={f.id} disabled={a.folder_id === f.id} onSelect={() => onMove(a.id, f.id)}>
                        <span className={cn("mr-2 h-2.5 w-2.5 rounded-full", f.color)} /> {f.name}
                      </DropdownMenuItem>
                    ))}
                    {a.folder_id && (
                      <DropdownMenuItem onSelect={() => onMove(a.id, null)}>Retirer du dossier</DropdownMenuItem>
                    )}
                    {folders.length === 0 && (
                      <DropdownMenuItem disabled>Aucun dossier</DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              }
              glyph={
                <AgentIdentity
                  style={a.avatar_style} url={a.avatar_url} seed={a.name} size={100} rounded="rounded-3xl"
                  state={act?.live ? "working" : "default"}
                />
              }
              name={a.name}
              status={status}
              tools={c?.tools ?? null}
              extras={c?.skills ?? null}
              tools_needed={resolveNeeds(c?.slugs ?? [], toolkits, connStatus)}
              // Model and runtime moved to the configuration page: they describe
              // how the collaborator was built, not how it is doing. The load
              // stays — it changes day to day and calls for a decision.
              badges={[
                // Rien à sa disposition : on le voit avant de lui confier du travail.
                ...(countsLoaded && !(c?.pools)
                  ? [{
                    label: "outils de base",
                    tone: "warn" as const,
                    title: "Aucun lot de ressources : ce collaborateur n'a que les outils de base. Donnez-lui un lot dans Ressources › Lots.",
                  }]
                  : []),
                ...(c?.work
                  ? [{
                    label: `${c.work} mission${c.work > 1 ? "s" : ""}`,
                    tone: "auth" as const,
                    title: "Travail assigné dans le suivi",
                  }]
                  : []),
                // The default level says nothing; any other one changes what
                // the collaborator does without asking, so it shows.
                ...(a.autonomy_level && a.autonomy_level !== "assisted"
                  ? [{
                    label: AUTONOMY_META[a.autonomy_level].short,
                    tone: a.autonomy_level === "autonomous" ? "key" as const : "auth" as const,
                    title: `Autonomie : ${AUTONOMY_META[a.autonomy_level].label}`,
                  }]
                  : []),
              ]}
              // No shield here: internal_agents has no requires_approval column,
              // so there is nothing real to show (templates carry their autonomy).
              meta={finished >= 3 ? `${Math.round(((act?.ok ?? 0) / finished) * 100)} % réussite` : undefined}
            />
          );
        })}
      </div>
      )}
    </section>
  );
}

// The service's customer-facing agents. Their numbers are knowledge sources
// and conversations held (not tools/skills), so they get their own gallery
// rather than being squeezed into the internal cards' vocabulary.
function PublicAgentGallery({ agents, dashboardId, onOpen }: {
  agents: DashboardPublicAgent[];
  dashboardId: string;
  onOpen: (id: string) => void;
}) {
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const ids = agents.map((a) => a.id);
  const { data: counts } = useQuery({
    queryKey: ["sd_public_agent_counts", ids.join(",")],
    enabled: ids.length > 0,
    queryFn: async () => {
      const out: Record<string, { sources: number; convos: number }> = {};
      await Promise.all(agents.map(async (a) => {
        const [s, c] = await Promise.all([
          supabase.from("rag_sources").select("id", { count: "exact", head: true }).eq("agent_id", a.id),
          supabase.from("rag_conversations").select("id", { count: "exact", head: true }).eq("agent_id", a.id),
        ]);
        out[a.id] = { sources: s.count ?? 0, convos: c.count ?? 0 };
      }));
      return out;
    },
  });

  // Deleting cascades to its sources, chunks and conversations (0016 FKs), so
  // it is confirmed by name rather than by a bare "are you sure".
  async function remove(a: DashboardPublicAgent) {
    if (!(await confirm(`Supprimer l'agent public « ${a.name} » ? Sa base de connaissances et ses conversations partent avec lui.`))) return;
    await supabase.from("rag_agents").delete().eq("id", a.id);
    queryClient.invalidateQueries({ queryKey: ["sd_public_agents", dashboardId] });
    queryClient.invalidateQueries({ queryKey: ["sd_panel_public_agents", dashboardId] });
  }

  return (
    <section>
      <h2 className="mb-5 flex items-center gap-2 text-[19px] font-semibold tracking-tight">
        Collaborateurs publics
        <span className="text-[15px] font-normal text-muted-foreground">{agents.length}</span>
        <CaretRightIcon className="h-4 w-4 text-muted-foreground" />
      </h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {agents.map((a) => {
          const color = a.accent_color || "#001BB7";
          const c = counts?.[a.id];
          return (
            <CatalogCard
              key={a.id}
              onClick={() => onOpen(a.id)}
              action={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      title="Actions"
                      className="rounded-lg border border-border/70 bg-background/90 p-1 text-muted-foreground backdrop-blur transition-colors hover:text-foreground"
                    >
                      <DotsThreeIcon className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="rounded-xl">
                    <DropdownMenuItem destructive onSelect={() => remove(a)}>
                      <TrashIcon className="mr-2 h-4 w-4" /> Supprimer
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              }
              glyph={
                // The plate sits on the card stage, which is near-black in both
                // themes — so the glyph has to be light in both. The agent
                // colour moves to the plate; a theme token here would go
                // dark-on-dark in light mode.
                <span
                  className="flex h-14 w-14 items-center justify-center rounded-xl ring-1 ring-white/10"
                  style={{ background: `${color}40` }}
                >
                  <GlobeIcon weight="duotone" className="h-7 w-7 text-white/85" />
                </span>
              }
              name={a.name}
              tools={c?.sources ?? null}
              extras={c?.convos ?? null}
              badges={[
                { label: "public", tone: "auth", title: "Collaborateur public, face client" },
                { label: a.enabled ? "live" : "disabled", tone: "key", title: "État de publication" },
              ]}
              meta={new Date(a.created_at).toISOString().slice(0, 10)}
            />
          );
        })}
      </div>
    </section>
  );
}

// Create / rename / delete a folder. Deleting keeps its agents — they simply
// become unfiled (the FK is `on delete set null`).
function FolderDialog({ open, folder, onClose, onSave, onDelete }: {
  open: boolean;
  folder: AgentFolder | null;
  onClose: () => void;
  onSave: (name: string, color: string) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [color, setColor] = useState(FOLDER_COLORS[0]);
  const [busy, setBusy] = useState(false);

  useMemo(() => {
    setName(folder?.name ?? "");
    setColor(folder?.color ?? FOLDER_COLORS[0]);
  }, [folder?.id, open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (!name.trim() || busy) return;
    setBusy(true);
    try { await onSave(name, color); onClose(); } finally { setBusy(false); }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>{folder ? "Renommer le dossier" : "Nouveau dossier"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder="ex. Sécurité, Contenu, Support…" />
          <div className="flex flex-wrap gap-1.5">
            {FOLDER_COLORS.map((c) => (
              <button
                key={c} type="button" onClick={() => setColor(c)}
                className={cn("h-6 w-6 rounded-full transition-all", c, color === c && "ring-2 ring-foreground ring-offset-2 ring-offset-background")}
              />
            ))}
          </div>
          <div className="flex items-center justify-end gap-2">
            {onDelete && (
              <Button
                variant="ghost" className="mr-auto text-destructive hover:text-destructive"
                onClick={async () => {
                  if (!(await confirm("Supprimer ce dossier ? Ses collaborateurs ne sont pas supprimés, ils sortent du dossier."))) return;
                  setBusy(true);
                  try { await onDelete(); onClose(); } finally { setBusy(false); }
                }}
              >
                <TrashIcon className="mr-1.5 h-3.5 w-3.5" /> Supprimer
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
            <Button onClick={save} disabled={busy || !name.trim()}>
              {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Enregistrer
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Agent detail, rendered INSIDE the dashboard ───────────────────────────────
// Clicking an agent card lands on its CHAT, which owns the whole area — nothing
// else shares this page. Configuration is a page of its own (AgentConfigInDashboard,
// …/agent-config/:id), reached from the gear here: the forms are a different kind
// of work from talking to the agent, and they need the room to breathe.
// This is the ONE dashboard-embedded entry point that gets this layout — the
// standalone AI Workforce page (/agent/internal/:id) keeps its full original tab
// set (Workspace/Collaboration/Channels + hubs) untouched.
// Five tabs, down from nine. The four that left were either not configuration
// (the Missions board — it belongs to the dashboard, not to a settings page —
// and Analytics) or a second door onto the same subject (MCP is a tool provider,
// so it lives with the tools; Memory is now a section of Général).
type AgentDetailTab = "settings" | "avatar" | "instructions" | "connectors" | "automations" | "autonomy";

// The leaf components behind these (SettingsTab, SkillsTab, …) are the exact
// same ones the standalone page uses — reused directly instead of through the
// Customize/Missions hub wrappers, so no nested sub-tab bar duplicates this
// page's own tab strip.
const AGENT_DETAIL_TABS: { key: AgentDetailTab; label: string; icon: any }[] = [
  { key: "settings", label: "Général", icon: GearSixIcon },
  // The avatar studio, out of the general form: the agent's face deserves a page.
  { key: "avatar", label: "Avatar", icon: SmileyIcon },
  { key: "instructions", label: "Fichiers", icon: FileTextIcon },
  { key: "connectors", label: "Ressources", icon: PlugsConnectedIcon },
  { key: "automations", label: "Automatisations", icon: FlowArrowIcon },
  { key: "autonomy", label: "Autonomie", icon: ShieldCheckIcon },
];

// Links written when this page had nine tabs (?t=missions, ?t=mcp, …) — each old
// slug resolves onto the tab that absorbed it, with the settings sub-section to
// open where there is one, so no bookmark lands on a tab that no longer exists.
const LEGACY_AGENT_TABS: Record<string, { tab: AgentDetailTab; section?: string }> = {
  missions: { tab: "settings" },
  mcp: { tab: "connectors" },
  tools: { tab: "connectors" },
  // Les compétences se donnent par les pools, comme le reste (0310).
  skills: { tab: "connectors" },
  memory: { tab: "settings", section: "memory" },
  analytics: { tab: "settings", section: "usage" },
};

function resolveAgentTab(raw: string | null): { tab: AgentDetailTab; section?: string } | null {
  if (!raw) return null;
  if (AGENT_DETAIL_TABS.some((t) => t.key === raw)) return { tab: raw as AgentDetailTab };
  return LEGACY_AGENT_TABS[raw] ?? null;
}

function useDashboardAgent(agentId: string) {
  return useQuery({
    queryKey: ["sd_agent_full", agentId],
    queryFn: async () => {
      const { data } = await supabase.from("internal_agents").select("*").eq("id", agentId).maybeSingle();
      return data as InternalAgent | null;
    },
  });
}

/**
 * La page d'un collaborateur : son tableau de bord par défaut (ce qu'ouvre une
 * carte), son chat sur `?view=chat` ou sur un lien vers une conversation
 * (`?c=`). Les anciens liens `?t=…` passent par le chat, qui les redirige
 * vers la configuration.
 */
export function AgentDetailInDashboard({ dashboardId, agentId }: { dashboardId: string; agentId: string }) {
  const [params] = useSearchParams();
  const { workspaceSlug, projectSlug } = useParams();
  const { workspaceId, projectId } = useCurrentContext();
  const { data: agent } = useDashboardAgent(agentId);
  if (params.get("view") === "dashboards") {
    if (!workspaceId || !projectId) return null;
    return (
      <DashboardsPage serviceId={dashboardId} workspaceId={workspaceId} projectId={projectId}
        sbase={`/app/${workspaceSlug}/${projectSlug}/service/${dashboardId}`}
        agent={agent ? { id: agent.id, name: agent.name } : { id: agentId, name: "cet agent" }} />
    );
  }
  const chat = params.get("view") === "chat" || params.has("c") || params.has("t");
  return chat
    ? <AgentChatInDashboard dashboardId={dashboardId} agentId={agentId} />
    : <AgentHome dashboardId={dashboardId} agentId={agentId} />;
}

function AgentChatInDashboard({ dashboardId, agentId }: { dashboardId: string; agentId: string }) {
  const { workspaceSlug, projectSlug } = useParams();
  const { workspaceId, projectId } = useCurrentContext();
  const navigate = useNavigate();
  const assistant = useAssistant();
  const [params] = useSearchParams();
  const sbase = `/app/${workspaceSlug}/${projectSlug}/service/${dashboardId}`;
  const { data: agent, isLoading } = useDashboardAgent(agentId);
  // Beside the conversation: what it is working on (Tasks), how well it does
  // its job (Évaluation), and what it produced — a deliverable or a document
  // opened from the conversation reads beside it instead of leaving the page.
  // The panel remembers the last tab this viewer left open (or closed); a
  // first visit opens Tasks. The old "test" / "terminal" values fall back to
  // Tasks.
  type Side = "tasks" | "evaluation" | "artifact";
  const [side, setSideState] = useState<Side | null>(() => {
    try {
      const v = localStorage.getItem("sd_agent_side");
      return v === "none" ? null : v === "evaluation" ? v : "tasks";
    } catch { return "tasks"; }
  });
  const setSide = (next: Side | null | ((s: Side | null) => Side | null)) => setSideState((prev) => {
    const v = typeof next === "function" ? next(prev) : next;
    // A deliverable is opened on purpose, never restored on the next visit.
    try { if (v !== "artifact") localStorage.setItem("sd_agent_side", v ?? "none"); } catch { /* storage blocked */ }
    return v;
  });
  const [artifact, setArtifact] = useState<ArtifactOpenTarget | null>(null);
  const [convoId, setConvoId] = useState<string | null>(null);
  const { width, startResize } = useResizableWidth("sd_agent_panel_width", 400, 300, 900);
  // Dans le tableau de service, le panneau de droite est celui de l'ÉTABLI
  // (barre du haut) : tâches, évaluation, livrables et réglages s'y ouvrent.
  // Hors de lui, la page garde son propre panneau, comme avant.
  const wb = useWorkbench();
  useEffect(() => { wb?.setConversationId(convoId); }, [wb?.setConversationId, convoId]);
  useEffect(() => { rememberAgentView(agentId, "chat"); }, [agentId]);

  // `?ask=` : une question posée depuis une autre page (un composant de
  // dashboard). Envoyée une fois, puis retirée de l'adresse pour qu'un
  // rechargement ne la renvoie pas.
  const ask = params.get("ask");
  const [askRequest] = useState(() => (ask ? { id: `ask-${Date.now()}`, text: ask } : null));
  useEffect(() => {
    if (!ask) return;
    const next = new URLSearchParams(params);
    next.delete("ask");
    navigate({ search: next.toString() }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Links written when the config lived here (…/agent/:id?t=skills) land on the
  // configuration page instead of silently showing the chat.
  const legacyTab = params.get("t");
  useEffect(() => {
    const target = resolveAgentTab(legacyTab);
    if (!target) return;
    navigate(
      `${sbase}/agent-config/${agentId}?t=${target.tab}${target.section ? `&s=${target.section}` : ""}`,
      { replace: true },
    );
  }, [legacyTab, agentId, sbase, navigate]);

  return (
    <div className="sd-collaborateur-canvas relative flex h-full min-h-0">
      {/* No solid header — the agent identity (left) and the config entry
          (right) float over the chat via ChatTab's top row. */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {isLoading || !agent ? (
          <div className="flex flex-1 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <ChatTab
            agent={agent}
            workspaceId={workspaceId}
            projectId={projectId}
            onConversationChange={setConvoId}
            sendRequest={askRequest}
            onOpenInPanel={(t) => {
              if (wb) { wb.openArtifact(t); return; }
              setArtifact(t); setSide("artifact");
            }}
            headerLeading={wb ? undefined : (
              <div className="flex h-9 items-center gap-2 rounded-full border border-border/60 bg-background/70 px-2.5 shadow-sm backdrop-blur">
                <button onClick={() => navigate(`${sbase}/agent/${agentId}`)} className="rounded-full p-0.5 text-muted-foreground hover:text-foreground" title="Tableau de bord du collaborateur"><ArrowLeftIcon className="h-3.5 w-3.5" /></button>
                <AgentIdentity style={agent.avatar_style ?? "orb"} url={agent.avatar_url} seed={agent.name} size={22} rounded="rounded-full" />
                <span className="max-w-[160px] truncate text-xs font-semibold leading-tight">{agent.name}</span>
              </div>
            )}
            headerTrailing={wb ? (
              // L'agent est déjà nommé dans son onglet, et ses panneaux ont leur
              // en-tête dans la barre du haut : il ne reste ici que l'assistant
              // de configuration, qui n'a pas d'autre porte.
              <div className="flex h-9 items-center gap-0.5 rounded-full border border-border/60 bg-background/70 px-1 shadow-sm backdrop-blur">
                <button
                  onClick={() => navigate(`${sbase}/agent/${agent.id}`)}
                  title="Tableau de bord du collaborateur"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <SquaresFourIcon className="h-4 w-4" />
                </button>
                <button
                  onClick={() => assistant.ask({ agent: { id: agent.id, name: agent.name } })}
                  title="Configurer avec l'assistant"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <SparkleIcon weight="duotone" className="h-4 w-4" />
                </button>
                <button
                  onClick={() => wb.openTab("agent-settings")}
                  title="Réglages de l'agent"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <GearSixIcon className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="flex h-9 items-center gap-0.5 rounded-full border border-border/60 bg-background/70 px-1 shadow-sm backdrop-blur">
                {/* What it is working on, live. */}
                <SidePanelToggle
                  icon={ListChecksIcon} title="Tâches du collaborateur"
                  active={side === "tasks"} onClick={() => setSide((s) => (s === "tasks" ? null : "tasks"))}
                />
                {/* How well it does its job. */}
                <SidePanelToggle
                  icon={ChartBarIcon} title="Évaluation du collaborateur"
                  active={side === "evaluation"} onClick={() => setSide((s) => (s === "evaluation" ? null : "evaluation"))}
                />
                {/* Conversational configuration: opens the assistant on this
                    agent's setup cards. The gear next to it is the manual path
                    — the configuration page and its forms. */}
                <button
                  onClick={() => assistant.ask({ agent: { id: agent.id, name: agent.name } })}
                  title="Configurer avec l'assistant"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <SparkleIcon weight="duotone" className="h-4 w-4" />
                </button>
                <button
                  onClick={() => navigate(`${sbase}/agent-config/${agent.id}`)}
                  title="Configuration du collaborateur"
                  className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <GearSixIcon className="h-4 w-4" />
                </button>
              </div>
            )}
          />
        )}
      </div>

      {/* Right zone: the agent's machine. Resizable, and it never covers the
          conversation — the two are watched together. Dans le tableau de
          service, c'est le panneau de l'établi qui tient ce rôle. */}
      {!wb && side && agent && (
        <aside className="relative hidden shrink-0 flex-col border-l border-border bg-card/40 lg:flex" style={{ width }}>
          <div
            onMouseDown={startResize}
            className="absolute left-0 top-0 z-20 h-full w-1.5 -translate-x-1/2 cursor-col-resize hover:bg-primary/40"
            title="Glisser pour redimensionner"
          />
          <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1.5">
            <SideTab active={side === "tasks"} onClick={() => setSide("tasks")} icon={ListChecksIcon} label="Tâches" />
            <SideTab active={side === "evaluation"} onClick={() => setSide("evaluation")} icon={ChartBarIcon} label="Évaluation" />
            {artifact && (
              <SideTab active={side === "artifact"} onClick={() => setSide("artifact")} icon={PackageIcon} label="Livrable" />
            )}
            <button
              onClick={() => setSide(null)} title="Fermer le panneau"
              className="ml-auto rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1">
            {side === "artifact" && artifact ? (
              <ArtifactViewer
                key={`${artifact.table}:${artifact.id ?? ""}`}
                target={artifact}
                onBack={() => { setArtifact(null); setSide("tasks"); }}
                dense
              />
            ) : side === "tasks" ? (
              <AgentTasksPanel agentId={agent.id} agentName={agent.name} sbase={sbase} activeConversationId={convoId} />
            ) : (
              <AgentEvaluationPanel
                agentId={agent.id}
                onOpenLearnings={() => navigate(`${sbase}/agent-config/${agent.id}?t=instructions`)}
              />
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

/** Round toggle in the chat's floating top row, lit while its panel is open. */
function SidePanelToggle({
  icon: Icon, title, active, onClick,
}: { icon: PhosphorIcon; title: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick} title={title}
      className={cn(
        "flex h-7 w-7 items-center justify-center rounded-full transition-colors",
        active
          ? "bg-primary/15 text-primary"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

function SideTab({
  active, onClick, icon: Icon, label,
}: { active: boolean; onClick: () => void; icon: PhosphorIcon; label: string }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12px] transition-colors",
        active ? "bg-sidebar-accent font-medium text-foreground" : "text-muted-foreground hover:bg-muted",
      )}
    >
      <Icon className="h-4 w-4" /> {label}
    </button>
  );
}

// ── Agent configuration — its own page ───────────────────────────────────────
// Everything you set up about an agent, in a page that owns the whole tab. No
// solid header: the identity (left), the tab bar (centre) and the assistant
// (right) FLOAT over the form, which runs full height behind them — the same
// language as the chat page next door. It used to be a floating side panel laid
// over the chat, a ~620px column that hid the conversation behind it.
export function AgentConfigInDashboard({ dashboardId, agentId }: { dashboardId: string; agentId: string }) {
  const { workspaceSlug, projectSlug } = useParams();
  const navigate = useNavigate();
  const assistant = useAssistant();
  const [params, setParams] = useSearchParams();
  const sbase = `/app/${workspaceSlug}/${projectSlug}/service/${dashboardId}`;
  const rawTab = params.get("t");
  const resolved = resolveAgentTab(rawTab);
  const tab = resolved?.tab ?? "settings";
  const [barHeight, setBarHeight] = useState(48);
  const { data: agent, isLoading } = useDashboardAgent(agentId);

  // A legacy slug (?t=memory, ?t=mcp…) is rewritten to its canonical tab — and to
  // the settings sub-section it became, which SettingsTab reads from ?s=.
  useEffect(() => {
    if (!rawTab || rawTab === tab) return;
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set("t", tab);
      if (resolved?.section) n.set("s", resolved.section);
      return n;
    }, { replace: true });
  }, [rawTab, tab, resolved?.section, setParams]);

  if (isLoading || !agent) {
    return <div className="flex h-full items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* Floating identity (left) + assistant (right). The tab bar sits between
          them, centred — five labelled tabs fit in that gap, which nine never
          did (they used to be icon-only for exactly that reason). */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-border/60 bg-background/70 px-2 py-1 shadow-sm backdrop-blur">
          <button
            onClick={() => navigate(`${sbase}/agent/${agent.id}`)}
            title="Retour à la conversation"
            className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeftIcon className="h-3.5 w-3.5" />
          </button>
          <AgentIdentity style={agent.avatar_style ?? "orb"} url={agent.avatar_url} seed={agent.name} size={20} rounded="rounded-full" />
          <span className="max-w-[160px] truncate text-xs font-semibold leading-tight">{agent.name}</span>
        </div>
        <button
          onClick={() => assistant.ask({ agent: { id: agent.id, name: agent.name } })}
          title="Configurer avec l'assistant"
          className="pointer-events-auto ml-auto flex h-8 w-8 items-center justify-center rounded-full border border-border/60 bg-background/70 text-muted-foreground shadow-sm backdrop-blur transition-colors hover:text-foreground"
        >
          <SparkleIcon weight="duotone" className="h-4 w-4" />
        </button>
      </div>

      <FloatingTabBar
        // Kept clear of the two floating pills it sits between (identity on the
        // left, assistant on the right) — past that width the bar wraps.
        className="max-w-[calc(100%-21rem)]"
        sections={AGENT_DETAIL_TABS}
        active={tab}
        onHeight={setBarHeight}
        onSelect={(k) => setParams((p) => {
          const n = new URLSearchParams(p);
          n.set("t", k);
          // A section pinned by a deep-link belongs to the tab that link opened.
          n.delete("s");
          return n;
        }, { replace: true })}
      />

      {/* The form scrolls under the floating bar, in a readable column rather
          than the full width of a wide screen. Its first row is offset by the
          bar's measured height — the bar wraps to two lines when narrow, so a
          fixed padding would either overlap it or leave a hole. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl px-6 pb-10" style={{ paddingTop: barHeight + 28 }}>
          {tab === "settings" && <SettingsTab agent={agent} embedded />}
          {tab === "avatar" && <AgentAvatarTab agent={agent} />}
          {tab === "instructions" && <InstructionsEditor agent={agent} />}
          {/* Tout ce que l'agent peut atteindre lui vient de ses pools (0310) :
              outils, applications, MCP, compétences, connaissances, collègues.
              Plus de bascules une par une ici. */}
          {tab === "connectors" && <AgentPoolsPanel agent={agent} dashboardId={dashboardId} />}
          {tab === "automations" && (
            // Events first: « when X happens » is what makes a collaborator act
            // on its own; the pre-coded automations below run on a clock.
            <div className="space-y-12">
              <AgentEventTriggers agent={agent} />
              <div className="mx-auto max-w-3xl border-t border-border/60" />
              <AgentGoals agent={agent} />
              <div className="mx-auto max-w-3xl border-t border-border/60" />
              <AgentAutomationsTab agent={agent} />
            </div>
          )}
          {tab === "autonomy" && <AgentAutonomyTab agent={agent} />}
        </div>
      </div>
    </div>
  );
}

// ── Schedules (scheduled missions) ────────────────────────────────────────────
// Full scheduling system: create / edit / pause-resume / run-now / delete
// recurring agent missions. A schedule is an internal_agent_missions row with a
// cadence (hourly/daily/weekly/monthly) + UTC alignment (schedule_minute/hour/
// dow/dom); the internal-agent-scheduler fires it and advances next_run_at.
interface ScheduleRow {
  id: string; agent_id: string; title: string; brief: string | null;
  schedule: Cadence | null; schedule_minute: number | null; schedule_hour: number | null;
  schedule_dow: number | null; schedule_dom: number | null;
  status: string; next_run_at: string | null; last_run_at: string | null; board_column: string | null;
}

const CADENCE_META: Record<Cadence, { short: string; label: string; desc: string; icon: PhosphorIcon }> = {
  hourly: { short: "Horaire", label: "Toutes les heures", desc: "À chaque heure, à la minute choisie", icon: ArrowsClockwiseIcon },
  daily: { short: "Jour", label: "Chaque jour", desc: "Une fois par jour à l'heure choisie", icon: ClockCountdownIcon },
  weekly: { short: "Semaine", label: "Chaque semaine", desc: "Un jour précis de la semaine", icon: CalendarBlankIcon },
  monthly: { short: "Mois", label: "Chaque mois", desc: "Un jour précis du mois", icon: CalendarCheckIcon },
};
const DOW_LABELS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const pad2 = (n: number) => String(n).padStart(2, "0");

// Compact relative distance ("dans 3 h", "il y a 2 j") from an ISO instant.
function relTime(iso: string | null): string {
  if (!iso) return "—";
  const delta = new Date(iso).getTime() - Date.now();
  const past = delta < 0;
  const mins = Math.round(Math.abs(delta) / 60000);
  const wrap = (v: string) => (past ? `il y a ${v}` : `dans ${v}`);
  if (mins < 1) return past ? "à l'instant" : "imminent";
  if (mins < 60) return wrap(`${mins} min`);
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return wrap(`${hrs} h`);
  const days = Math.round(hrs / 24);
  if (days < 30) return wrap(`${days} j`);
  return wrap(`${Math.round(days / 30)} mois`);
}

// Human, local-time description derived from the concrete next_run_at instant.
function describeSchedule(m: ScheduleRow): string {
  const next = m.next_run_at ? new Date(m.next_run_at) : null;
  const hhmm = next ? `${pad2(next.getHours())}:${pad2(next.getMinutes())}` : "—";
  switch (m.schedule) {
    case "hourly": return `Toutes les heures à :${next ? pad2(next.getMinutes()) : "00"}`;
    case "daily": return `Chaque jour à ${hhmm}`;
    case "weekly": return `Chaque ${next ? DOW_LABELS[next.getDay()].toLowerCase() : "semaine"} à ${hhmm}`;
    case "monthly": return `Le ${next ? next.getDate() : 1} de chaque mois à ${hhmm}`;
    default: return "—";
  }
}

function selectionFromRow(m: ScheduleRow): Cadenced {
  const next = m.next_run_at ? new Date(m.next_run_at) : new Date();
  return {
    cadence: (m.schedule ?? "daily") as Cadence,
    minute: next.getMinutes(),
    hour: next.getHours(),
    dow: next.getDay(),
    dom: Math.min(next.getDate(), 28),
  };
}

export function SchedulesTab({ dashboardId, workspaceId, projectId }: {
  dashboardId: string; workspaceId: string; projectId: string;
}) {
  const confirm = useConfirm();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { data: agents } = useDashboardAgents(dashboardId);
  const agentIds = (agents ?? []).map((a) => a.id);
  const agentById = new Map((agents ?? []).map((a) => [a.id, a]));
  const [editing, setEditing] = useState<ScheduleRow | "new" | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);

  const { data: missions, isLoading } = useQuery({
    queryKey: ["sd_schedules", dashboardId, agentIds.join(",")],
    enabled: agentIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase.from("internal_agent_missions")
        .select("id, agent_id, title, brief, schedule, schedule_minute, schedule_hour, schedule_dow, schedule_dom, status, next_run_at, last_run_at, board_column")
        .in("agent_id", agentIds)
        .not("schedule", "is", null).order("next_run_at", { ascending: true }).limit(100);
      return (data ?? []) as ScheduleRow[];
    },
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["sd_schedules", dashboardId] });

  async function toggleStatus(m: ScheduleRow) {
    const next = m.status === "active" ? "draft" : "active";
    await supabase.from("internal_agent_missions")
      .update({ status: next, next_run_at: next === "active" && !m.next_run_at ? new Date().toISOString() : m.next_run_at })
      .eq("id", m.id);
    invalidate();
  }
  async function remove(m: ScheduleRow) {
    if (!(await confirm(`Supprimer la planification « ${m.title} » ?`))) return;
    await supabase.from("internal_agent_missions").delete().eq("id", m.id);
    invalidate();
  }
  async function runNow(m: ScheduleRow) {
    setRunningId(m.id);
    try {
      const { data } = await supabase.from("internal_agent_runs")
        .insert({ mission_id: m.id, agent_id: m.agent_id, workspace_id: workspaceId, project_id: projectId, status: "queued", triggered_by: user?.id ?? null })
        .select("id").single();
      if (data) { try { await callEdge("internal-agent-run", { agent_id: m.agent_id, mode: "mission", run_id: data.id }); } catch { /* scheduler rescues */ } }
    } finally { setRunningId(null); }
  }

  if (agentIds.length === 0)
    return <div className="p-6"><Empty icon={CalendarDotsIcon} title="Aucun collaborateur dans ce service" hint="Ajoutez d'abord un collaborateur pour lui planifier des tâches récurrentes." /></div>;

  const rows = missions ?? [];
  const activeCount = rows.filter((m) => m.status === "active").length;
  const pausedCount = rows.length - activeCount;
  const nextUp = rows.filter((m) => m.status === "active" && m.next_run_at).sort((a, b) => (a.next_run_at! < b.next_run_at! ? -1 : 1))[0]?.next_run_at ?? null;

  return (
    <div className={cn(PAGE_PAD, "space-y-5")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className={cn(PAGE_TITLE, "flex items-center gap-2")}><ClockCountdownIcon className="h-5 w-5 text-amber-500" /> Planifications</h1>
          <p className={cn(PAGE_SUB, "max-w-xl")}>Faites tourner des missions d'collaborateurs automatiquement, à la cadence de votre choix, rapports récurrents, veilles, nettoyages… Le collaborateur exécute la mission et livre ses résultats.</p>
        </div>
        <Button onClick={() => setEditing("new")}><PlusIcon className="mr-1.5 h-4 w-4" /> Nouvelle planification</Button>
      </div>

      {/* Stat strip */}
      <StatisticsCard7
        cards={[
          {
            key: "active",
            title: "Actives",
            subtitle: "Se déclenchent à leur cadence",
            value: String(activeCount),
            valueClassName: activeCount > 0 ? "text-emerald-600 dark:text-emerald-400" : undefined,
            badge: rows.length > 0
              ? { text: `${Math.round((activeCount / rows.length) * 100)}%`, icon: PlayIcon, tone: activeCount > 0 ? "positive" : "neutral" }
              : undefined,
            subtext: (
              <span className="text-muted-foreground">
                sur {rows.length} planification{rows.length > 1 ? "s" : ""}
              </span>
            ),
          },
          {
            key: "paused",
            title: "En pause",
            subtitle: "Ne se déclencheront plus",
            value: String(pausedCount),
            badge: pausedCount > 0 ? { text: "à relancer", icon: PauseIcon, tone: "neutral" } : undefined,
            subtext: (
              <span className="text-muted-foreground">
                {pausedCount === 0 ? "tout tourne" : "reprise manuelle"}
              </span>
            ),
          },
          {
            key: "next",
            title: "Prochaine exécution",
            subtitle: nextUp ? "Échéance la plus proche" : "Aucune échéance",
            value: nextUp ? relTime(nextUp) : "—",
            valueClassName: nextUp ? "text-amber-600 dark:text-amber-400" : undefined,
            badge: nextUp ? { text: "planifiée", icon: TimerIcon, tone: "info" } : undefined,
            subtext: <span className="text-muted-foreground">{nextUp ? fmt(nextUp) : "Créez une planification"}</span>,
          },
        ]}
      />

      {isLoading ? <Centered /> : rows.length === 0 ? (
        <Empty icon={CalendarDotsIcon} title="Aucune tâche planifiée" hint="Créez une planification pour qu'un collaborateur exécute une mission à intervalle régulier." />
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {rows.map((m) => {
            const agent = agentById.get(m.agent_id);
            const paused = m.status !== "active";
            const missionOff = agent && !agent.mission_enabled;
            const CIcon = m.schedule ? CADENCE_META[m.schedule].icon : ClockCountdownIcon;
            return (
              <div key={m.id} className={cn("group flex flex-col rounded-2xl border border-border bg-card p-4 shadow-sm transition-shadow hover:shadow-md", paused && "opacity-75")}>
                <div className="flex items-start gap-3">
                  <span className={cn("mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl", paused ? "bg-muted text-muted-foreground" : "bg-amber-500/10 text-amber-500")}>
                    <CIcon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold">{m.title}</span>
                      <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium", paused ? "bg-muted text-muted-foreground" : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")}>
                        {paused ? "En pause" : "Actif"}
                      </span>
                    </div>
                    {m.brief && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{m.brief}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {agent && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 py-0.5 pl-0.5 pr-2 text-[11px] text-foreground">
                          <AgentIdentity style={agent.avatar_style} url={agent.avatar_url} seed={agent.name} size={16} rounded="rounded-full" lightOrb /> {agent.name}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
                        <CIcon className="h-3 w-3" /> {describeSchedule(m)}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconBtn title="Exécuter maintenant" onClick={() => runNow(m)} disabled={runningId === m.id}>
                      {runningId === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayIcon className="h-4 w-4" />}
                    </IconBtn>
                    <IconBtn title={paused ? "Reprendre" : "Mettre en pause"} onClick={() => toggleStatus(m)}>
                      {paused ? <PlayIcon className="h-4 w-4" /> : <PauseIcon className="h-4 w-4" />}
                    </IconBtn>
                    <IconBtn title="Modifier" onClick={() => setEditing(m)}><PencilSimpleIcon className="h-4 w-4" /></IconBtn>
                    <IconBtn title="Supprimer" onClick={() => remove(m)} danger><TrashIcon className="h-4 w-4" /></IconBtn>
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-4 border-t border-border/60 pt-2.5 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <TimerIcon className="h-3 w-3 text-amber-500" />
                    Prochain : <span className="font-medium text-foreground">{paused ? "en pause" : relTime(m.next_run_at)}</span>
                    {!paused && m.next_run_at && <span className="text-muted-foreground/70">· {fmt(m.next_run_at)}</span>}
                  </span>
                  {m.last_run_at && <span className="hidden sm:inline">Dernier : {relTime(m.last_run_at)}</span>}
                </div>

                {missionOff && (
                  <div className="mt-2 inline-flex items-center gap-1 self-start rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                    <WarningIcon className="h-3 w-3" /> Missions désactivées sur ce collaborateur, activez-les dans ses réglages.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editing && (
        <ScheduleEditor
          key={editing === "new" ? "new" : editing.id}
          existing={editing === "new" ? null : editing}
          agents={agents ?? []}
          workspaceId={workspaceId}
          projectId={projectId}
          onClose={() => setEditing(null)}
          onSaved={() => { invalidate(); setEditing(null); }}
        />
      )}
    </div>
  );
}

function IconBtn({ title, onClick, disabled, danger, children }: {
  title: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: ReactNode;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cn("rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50",
        danger ? "hover:text-destructive" : "hover:text-foreground")}
    >
      {children}
    </button>
  );
}

type EditorAgent = { id: string; name: string; avatar_url: string | null; avatar_style: "avatar" | "orb" | null; mission_enabled: boolean };

function ScheduleEditor({ existing, agents, workspaceId, projectId, onClose, onSaved }: {
  existing: ScheduleRow | null;
  agents: EditorAgent[];
  workspaceId: string; projectId: string;
  onClose: () => void; onSaved: () => void;
}) {
  const { user } = useAuth();
  const init: Cadenced = existing ? selectionFromRow(existing) : { cadence: "daily", minute: 0, hour: 9, dow: 1, dom: 1 };
  const [agentId, setAgentId] = useState(existing?.agent_id ?? agents[0]?.id ?? "");
  const [title, setTitle] = useState(existing?.title ?? "");
  const [brief, setBrief] = useState(existing?.brief ?? "");
  const [cadence, setCadence] = useState<Cadence>(init.cadence);
  const [minute, setMinute] = useState(init.minute);
  const [hour, setHour] = useState(init.hour);
  const [dow, setDow] = useState(init.dow);
  const [dom, setDom] = useState(init.dom);
  const [saving, setSaving] = useState(false);

  const sel: Cadenced = { cadence, minute, hour, dow, dom };
  const preview = firstOccurrenceLocal(sel);

  async function save() {
    if (!title.trim() || !agentId || saving) return;
    setSaving(true);
    try {
      const occ = firstOccurrenceLocal(sel);
      const align = toAlignment(sel, occ);
      const payload = {
        title: title.trim(),
        brief: brief.trim() || null,
        schedule: cadence,
        next_run_at: occ.toISOString(),
        ...align,
        updated_at: new Date().toISOString(),
      };
      if (existing) {
        await supabase.from("internal_agent_missions").update({ ...payload, agent_id: agentId, updated_by: user?.id ?? null }).eq("id", existing.id);
      } else {
        await supabase.from("internal_agent_missions").insert({
          ...payload,
          agent_id: agentId,
          workspace_id: workspaceId,
          project_id: projectId,
          status: "active",
          board_column: "todo",
          created_by: user?.id ?? null,
        });
      }
      onSaved();
    } finally { setSaving(false); }
  }

  const hours = Array.from({ length: 24 }, (_, i) => i);
  const minutes = [0, 5, 10, 15, 20, 30, 45];
  const doms = Array.from({ length: 28 }, (_, i) => i + 1);
  const selectedAgent = agents.find((a) => a.id === agentId);
  const recap = describeSchedule({ schedule: cadence, next_run_at: preview.toISOString() } as ScheduleRow);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500"><ClockCountdownIcon className="h-4 w-4" /></span>
            {existing ? "Modifier la planification" : "Nouvelle planification"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {/* What */}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Collaborateur chargé de la mission">
              <Select value={agentId} onValueChange={setAgentId}>
                <SelectTrigger><SelectValue placeholder="Choisir un collaborateur" /></SelectTrigger>
                <SelectContent>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <span className="flex items-center gap-2"><AgentIdentity style={a.avatar_style} url={a.avatar_url} seed={a.name} size={16} rounded="rounded-full" lightOrb /> {a.name}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Titre de la mission">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ex. Rapport quotidien des ventes" autoFocus />
            </Field>
          </div>
          {selectedAgent && !selectedAgent.mission_enabled && (
            <div className="-mt-1 flex items-center gap-1.5 rounded-md bg-amber-500/10 px-2 py-1 text-[11px] text-amber-600 dark:text-amber-400">
              <WarningIcon className="h-3 w-3" /> Les missions sont désactivées sur ce collaborateur, la planification ne se déclenchera pas tant qu'elles ne sont pas réactivées.
            </div>
          )}
          <Field label="Consigne (ce que le collaborateur doit faire à chaque exécution)">
            <Textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={3} placeholder="ex. Compile les ventes de la veille par canal, calcule l'évolution et publie un résumé…" />
          </Field>

          {/* Cadence cards */}
          <Field label="Fréquence">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(Object.keys(CADENCE_META) as Cadence[]).map((c) => {
                const meta = CADENCE_META[c];
                const active = cadence === c;
                return (
                  <button key={c} onClick={() => setCadence(c)}
                    className={cn("flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-colors",
                      active ? "border-primary/50 bg-primary/5 ring-1 ring-primary/20" : "border-border hover:border-primary/30 hover:bg-muted/40")}>
                    <span className={cn("flex h-7 w-7 items-center justify-center rounded-lg", active ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                      <meta.icon className="h-4 w-4" />
                    </span>
                    <span className={cn("text-xs font-medium", active ? "text-foreground" : "text-muted-foreground")}>{meta.short}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">{CADENCE_META[cadence].desc}.</p>
          </Field>

          {/* When */}
          <Field label="Quand (heure locale)">
            <div className="flex flex-wrap items-center gap-2">
              {cadence === "weekly" && (
                <Select value={String(dow)} onValueChange={(v) => setDow(Number(v))}>
                  <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{DOW_LABELS.map((d, i) => <SelectItem key={i} value={String(i)}>{d}</SelectItem>)}</SelectContent>
                </Select>
              )}
              {cadence === "monthly" && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Le</span>
                  <Select value={String(dom)} onValueChange={(v) => setDom(Number(v))}>
                    <SelectTrigger className="w-[80px]"><SelectValue /></SelectTrigger>
                    <SelectContent>{doms.map((d) => <SelectItem key={d} value={String(d)}>{d}</SelectItem>)}</SelectContent>
                  </Select>
                </span>
              )}
              {cadence !== "hourly" && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">à</span>
                  <Select value={String(hour)} onValueChange={(v) => setHour(Number(v))}>
                    <SelectTrigger className="w-[84px]"><SelectValue /></SelectTrigger>
                    <SelectContent>{hours.map((h) => <SelectItem key={h} value={String(h)}>{pad2(h)}h</SelectItem>)}</SelectContent>
                  </Select>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <span className="text-xs text-muted-foreground">{cadence === "hourly" ? "à la minute" : "min"}</span>
                <Select value={String(minute)} onValueChange={(v) => setMinute(Number(v))}>
                  <SelectTrigger className="w-[84px]"><SelectValue /></SelectTrigger>
                  <SelectContent>{minutes.map((mm) => <SelectItem key={mm} value={String(mm)}>:{pad2(mm)}</SelectItem>)}</SelectContent>
                </Select>
              </span>
            </div>
          </Field>

          {/* Recap */}
          <div className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-3">
            <TimerIcon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0 text-xs">
              <div className="font-medium text-foreground">{recap}</div>
              <div className="mt-0.5 text-muted-foreground">Première exécution {relTime(preview.toISOString())} · {preview.toLocaleString()}</div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
            <Button onClick={save} disabled={!title.trim() || !agentId || saving}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />} {existing ? "Enregistrer" : "Créer la planification"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

// ── Dashboard (the service's own statistics) ──────────────────────────────────
// Replaces the old Activity feed (2026-08-10): a flat list of the last 50 runs
// answered "what happened" but never "how is this service doing". The HQ
// cockpit is rendered here on THIS dashboard's agents only — same components,
// same derivations as AI Headquarters, scoped to the service. The activity feed
// survives inside its "Vue d'ensemble" tab.
// ── Workspace memory — what the agents have learned about the team (facts,
// preferences, learnings, context), workspace-wide. Replaces the old Activity tab.
interface MemoryRow { id: string; agent_id: string | null; kind: string; content: string; source: string; importance: number; is_pinned: boolean; created_at: string }

function useWorkspaceMemory(workspaceId: string, limit = 100) {
  return useQuery({
    queryKey: ["ws_memory", workspaceId, limit],
    enabled: !!workspaceId,
    queryFn: async () => {
      const { data } = await supabase.from("internal_agent_memories")
        .select("id, agent_id, kind, content, source, importance, is_pinned, created_at")
        .eq("workspace_id", workspaceId)
        .order("is_pinned", { ascending: false }).order("created_at", { ascending: false }).limit(limit);
      return (data ?? []) as MemoryRow[];
    },
  });
}

// Workspace memory + Assets merged into one tab, toggled by a floating top-left
// switcher. Memory renders as a point-graph (clusters by kind + similarity links).
export function WorkspaceMemoryTab({ workspaceId, dashboardId, projectId, view = "graph", part = null, onPart }: {
  workspaceId: string; dashboardId: string; projectId: string;
  /** Driven by the sidebar panel: graph | sources. */
  view?: string;
  /** Sources : null (éléments du service) ou "rag" (collections vectorisées). */
  part?: string | null;
  onPart?: (part: string | null) => void;
}) {
  const { data: agents } = useDashboardAgents(dashboardId);
  const { data: mems, isLoading } = useWorkspaceMemory(workspaceId);

  // The memory graph should hold EVERYTHING about the service — not only what
  // agents remembered, but the assets available (repos, links, files, people,
  // tools, notes) and the artifacts they produced. Fetch those and map them to
  // graph nodes with their own kind (colour + filter chip in the graph).
  const agentIds = (agents ?? []).map((a) => a.id);
  const { data: extraNodes } = useQuery({
    queryKey: ["sd_graph_extra", dashboardId, projectId, agentIds.join(",")],
    queryFn: async () => {
      const [assetsRes, reposRes, delivRes] = await Promise.all([
        // La table des ressources du service s'appelle service_dashboard_assets (0133).
        supabase.from("service_dashboard_assets").select("id, kind, label, created_at").eq("dashboard_id", dashboardId),
        supabase.from("repositories").select("id, full_name, name, created_at").eq("project_id", projectId),
        agentIds.length
          ? supabase.from("internal_agent_deliverables").select("id, agent_id, name, created_at").in("agent_id", agentIds).order("created_at", { ascending: false }).limit(100)
          : Promise.resolve({ data: [] as Array<{ id: string; agent_id: string; name: string; created_at: string }> }),
      ]);
      const rows: MemoryRow[] = [];
      for (const a of (assetsRes.data ?? []) as Array<{ id: string; kind: string; label: string; created_at: string }>) {
        if (a.kind === "agent") continue; // agents are their own nodes elsewhere
        rows.push({ id: `asset-${a.id}`, agent_id: null, kind: a.kind === "human" ? "person" : a.kind, content: a.label, source: "user", importance: 1, is_pinned: false, created_at: a.created_at });
      }
      for (const r of (reposRes.data ?? []) as Array<{ id: string; full_name: string | null; name: string; created_at: string }>) {
        rows.push({ id: `repo-${r.id}`, agent_id: null, kind: "repo", content: r.full_name ?? r.name, source: "user", importance: 1, is_pinned: false, created_at: r.created_at });
      }
      for (const d of (delivRes.data ?? []) as Array<{ id: string; agent_id: string; name: string; created_at: string }>) {
        rows.push({ id: `art-${d.id}`, agent_id: d.agent_id, kind: "artifact", content: d.name, source: "agent", importance: 1, is_pinned: false, created_at: d.created_at });
      }
      return rows;
    },
  });
  const graphNodes = useMemo(() => [...(mems ?? []), ...(extraNodes ?? [])], [mems, extraNodes]);

  // « Sources » n'est plus dans la navigation : l'adresse reste valide pour
  // les éléments du service, et son RAG vit désormais dans Graph & RAG.
  if (view === "sources" && part !== "rag") {
    return (
      <div className="h-full overflow-y-auto">
        <AssetsHub dashboardId={dashboardId} workspaceId={workspaceId} projectId={projectId} />
      </div>
    );
  }

  // Connaissances : ce que savent les agents, en liste (par défaut : on y
  // cherche, on épingle, on retire ce qui est faux), sur une carte (le graphe
  // des souvenirs, livrables et éléments), et les documents du RAG.
  const tab: "list" | "map" | "rag" = part === "rag" ? "rag" : part === "carte" ? "map" : "list";
  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex shrink-0 gap-1 border-b border-border/60 pt-3", PAGE_PAD_X)}>
        {([["list", "Ce que savent les agents", null], ["map", "Carte", "carte"], ["rag", "Documents (RAG)", "rag"]] as const).map(([k, label, p]) => (
          <button
            key={k} onClick={() => onPart?.(p)}
            className={cn(
              "-mb-px border-b-2 px-3 pb-2 text-sm transition-colors",
              tab === k ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "rag" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <RagSourcesPanel workspaceId={workspaceId} projectId={projectId} />
        </div>
      ) : tab === "list" ? (
        <div className="min-h-0 flex-1">
          <MemoryList workspaceId={workspaceId} agents={(agents ?? []).map((a) => ({ id: a.id, name: a.name }))} />
        </div>
      ) : isLoading ? (
        <Centered />
      ) : (
        <div className="min-h-0 flex-1">
          <KnowledgeGraph
            workspaceId={workspaceId}
            agents={(agents ?? []).map((a) => ({ id: a.id, name: a.name }))}
            memories={graphNodes.map((m) => ({ id: m.id, agent_id: m.agent_id, kind: m.kind, content: m.content, created_at: m.created_at }))}
          />
        </div>
      )}
    </div>
  );
}

// ── Home — the dashboard landing: a question, the composer that answers it,
// and the setup checklist. No animated ground, no orb: the page is the field.
export function HomeTab({ dashboardId, dashboardName, workspaceId, projectId }: {
  dashboardId: string; dashboardName: string; workspaceId: string; projectId: string;
}) {
  const firstName = useFirstName() || "vous";
  const { data: journey } = useJourneyProfile();
  const { workspaceSlug, projectSlug } = useParams();
  const navigate = useNavigate();
  const suggestions = homeSuggestions(journey, `/app/${workspaceSlug}/${projectSlug}/service/${dashboardId}`);
  const { data: agents } = useDashboardAgents(dashboardId);

  return (
    /* Flat ground: the page runs on the app's own surface — no shader field
       behind the copy, nothing moving under a text box. The column is centred;
       the copy inside it is not, so the eye starts on the same x as the
       composer's first character. */
    <div className="flex min-h-full flex-col justify-center px-6 py-16 text-foreground">
      <div className="mx-auto w-full max-w-[760px]">
        <div className="text-[13px] text-muted-foreground">{dashboardName}</div>
        <h1 className="mt-1 text-[30px] font-medium leading-tight tracking-tight">
          Que voulez-vous faire, {firstName} ?
        </h1>

        {/* The way in: write, and the room is created around what you wrote. */}
        <RoomLauncher
          className="mt-7"
          dashboardId={dashboardId} dashboardName={dashboardName}
          workspaceId={workspaceId} projectId={projectId}
          agents={agents ?? []}
        />

        {/* The entry points, as steps: create an agent, plug your apps in,
            open a room, schedule the recurring work. Each one is ticked by
            real data, and the card leaves once they are all done. */}
        {/* Ce que la personne a dit vouloir faire en premier (parcours d'arrivée). */}
        {suggestions.length > 0 && (
          <div className="mt-9">
            <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">Pour vous</div>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {suggestions.map((sg) => (
                <button
                  key={sg.key}
                  onClick={() => navigate(sg.href)}
                  className="group flex items-start gap-3 rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:bg-muted/40"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <sg.icon weight="duotone" className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium leading-snug">{sg.label}</span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground">{sg.sub}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <GetStartedCard dashboardId={dashboardId} className="mt-9" />
      </div>
    </div>
  );
}

// ── Missions ("Task") — every open mission for a set of agents, unfiltered by
// schedule (unlike SchedulesTab, which only lists recurring ones). Used by the
// Room panel's "Task" tab, scoped to that room's participants.
export function MissionsList({ agentIds, nameOf }: { agentIds: string[]; nameOf: Map<string, string> }) {
  const { data: missions, isLoading } = useQuery({
    queryKey: ["sd_missions", agentIds.join(",")],
    enabled: agentIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase.from("internal_agent_missions")
        .select("id, agent_id, title, status, schedule, next_run_at, board_column").in("agent_id", agentIds)
        .neq("status", "archived").order("created_at", { ascending: false }).limit(60);
      return (data ?? []) as Array<{ id: string; agent_id: string; title: string; status: string; schedule: string | null; next_run_at: string | null; board_column: string | null }>;
    },
  });
  if (agentIds.length === 0 || (!isLoading && (missions ?? []).length === 0))
    return <div className="p-6"><Empty icon={TargetIcon} title="Aucune tâche" hint="Les missions de cette discussion apparaîtront ici." /></div>;
  if (isLoading) return <Centered />;
  return (
    <div className="space-y-2 p-4">
      {(missions ?? []).map((m) => (
        <div key={m.id} className="flex items-center gap-2 rounded-xl border border-border bg-card/60 p-3">
          {m.status === "done" ? <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald-500" />
            : m.status === "failed" ? <XCircleIcon className="h-4 w-4 shrink-0 text-destructive" />
            : <TargetIcon className="h-4 w-4 shrink-0 text-blue-500" />}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{m.title}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {nameOf.get(m.agent_id)} · {m.status}{m.schedule ? <> · <code className="text-[11px]">{m.schedule}</code> · prochain : {fmt(m.next_run_at)}</> : null}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
