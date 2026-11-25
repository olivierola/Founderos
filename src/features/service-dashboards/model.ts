import { supabase } from "@/lib/supabase";
import { teamFromRow } from "../../../backend/src/edge/_shared/agent-teams";
import { callEdge } from "@/lib/edge";
import type { ThemeKey } from "@/lib/themes";

export interface ServiceDashboard {
  id: string;
  name: string;
  description: string | null;
  icon: string;
  color: string;
  position: number;
  created_by: string | null;
  created_at: string;
  /** Per-dashboard preferences (migration 0158). Always normalised — never null. */
  settings: DashboardSettings;
  /** À quoi sert ce service, en une phrase (0213). Envoyée à ses agents, et
   *  lue par ceux des autres services dans l'annuaire. */
  mission: string | null;
  /** Qui peut déléguer du travail ICI (0213) — voir COLLABORATION_POLICIES. */
  collaboration: CollaborationPolicy;
}

// ── Frontière de service (migration 0213) ────────────────────────────────────
// L'isolation des dashboards était jusqu'ici une isolation d'UI : au runtime,
// n'importe quel collaborateur du projet pouvait déléguer à n'importe quel autre. Ce
// réglage rend la frontière réelle — et surtout, il la rend VISIBLE : un agent
// voit dans l'annuaire si un service accepte du travail venu d'ailleurs avant
// de lui en envoyer.
export type CollaborationPolicy = "open" | "on_request" | "closed";

export const COLLABORATION_POLICIES: Array<{
  id: CollaborationPolicy; label: string; hint: string;
}> = [
  { id: "open", label: "Ouvert", hint: "N'importe quel collaborateur de l'entreprise peut confier du travail à ce service." },
  { id: "on_request", label: "Sur demande", hint: "Le travail venu d'un autre service arrive dans le backlog et attend un humain d'ici." },
  { id: "closed", label: "Fermé", hint: "Ce service n'exécute que ce qui vient de lui. Les autres peuvent encore lui poser des questions." },
];

// ── Per-dashboard settings ────────────────────────────────────────────────────
// Everything a service dashboard can configure about ITSELF (its nav, its
// assistant defaults, its rooms, its connections). Org-wide concerns (billing,
// members) stay in the Admin area — this is deliberately dashboard-scoped.
// Connectors moved IN (migration 0177): a connection belongs to one dashboard,
// or to one person inside it, never to the whole org by default.
export type DashboardTabSlug =
  | "home" | "agents" | "schedules" | "memory" | "artifacts" | "connectors"
  // Le suivi de travail (features/tracker) : projets, work items, cycles,
  // modules. Masquable comme les autres — tous les services ne pilotent pas
  // leur travail sous forme de tickets.
  | "projects";

export interface AgentDefaults {
  model: string;
  max_steps: number;
  max_run_cost_usd: number;
  swarm_enabled: boolean;
  requires_approval: boolean;
}

export interface RoomDefaults {
  /** Seed every new room with the dashboard's assistant as a participant. */
  auto_add_orchestrator: boolean;
  /** Who answers a turn that tags nobody. Null → the assistant, else 1st agent. */
  default_responder_agent_id: string | null;
}

/** A dashboard wears one of the app-wide skins (src/lib/themes.ts);
 *  "system" means "no per-service override". */
export type DashboardTheme = ThemeKey;

/**
 * Une ÉQUIPE d'agents — un groupe qu'on constitue dans le Live Space ou dans
 * les réglages, et qui s'installe dans son propre bureau.
 *
 * Rangée dans le jsonb `settings` du tableau plutôt que dans une table : c'est
 * une organisation du service, pas un objet du runtime, et cela évite une
 * migration pour une donnée de quelques lignes. Un agent n'appartient qu'à UNE
 * équipe à la fois — il a un seul bureau, une seule chaise.
 */
export interface AgentTeam {
  id: string;
  name: string;
  /** Teinte de l'équipe, en hexadécimal : son sol, son tableau, ses pastilles. */
  color: string;
  agent_ids: string[];
  /** Qui l'anime — toujours un membre, sinon null. */
  lead_id: string | null;
  /** Ce sur quoi elle travaille, en une ligne. Sert de sujet à sa room. */
  focus: string;
  // ── Teamz (0298) : posés par l'architecte ou l'installation d'une Teamz ──
  emoji?: string;
  /** La Teamz du catalogue dont elle vient, s'il y en a une. */
  template_key?: string | null;
  /** Le flux A2A, en agent_id : passation, consultation, relecture. */
  links?: Array<{ from: string; to: string; kind: string; when: string }>;
  playbook?: string[];
  /** Minutes qu'une exécution réussie fait gagner (estimation affichée « ≈ »). */
  minutes_per_run?: number;
  hours_saved_per_week?: number;
  blueprint_id?: string | null;
  created_at?: string;
}

/** Des teintes posées, assorties à la DA sobre : aucune ne crie sur le gris. */
export const TEAM_COLORS = ["#8b7bd8", "#5fa8d3", "#5fbf8f", "#e0a458", "#d97a8c", "#6cc0bd", "#b8a46a", "#9aa3b2"];

export interface DashboardSettings {
  landing: DashboardTabSlug;
  hidden_tabs: DashboardTabSlug[];
  sidebar_collapsed: boolean;
  theme: DashboardTheme;
  agent_defaults: AgentDefaults;
  rooms: RoomDefaults;
  teams: AgentTeam[];
  /** La vie d'équipe (0295) : les échanges que les agents lancent d'eux-mêmes.
   *  « off » la coupe ; « calm » (défaut) : 6 initiatives par jour au plus ;
   *  « active » : 24. */
  team_life: TeamLifeMode;
}

export type TeamLifeMode = "off" | "calm" | "active";

export const DEFAULT_AGENT_DEFAULTS: AgentDefaults = {
  model: "deepseek",
  max_steps: 8,
  max_run_cost_usd: 0.5,
  swarm_enabled: true,
  requires_approval: false,
};

export const DEFAULT_DASHBOARD_SETTINGS: DashboardSettings = {
  // Le SUIVI DE TRAVAIL est la destination d'ouverture.
  //
  // C'est le module principal du service : c'est là que se trouve ce qu'il y a
  // à faire, et son accueil répond déjà à « qu'est-ce que je fais maintenant »
  // — la question qu'on se pose en ouvrant l'outil. L'ancienne page Home,
  // centrée sur l'assistant et les rooms, répond à « à qui je parle », qui
  // vient après. Elle reste accessible, elle n'est plus le point d'entrée.
  landing: "projects",
  hidden_tabs: [],
  sidebar_collapsed: false,
  theme: "system",
  team_life: "calm",
  agent_defaults: DEFAULT_AGENT_DEFAULTS,
  rooms: { auto_add_orchestrator: true, default_responder_agent_id: null },
  teams: [],
};

function normalizeTeams(raw: unknown): AgentTeam[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AgentTeam[] = [];
  for (const t of raw as Array<Partial<AgentTeam>>) {
    if (!t || typeof t.id !== "string" || !t.id) continue;
    // Un agent dans deux équipes n'aurait pas de bureau : la première gagne.
    const ids = (Array.isArray(t.agent_ids) ? t.agent_ids : [])
      .filter((x): x is string => typeof x === "string" && !seen.has(x));
    ids.forEach((x) => seen.add(x));
    out.push({
      id: t.id,
      name: String(t.name ?? "").trim() || "Équipe",
      color: typeof t.color === "string" && /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : TEAM_COLORS[out.length % TEAM_COLORS.length],
      agent_ids: ids,
      lead_id: typeof t.lead_id === "string" && ids.includes(t.lead_id) ? t.lead_id : null,
      focus: String(t.focus ?? ""),
      // Les champs d'une Teamz survivent à la normalisation : sans eux, le
      // premier glisser-déposer d'un agent effacerait le flux de l'équipe.
      ...(typeof t.emoji === "string" ? { emoji: t.emoji } : {}),
      ...(typeof t.template_key === "string" ? { template_key: t.template_key } : {}),
      ...(Array.isArray(t.links) ? {
        links: t.links.filter((l) => l && ids.includes(l.from) && ids.includes(l.to)),
      } : {}),
      ...(Array.isArray(t.playbook) ? { playbook: t.playbook.filter((x): x is string => typeof x === "string") } : {}),
      ...(typeof t.minutes_per_run === "number" ? { minutes_per_run: t.minutes_per_run } : {}),
      ...(typeof t.hours_saved_per_week === "number" ? { hours_saved_per_week: t.hours_saved_per_week } : {}),
      ...(typeof t.blueprint_id === "string" ? { blueprint_id: t.blueprint_id } : {}),
      ...(typeof t.created_at === "string" ? { created_at: t.created_at } : {}),
    });
  }
  return out;
}

/** Merge a raw jsonb blob onto the defaults so every consumer reads full values. */
export function normalizeSettings(raw: unknown): DashboardSettings {
  const s = (raw ?? {}) as Partial<DashboardSettings> & Record<string, unknown>;
  return {
    // Une page d'accueil retirée (l'espace Assistant, les Schedules, les Artifacts)
    // ramène à l'Intelligence Space plutôt qu'à une redirection à chaque ouverture.
    landing: s.landing && !["home", "schedules", "missions", "artifacts"].includes(String(s.landing))
      ? (s.landing as DashboardTabSlug) : DEFAULT_DASHBOARD_SETTINGS.landing,
    hidden_tabs: Array.isArray(s.hidden_tabs) ? (s.hidden_tabs as DashboardTabSlug[]) : [],
    sidebar_collapsed: s.sidebar_collapsed === true,
    theme: (s.theme as DashboardTheme) ?? "system",
    agent_defaults: { ...DEFAULT_AGENT_DEFAULTS, ...(s.agent_defaults ?? {}) },
    rooms: { ...DEFAULT_DASHBOARD_SETTINGS.rooms, ...(s.rooms ?? {}) },
    // Gardées par la normalisation : la page de réglages réécrit le blob
    // entier, et une clé qu'elle ne connaîtrait pas disparaîtrait à son
    // premier « Enregistrer ».
    teams: normalizeTeams(s.teams),
    team_life: s.team_life === "off" || s.team_life === "active" ? s.team_life : "calm",
  };
}

/** Change le rythme de la vie d'équipe — relu juste avant d'écrire, comme les
 *  équipes : une autre modification des réglages ne s'en trouve pas écrasée. */
export async function updateTeamLife(dashboardId: string, mode: TeamLifeMode): Promise<void> {
  const board = await fetchServiceDashboard(dashboardId);
  if (!board) throw new Error("Tableau introuvable");
  const res = await updateServiceDashboard(dashboardId, { settings: { ...board.settings, team_life: mode } });
  if (!res.ok) throw new Error("Réglage impossible à enregistrer.");
}

// ── Équipes ──────────────────────────────────────────────────────────────────

/** Place un agent dans une équipe (ou dans aucune, `teamId` null) — en le
 *  retirant de celle qu'il quitte. */
export function assignAgentToTeam(teams: AgentTeam[], agentId: string, teamId: string | null): AgentTeam[] {
  return teams.map((t) => {
    const without = t.agent_ids.filter((x) => x !== agentId);
    const ids = t.id === teamId ? [...without, agentId] : without;
    return { ...t, agent_ids: ids, lead_id: t.lead_id && ids.includes(t.lead_id) ? t.lead_id : null };
  });
}

export function newTeam(teams: AgentTeam[], name?: string): AgentTeam {
  return {
    id: crypto.randomUUID(),
    name: name?.trim() || `Équipe ${teams.length + 1}`,
    color: TEAM_COLORS[teams.length % TEAM_COLORS.length],
    agent_ids: [],
    lead_id: null,
    focus: "",
  };
}

/** Les équipes d'un espace, lues dans agent_teams (0322). Une base sans 0322 :
 *  celles des réglages. */
export async function fetchTeams(dashboardId: string): Promise<AgentTeam[]> {
  const { data, error } = await supabase.from("agent_teams")
    .select("id, name, color, focus, lead_agent_id, extra, position, created_at, agent_team_members(agent_id, position)")
    .eq("service_dashboard_id", dashboardId)
    .order("position", { ascending: true }).order("created_at", { ascending: true });
  if (!error) return normalizeTeams(((data ?? []) as unknown as Parameters<typeof teamFromRow>[0][]).map(teamFromRow));
  return (await fetchServiceDashboard(dashboardId))?.settings.teams ?? [];
}

/**
 * Écrit les équipes d'un espace (0322) : la modification s'applique aux
 * équipes du moment, relues juste avant, puis agent_teams_save les enregistre
 * d'un bloc dans agent_teams. settings.teams en est la projection, recalculée
 * par la base : aucun autre réglage n'est réécrit, et deux personnes qui
 * modifient l'espace en même temps ne s'effacent plus leurs équipes.
 */
export async function updateTeams(
  dashboardId: string, fn: (teams: AgentTeam[]) => AgentTeam[],
): Promise<AgentTeam[]> {
  const teams = normalizeTeams(fn(await fetchTeams(dashboardId)));
  const { data, error } = await supabase.rpc("agent_teams_save", { p_dashboard: dashboardId, p_teams: teams });
  if (!error) return normalizeTeams((data ?? teams) as AgentTeam[]);
  // Une base sans 0322 : les réglages, comme avant.
  const board = await fetchServiceDashboard(dashboardId);
  if (!board) throw new Error("Tableau introuvable");
  const res = await updateServiceDashboard(dashboardId, { settings: { ...board.settings, teams } });
  if (!res.ok) throw new Error(`Équipes non enregistrées : ${error.message}`);
  return teams;
}

function toDashboard(row: Record<string, unknown>): ServiceDashboard {
  return {
    id: row.id as string,
    name: row.name as string,
    description: (row.description as string | null) ?? null,
    icon: (row.icon as string) || "Squares",
    color: (row.color as string) || "bg-indigo-500",
    position: (row.position as number) ?? 0,
    created_by: (row.created_by as string | null) ?? null,
    created_at: row.created_at as string,
    settings: normalizeSettings(row.settings),
    mission: (row.mission as string | null) ?? null,
    // Défaut "open" partout où 0213 n'est pas encore poussée : c'est le
    // comportement historique, et une frontière qui se ferme toute seule à la
    // faveur d'une migration manquante serait pire que pas de frontière.
    collaboration: ((row.collaboration as CollaborationPolicy) || "open"),
  };
}

export type AssetKind = "human" | "agent" | "repo" | "link" | "file" | "key" | "connector" | "note";

export interface DashboardAsset {
  id: string;
  dashboard_id: string;
  kind: AssetKind;
  label: string;
  value: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export const ASSET_KINDS: { kind: AssetKind; label: string; icon: string; placeholder: string; hasValue: boolean }[] = [
  { kind: "human", label: "Personne", icon: "User", placeholder: "email ou nom", hasValue: true },
  { kind: "agent", label: "Agent", icon: "Bot", placeholder: "nom du collaborateur", hasValue: false },
  { kind: "repo", label: "Dépôt GitHub", icon: "Github", placeholder: "owner/repo", hasValue: true },
  { kind: "link", label: "Lien", icon: "Link", placeholder: "https://…", hasValue: true },
  { kind: "file", label: "Fichier", icon: "FileText", placeholder: "URL du fichier", hasValue: true },
  { kind: "key", label: "Clé / secret", icon: "KeyRound", placeholder: "référence (jamais la valeur brute)", hasValue: true },
  { kind: "connector", label: "Outil connecté", icon: "Plug", placeholder: "provider (slack, gmail…)", hasValue: true },
  { kind: "note", label: "Note", icon: "StickyNote", placeholder: "texte libre", hasValue: true },
];

// select("*") on purpose: the settings columns (0158) may not be pushed yet, and
// naming them explicitly would make the whole query — and the dashboard — fail.
export async function fetchServiceDashboards(projectId: string): Promise<ServiceDashboard[]> {
  const { data } = await supabase
    .from("service_dashboards")
    .select("*")
    .eq("project_id", projectId)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true });
  return ((data ?? []) as Record<string, unknown>[]).map(toDashboard);
}

export async function fetchServiceDashboard(id: string): Promise<ServiceDashboard | null> {
  const { data } = await supabase.from("service_dashboards").select("*").eq("id", id).maybeSingle();
  return data ? toDashboard(data as Record<string, unknown>) : null;
}

export async function createServiceDashboard(
  workspaceId: string, projectId: string, userId: string | null,
  input: { name: string; icon?: string; color?: string },
): Promise<ServiceDashboard | null> {
  const { data, error } = await supabase
    .from("service_dashboards")
    .insert({
      workspace_id: workspaceId, project_id: projectId, created_by: userId,
      name: input.name.trim(), icon: input.icon ?? "Squares", color: input.color ?? "bg-indigo-500",
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data ? toDashboard(data as Record<string, unknown>) : null;
}

/**
 * Save a dashboard patch. `description` / `settings` only exist once migration
 * 0158 is pushed, so a schema error retries with the legacy columns alone and
 * reports it — the identity fields still save on a stale database.
 */
export interface UpdateDashboardInput {
  name?: string;
  description?: string | null;
  icon?: string;
  color?: string;
  settings?: DashboardSettings;
  /** 0213 — comme `description`/`settings`, absents tant que la migration
   *  n'est pas poussée : le repli ci-dessous les laisse tomber sans casser
   *  l'enregistrement du reste. */
  mission?: string | null;
  collaboration?: CollaborationPolicy;
}
export async function updateServiceDashboard(
  id: string, patch: UpdateDashboardInput,
): Promise<{ ok: boolean }> {
  const stamped = { ...patch, updated_at: new Date().toISOString() };
  const { error } = await supabase.from("service_dashboards").update(stamped).eq("id", id);
  if (!error) return { ok: true };
  const missingColumn = /column|schema cache/i.test(error.message);
  if (!missingColumn) throw new Error(error.message);
  const legacy: Record<string, unknown> = { updated_at: stamped.updated_at };
  if (patch.name !== undefined) legacy.name = patch.name;
  if (patch.icon !== undefined) legacy.icon = patch.icon;
  if (patch.color !== undefined) legacy.color = patch.color;
  const retry = await supabase.from("service_dashboards").update(legacy).eq("id", id);
  if (retry.error) throw new Error(retry.error.message);
  // Saved, but only the legacy columns — the caller warns about migration 0158.
  return { ok: false };
}
// ── Personal theme (migration 0162) ──────────────────────────────────────────
// The skin is a comfort setting, so it is stored per user, not on the shared
// dashboard row. `settings.theme` remains the service's default for anyone who
// has never picked one.

export async function fetchUserDashboardTheme(dashboardId: string): Promise<DashboardTheme | null> {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) return null;
  const { data } = await supabase
    .from("user_dashboard_prefs")
    .select("theme")
    .eq("user_id", uid).eq("dashboard_id", dashboardId)
    .maybeSingle();
  return ((data as { theme: string | null } | null)?.theme as DashboardTheme) ?? null;
}

export async function setUserDashboardTheme(dashboardId: string, theme: DashboardTheme) {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) return;
  const { error } = await supabase
    .from("user_dashboard_prefs")
    .upsert(
      { user_id: uid, dashboard_id: dashboardId, theme, updated_at: new Date().toISOString() },
      { onConflict: "user_id,dashboard_id" },
    );
  if (error) throw new Error(error.message);
}

export async function deleteServiceDashboard(id: string) {
  await supabase.from("service_dashboards").delete().eq("id", id);
}

// The dashboard's default orchestrator agent — so you can chat without first
// creating an agent. Created lazily on first use; it can build the workspace
// (create agents, schedule work) via its tools.
export async function ensureOrchestrator(
  dashboard: { id: string; name: string }, workspaceId: string, projectId: string, userId: string | null,
): Promise<string | null> {
  const { data: existing } = await supabase
    .from("internal_agents").select("id")
    .eq("service_dashboard_id", dashboard.id).eq("is_orchestrator", true).eq("is_archived", false)
    .maybeSingle();
  if (existing) return (existing as { id: string }).id;
  const { data, error } = await supabase.from("internal_agents").insert({
    workspace_id: workspaceId, project_id: projectId, service_dashboard_id: dashboard.id,
    is_orchestrator: true, name: "Assistant",
    persona: `L'assistant du service « ${dashboard.name} », il répond, coordonne, crée des agents et planifie le travail à la demande.`,
    chat_enabled: true, mission_enabled: true, created_by: userId,
  }).select("id").single();
  if (error) throw new Error(error.message);
  return (data as { id: string } | null)?.id ?? null;
}

/**
 * Stamp a freshly created agent with the dashboard's defaults (Settings →
 * Agents). Best-effort, like instantiateTemplate: a stale PostgREST schema
 * cache must never break agent creation.
 *
 * `scope: "template"` only applies the service-wide preferences a template has
 * no opinion about — a template's own execution world and step budget are part
 * of what makes it work, so they win.
 */
export async function applyAgentDefaults(
  agentId: string, d: AgentDefaults, scope: "blank" | "template",
) {
  const upd: Record<string, unknown> = {
    model: d.model,
    max_run_cost_usd: d.max_run_cost_usd,
    swarm_enabled: d.swarm_enabled,
  };
  if (scope === "blank") {
    upd.max_steps = d.max_steps;
  }
  // `requires_approval` is NOT set here: it is a per-tool column
  // (internal_agent_tools), not an agent one — naming it made PostgREST reject
  // the whole update, silently dropping the other defaults with it. The
  // service's approval default is applied to the tools granted at creation.
  const { error } = await supabase.from("internal_agents").update(upd).eq("id", agentId);
  if (error) console.warn("Collaborateur defaults not applied:", error.message);
}

export async function fetchAssets(dashboardId: string): Promise<DashboardAsset[]> {
  const { data } = await supabase
    .from("service_dashboard_assets")
    .select("id, dashboard_id, kind, label, value, metadata, created_at")
    .eq("dashboard_id", dashboardId)
    .order("created_at", { ascending: false });
  return (data ?? []) as DashboardAsset[];
}

export async function addAsset(
  workspaceId: string, projectId: string, dashboardId: string, userId: string | null,
  input: { kind: AssetKind; label: string; value?: string | null; metadata?: Record<string, unknown> },
) {
  const { error } = await supabase.from("service_dashboard_assets").insert({
    workspace_id: workspaceId, project_id: projectId, dashboard_id: dashboardId, created_by: userId,
    kind: input.kind, label: input.label.trim(), value: input.value?.trim() || null, metadata: input.metadata ?? {},
  });
  if (error) throw new Error(error.message);
}
export async function deleteAsset(id: string) {
  await supabase.from("service_dashboard_assets").delete().eq("id", id);
}

// ── Multi-agent rooms ─────────────────────────────────────────────────────────
export interface Room { id: string; title: string; created_at: string; updated_at: string }
export interface RoomMessage {
  id: string;
  room_id: string;
  workspace_id: string;
  author_kind: "user" | "agent" | "system";
  user_id: string | null;
  agent_id: string | null;
  content: string;
  ui_blocks: Array<Record<string, unknown>> | null;
  status: "thinking" | "done" | "failed";
  /** Turn run — set when the agent fanned out parallel sub-agents this turn. */
  run_id: string | null;
  /** The mission this turn belongs to (migration 0179) — rendered as a badge. */
  mission_id: string | null;
  task_id: string | null;
  created_at: string;
}

export async function fetchRooms(dashboardId: string): Promise<Room[]> {
  const { data } = await supabase.from("service_rooms")
    .select("id, title, created_at, updated_at").eq("dashboard_id", dashboardId)
    .order("updated_at", { ascending: false }).limit(30);
  return (data ?? []) as Room[];
}

// Create a room and seed it with the dashboard's orchestrator as a participant,
// so you can talk immediately without adding an agent.
export async function createRoom(
  dashboard: { id: string; name: string }, workspaceId: string, projectId: string, userId: string | null, title: string,
): Promise<string | null> {
  const { data, error } = await supabase.from("service_rooms")
    .insert({ dashboard_id: dashboard.id, workspace_id: workspaceId, project_id: projectId, created_by: userId, title: title.trim().slice(0, 80) || "Nouvelle discussion" })
    .select("id").single();
  if (error) throw new Error(error.message);
  const roomId = (data as { id: string } | null)?.id ?? null;
  if (roomId) {
    // Settings (0158) can switch the auto-seed off — a service that always tags
    // a specific agent doesn't want the assistant in every room.
    const board = await fetchServiceDashboard(dashboard.id);
    const seed = board?.settings.rooms.auto_add_orchestrator ?? true;
    const preferred = board?.settings.rooms.default_responder_agent_id ?? null;
    if (seed) {
      const orch = await ensureOrchestrator(dashboard, workspaceId, projectId, userId);
      if (orch) await supabase.from("service_room_agents").insert({ room_id: roomId, agent_id: orch }).then(() => {}, () => {});
    }
    // The configured default responder must be in the room to be able to answer.
    if (preferred) await addRoomAgent(roomId, preferred);
  }
  return roomId;
}

/** Rooms of a dashboard that never got a message — offered as a cleanup action. */
export async function deleteEmptyRooms(dashboardId: string): Promise<number> {
  const rooms = await fetchRooms(dashboardId);
  let removed = 0;
  for (const r of rooms) {
    const { count } = await supabase
      .from("service_room_messages").select("id", { count: "exact", head: true })
      .eq("room_id", r.id).eq("author_kind", "user");
    if ((count ?? 0) === 0) { await deleteRoom(r.id); removed += 1; }
  }
  return removed;
}

export async function renameRoom(roomId: string, title: string) {
  await supabase.from("service_rooms").update({ title: title.trim().slice(0, 80) || "Sans titre" }).eq("id", roomId);
}
export async function deleteRoom(roomId: string) {
  // Messages/agents reference the room; remove them first (in case no cascade).
  await supabase.from("service_room_messages").delete().eq("room_id", roomId).then(() => {}, () => {});
  await supabase.from("service_room_agents").delete().eq("room_id", roomId).then(() => {}, () => {});
  await supabase.from("service_rooms").delete().eq("id", roomId);
}

// select("*") on purpose: mission_id / task_id only exist once migration 0179
// is pushed, and naming them would make the whole thread fail on a stale DB.
export async function fetchRoomMessages(roomId: string): Promise<RoomMessage[]> {
  const { data } = await supabase.from("service_room_messages")
    .select("*")
    .eq("room_id", roomId).order("created_at", { ascending: true }).limit(200);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    ...(r as unknown as RoomMessage),
    mission_id: (r.mission_id as string | null) ?? null,
    task_id: (r.task_id as string | null) ?? null,
  }));
}

export async function fetchRoomParticipants(roomId: string): Promise<string[]> {
  const { data } = await supabase.from("service_room_agents").select("agent_id").eq("room_id", roomId);
  return (data ?? []).map((r: { agent_id: string }) => r.agent_id);
}
export async function addRoomAgent(roomId: string, agentId: string) {
  await supabase.from("service_room_agents").insert({ room_id: roomId, agent_id: agentId }).then(() => {}, () => {});
}
export async function removeRoomAgent(roomId: string, agentId: string) {
  await supabase.from("service_room_agents").delete().eq("room_id", roomId).eq("agent_id", agentId);
}

// ── Réactions & personnes d'une room (migration 0287) ───────────────────────

export interface RoomReaction { message_id: string; user_id: string; emoji: string }

/** Les réactions d'une room. `null` quand la table n'existe pas encore (0287
 *  non appliquée) : l'interface masque alors les réactions plutôt que
 *  d'afficher des boutons qui échoueraient. */
export async function fetchRoomReactions(roomId: string): Promise<RoomReaction[] | null> {
  const { data, error } = await supabase.from("service_room_message_reactions")
    .select("message_id, user_id, emoji").eq("room_id", roomId);
  if (error) return null;
  return (data ?? []) as RoomReaction[];
}

/**
 * Pose ou retire une réaction. Posée sur le message d'un AGENT, elle le
 * prévient (service-room-post, op "react") : il décide lui-même s'il y a
 * quelque chose à répondre. Retirer une réaction ne le dérange pas.
 */
export async function toggleRoomReaction(
  msg: { id: string; room_id: string; workspace_id: string; author_kind: string },
  userId: string, emoji: string, on: boolean,
) {
  if (on) {
    const { error } = await supabase.from("service_room_message_reactions")
      .insert({ message_id: msg.id, room_id: msg.room_id, workspace_id: msg.workspace_id, user_id: userId, emoji });
    if (error) throw new Error(error.message);
    if (msg.author_kind === "agent") {
      await callEdge("service-room-post", { op: "react", message_id: msg.id, emoji }).catch(() => {});
    }
  } else {
    await supabase.from("service_room_message_reactions")
      .delete().eq("message_id", msg.id).eq("user_id", userId).eq("emoji", emoji);
  }
}

export interface RoomPerson { id: string; name: string; avatar_url: string | null }

/** Les personnes d'une room — son créateur, qui y a écrit ou réagi — avec leur
 *  nom et leur avatar. Vide tant que 0287 n'est pas appliquée. */
export async function fetchRoomPeople(roomId: string): Promise<RoomPerson[]> {
  const { data, error } = await supabase.rpc("room_member_profiles", { p_room: roomId });
  if (error) return [];
  return (data ?? []) as RoomPerson[];
}

export async function postRoomMessage(
  roomId: string, content: string, mentionAgentIds: string[], attachmentMediaId?: string,
  missionId?: string | null,
) {
  await callEdge("service-room-post", {
    room_id: roomId, content, mention_agent_ids: mentionAgentIds,
    attachment_media_id: attachmentMediaId ?? null,
    mission_id: missionId ?? null,
  });
}

// ── Room missions (0179, dans le suivi depuis 0326) ──────────────────────────
// The assistant decomposes multi-agent work into milestones holding tasks, each
// owned by one agent. Everything here is READ-side plus the few human overrides
// the board offers (move a card, pause, cancel) — the orchestrator owns the
// rest, server-side.
//
// Depuis 0326, une mission de room EST une mission du suivi : pj_projects
// (room_id, execution_status), ses jalons des pj_modules, ses tâches des
// pj_issues (run_status, agent dans pj_issue_agents, jalon dans
// pj_module_issues, dépendances en relations blocked_by). Les fonctions
// ci-dessous gardent les formes RoomMission / RoomTask / RoomMilestone : le
// tableau de la room n'a pas changé.

export type MissionStatus = "planning" | "running" | "paused" | "blocked" | "done" | "failed" | "cancelled";
export type TaskStatus = "todo" | "in_progress" | "waiting" | "review" | "blocked" | "done" | "failed" | "skipped";

export interface RoomMission {
  id: string;
  room_id: string;
  dashboard_id: string;
  orchestrator_agent_id: string | null;
  title: string;
  objective: string | null;
  plan_rationale: string | null;
  status: MissionStatus;
  progress: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

export interface RoomMilestone {
  id: string;
  mission_id: string;
  title: string;
  description: string | null;
  position: number;
  status: "pending" | "active" | "done" | "blocked";
  starts_at: string | null;
  ends_at: string | null;
  progress: number;
}

export interface RoomTask {
  id: string;
  mission_id: string;
  milestone_id: string | null;
  agent_id: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  position: number;
  depends_on: string[];
  run_id: string | null;
  message_id: string | null;
  result_summary: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface MissionEvent {
  id: string;
  mission_id: string;
  task_id: string | null;
  agent_id: string | null;
  kind: string;
  message: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export const MISSION_STATUS_META: Record<MissionStatus, { label: string; tone: string }> = {
  planning: { label: "Planification", tone: "bg-sky-500/15 text-sky-600 dark:text-sky-400" },
  running: { label: "En cours", tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" },
  paused: { label: "En pause", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" },
  blocked: { label: "Bloquée", tone: "bg-red-500/15 text-red-600 dark:text-red-400" },
  done: { label: "Terminée", tone: "bg-violet-500/15 text-violet-600 dark:text-violet-400" },
  failed: { label: "Échec", tone: "bg-red-500/15 text-red-600 dark:text-red-400" },
  cancelled: { label: "Annulée", tone: "bg-muted text-muted-foreground" },
};

/** Kanban columns — several task states collapse into one column: a card that
 *  is waiting on a dependency and one being worked on are both "in flight" to
 *  a reader, and splitting them would make the board unreadable. */
export const KANBAN_COLUMNS: Array<{ key: string; label: string; statuses: TaskStatus[] }> = [
  { key: "todo", label: "À faire", statuses: ["todo"] },
  { key: "doing", label: "En cours", statuses: ["in_progress", "waiting"] },
  { key: "review", label: "En revue / bloqué", statuses: ["review", "blocked"] },
  { key: "done", label: "Terminé", statuses: ["done", "skipped", "failed"] },
];

const MISSION_COLS = "id, room_id, dashboard_id, planning_lead_agent_id, name, brief, planning_summary, execution_status, progress, created_at, updated_at, started_at, completed_at";

function toRoomMission(r: Record<string, unknown>): RoomMission {
  return {
    id: r.id as string,
    room_id: r.room_id as string,
    dashboard_id: (r.dashboard_id as string | null) ?? "",
    orchestrator_agent_id: (r.planning_lead_agent_id as string | null) ?? null,
    title: r.name as string,
    objective: (r.brief as string | null) ?? null,
    plan_rationale: (r.planning_summary as string | null) ?? null,
    status: ((r.execution_status as MissionStatus | null) ?? "planning"),
    progress: Number(r.progress ?? 0),
    created_at: r.created_at as string,
    updated_at: r.updated_at as string,
    started_at: (r.started_at as string | null) ?? null,
    completed_at: (r.completed_at as string | null) ?? null,
  };
}

export async function fetchRoomMissions(roomId: string): Promise<RoomMission[]> {
  const { data } = await supabase.from("pj_projects")
    .select(MISSION_COLS).eq("room_id", roomId).order("created_at", { ascending: false });
  return ((data ?? []) as Record<string, unknown>[]).map(toRoomMission);
}

export async function fetchDashboardMissions(dashboardId: string): Promise<RoomMission[]> {
  const { data } = await supabase.from("pj_projects")
    .select(MISSION_COLS).eq("dashboard_id", dashboardId).not("room_id", "is", null)
    .order("updated_at", { ascending: false }).limit(60);
  return ((data ?? []) as Record<string, unknown>[]).map(toRoomMission);
}

export async function fetchMission(missionId: string): Promise<RoomMission | null> {
  const { data } = await supabase.from("pj_projects").select(MISSION_COLS).eq("id", missionId).maybeSingle();
  return data ? toRoomMission(data as Record<string, unknown>) : null;
}

const MILESTONE_STATUS: Record<string, RoomMilestone["status"]> = {
  "in-progress": "active", completed: "done", paused: "blocked",
};

export async function fetchMissionMilestones(missionId: string): Promise<RoomMilestone[]> {
  const { data } = await supabase.from("pj_modules")
    .select("id, pj_project_id, name, description, sort_order, status, start_date, target_date, progress")
    .eq("pj_project_id", missionId).is("archived_at", null).order("sort_order", { ascending: true });
  return ((data ?? []) as Array<Record<string, unknown>>).map((m) => ({
    id: m.id as string,
    mission_id: m.pj_project_id as string,
    title: m.name as string,
    description: (m.description as string | null) || null,
    position: Number(m.sort_order ?? 0),
    status: MILESTONE_STATUS[m.status as string] ?? "pending",
    starts_at: (m.start_date as string | null) ?? null,
    ends_at: (m.target_date as string | null) ?? null,
    progress: Number(m.progress ?? 0),
  }));
}

export async function fetchMissionTasks(missionId: string): Promise<RoomTask[]> {
  const { data } = await supabase.from("pj_issues")
    .select("id, pj_project_id, name, agent_brief, run_status, sort_order, run_id, run_message_id, result_summary, run_started_at, run_finished_at, pj_issue_agents(agent_id), pj_module_issues(module_id)")
    .eq("pj_project_id", missionId).not("run_status", "is", null).is("archived_at", null)
    .order("sort_order", { ascending: true });
  const rows = (data ?? []) as Array<Record<string, unknown> & {
    pj_issue_agents?: Array<{ agent_id: string }> | null; pj_module_issues?: Array<{ module_id: string }> | null;
  }>;
  const ids = rows.map((r) => r.id as string);
  const { data: rels } = ids.length
    ? await supabase.from("pj_issue_relations").select("issue_id, related_id").in("issue_id", ids).eq("relation_type", "blocked_by")
    : { data: [] };
  const deps = new Map<string, string[]>();
  for (const r of (rels ?? []) as Array<{ issue_id: string; related_id: string }>) {
    deps.set(r.issue_id, [...(deps.get(r.issue_id) ?? []), r.related_id]);
  }
  return rows.map((r) => ({
    id: r.id as string,
    mission_id: r.pj_project_id as string,
    milestone_id: r.pj_module_issues?.[0]?.module_id ?? null,
    agent_id: r.pj_issue_agents?.[0]?.agent_id ?? null,
    title: r.name as string,
    description: (r.agent_brief as string | null) ?? null,
    status: r.run_status as TaskStatus,
    position: Number(r.sort_order ?? 0),
    depends_on: deps.get(r.id as string) ?? [],
    run_id: (r.run_id as string | null) ?? null,
    message_id: (r.run_message_id as string | null) ?? null,
    result_summary: (r.result_summary as string | null) ?? null,
    started_at: (r.run_started_at as string | null) ?? null,
    finished_at: (r.run_finished_at as string | null) ?? null,
  }));
}

export async function fetchMissionEvents(missionId: string): Promise<MissionEvent[]> {
  const { data } = await supabase.from("pj_mission_events")
    .select("id, pj_project_id, pj_issue_id, agent_id, kind, message, payload, created_at")
    .eq("pj_project_id", missionId).order("created_at", { ascending: true }).limit(300);
  return ((data ?? []) as Array<Record<string, unknown>>).map((e) => ({
    id: e.id as string,
    mission_id: e.pj_project_id as string,
    task_id: (e.pj_issue_id as string | null) ?? null,
    agent_id: (e.agent_id as string | null) ?? null,
    kind: e.kind as string,
    message: e.message as string,
    payload: (e.payload as Record<string, unknown>) ?? {},
    created_at: e.created_at as string,
  }));
}

/** Deliverables produced by the mission's task runs — the "Livrables" tab. */
export async function fetchMissionDeliverables(runIds: string[]) {
  if (runIds.length === 0) return [];
  const { data } = await supabase.from("internal_agent_deliverables")
    .select("id, run_id, agent_id, name, kind, summary, created_at")
    .in("run_id", runIds).order("created_at", { ascending: false });
  return (data ?? []) as Array<{ id: string; run_id: string; agent_id: string | null; name: string; kind: string; summary: string | null; created_at: string }>;
}

/** Human override on the board. Moving a card is a real instruction to the
 *  orchestrator, not decoration: dropping a task back into "À faire" makes it
 *  eligible for dispatch again on the next frontier pass. */
export async function setTaskStatus(taskId: string, status: TaskStatus) {
  // L'état du suivi suit run_status (déclencheur 0326).
  const patch: Record<string, unknown> = { run_status: status, updated_at: new Date().toISOString() };
  if (status === "done") patch.run_finished_at = new Date().toISOString();
  if (status === "todo") { patch.run_started_at = null; patch.run_finished_at = null; }
  const { error } = await supabase.from("pj_issues").update(patch).eq("id", taskId);
  if (error) throw new Error(error.message);
}

export async function setMissionStatus(missionId: string, status: MissionStatus) {
  const { error } = await supabase.from("pj_projects")
    .update({ execution_status: status, updated_at: new Date().toISOString() }).eq("id", missionId);
  if (error) throw new Error(error.message);
}

/** Re-enter the orchestrator's frontier after a human edit (reassignment, a
 *  card moved back to "À faire", a paused mission resumed). */
export async function advanceMission(missionId: string) {
  await callEdge("service-room-post", { op: "advance_mission", mission_id: missionId });
}

/** Une tâche, un agent : l'assignation remplace la précédente. */
export async function assignTaskAgent(taskId: string, agentId: string | null) {
  const { data: issue, error: readErr } = await supabase.from("pj_issues").select("workspace_id").eq("id", taskId).single();
  if (readErr) throw new Error(readErr.message);
  const { error } = await supabase.from("pj_issue_agents").delete().eq("issue_id", taskId);
  if (error) throw new Error(error.message);
  if (agentId) {
    const { error: insErr } = await supabase.from("pj_issue_agents")
      .insert({ issue_id: taskId, agent_id: agentId, workspace_id: (issue as { workspace_id: string }).workspace_id });
    if (insErr) throw new Error(insErr.message);
  }
}

/**
 * Create a mission from the board.
 *
 * `auto` hands the brief to the room's assistant, which decomposes it into
 * milestones and tasks and starts the ready ones — the same path a mission born
 * in conversation takes. `empty` creates the shell so the plan can be authored
 * by hand on the kanban.
 */
export async function createMissionFromForm(input: {
  roomId: string; title: string; objective: string; mode: "auto" | "empty";
}): Promise<string | null> {
  const res = await callEdge<{ mission_id?: string }>("service-room-post", {
    op: "create_mission",
    room_id: input.roomId, title: input.title, objective: input.objective, mode: input.mode,
  });
  return res?.mission_id ?? null;
}

/** Add a card by hand. Position goes last so a manual insert never reorders
 *  the plan the orchestrator laid out. */
export async function createMissionTask(missionId: string, input: {
  title: string; description: string; agentId: string | null; milestoneId: string | null; position: number;
}) {
  const { data: mission, error: readErr } = await supabase.from("pj_projects").select("workspace_id").eq("id", missionId).single();
  if (readErr) throw new Error(readErr.message);
  const workspaceId = (mission as { workspace_id: string }).workspace_id;
  const { data: issue, error } = await supabase.from("pj_issues").insert({
    pj_project_id: missionId, workspace_id: workspaceId,
    name: input.title.slice(0, 160), description_text: "", description_html: "",
    agent_brief: input.description.slice(0, 4000) || input.title,
    priority: "none", sort_order: input.position, run_status: "todo",
  }).select("id").single();
  if (error) throw new Error(error.message);
  const issueId = (issue as { id: string }).id;
  if (input.agentId) {
    await supabase.from("pj_issue_agents").insert({ issue_id: issueId, agent_id: input.agentId, workspace_id: workspaceId });
  }
  if (input.milestoneId) {
    await supabase.from("pj_module_issues").insert({ module_id: input.milestoneId, issue_id: issueId, workspace_id: workspaceId });
  }
}

export async function deleteMissionTask(taskId: string) {
  const { error } = await supabase.from("pj_issues").delete().eq("id", taskId);
  if (error) throw new Error(error.message);
}

export async function deleteMission(missionId: string) {
  const { error } = await supabase.from("pj_projects").delete().eq("id", missionId).not("room_id", "is", null);
  if (error) throw new Error(error.message);
}
