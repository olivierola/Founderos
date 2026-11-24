// Les équipes d'agents d'un espace, lues dans leurs tables (0322).
//
// agent_teams et agent_team_members sont la source. service_dashboards
// .settings.teams en est une projection recalculée par la base, gardée le temps
// que tous les lecteurs passent par ici ; elle ne sert plus que de repli pour
// une base sans 0322. Écrire : agent_teams_save (jamais settings.teams).

import type { SupabaseClient } from "@supabase/supabase-js";

/** Une équipe, au format historique de settings.teams. */
export interface AgentTeamRecord {
  id: string;
  name: string;
  color: string;
  focus: string;
  lead_id: string | null;
  agent_ids: string[];
  created_at?: string;
  /** Le reste de la fiche (emoji, template_key, links, playbook, blueprint_id…). */
  [key: string]: unknown;
}

interface TeamRow {
  id: string;
  name: string;
  color: string | null;
  focus: string | null;
  lead_agent_id: string | null;
  extra: Record<string, unknown> | null;
  position: number;
  created_at: string;
  agent_team_members: Array<{ agent_id: string; position: number }> | null;
}

const COLS = "id, name, color, focus, lead_agent_id, extra, position, created_at, agent_team_members(agent_id, position)";
const DEFAULT_COLOR = "#8b7bd8";

/** Une ligne de agent_teams, au format de settings.teams (comme agent_teams_json). */
export function teamFromRow(row: TeamRow): AgentTeamRecord {
  const members = [...(row.agent_team_members ?? [])].sort((a, b) => a.position - b.position);
  return {
    ...(row.extra ?? {}),
    id: row.id,
    name: row.name,
    color: row.color || DEFAULT_COLOR,
    focus: row.focus ?? "",
    lead_id: row.lead_agent_id,
    agent_ids: members.map((m) => m.agent_id),
    created_at: row.created_at,
  };
}

/** Les équipes écrites dans des réglages (base sans 0322, gabarits, tests). */
export function teamsFromSettings(settings: unknown): AgentTeamRecord[] {
  const raw = (settings as { teams?: unknown } | null)?.teams;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object" && typeof (t as { id?: unknown }).id === "string")
    .map((t) => ({
      ...t,
      id: String(t.id),
      name: String(t.name ?? "") || "Équipe",
      color: typeof t.color === "string" && t.color ? t.color : DEFAULT_COLOR,
      focus: typeof t.focus === "string" ? t.focus : "",
      lead_id: typeof t.lead_id === "string" ? t.lead_id : null,
      agent_ids: Array.isArray(t.agent_ids) ? (t.agent_ids as unknown[]).filter((x): x is string => typeof x === "string") : [],
    }));
}

/** Les équipes d'un espace, dans l'ordre où l'espace les range. */
export async function loadTeams(admin: SupabaseClient, dashboardId: string): Promise<AgentTeamRecord[]> {
  const { data, error } = await admin.from("agent_teams").select(COLS)
    .eq("service_dashboard_id", dashboardId).order("position").order("created_at");
  if (!error) return ((data ?? []) as unknown as TeamRow[]).map(teamFromRow);
  const { data: board } = await admin.from("service_dashboards").select("settings").eq("id", dashboardId).maybeSingle();
  return teamsFromSettings((board as { settings?: unknown } | null)?.settings);
}

/** L'équipe d'un agent dans son espace, ou null. */
export function teamOf<T extends { agent_ids: string[] }>(teams: T[], agentId: string): T | null {
  return teams.find((t) => t.agent_ids.includes(agentId)) ?? null;
}
