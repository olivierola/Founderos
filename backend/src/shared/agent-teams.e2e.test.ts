// Les équipes en table (0322) : agent_teams_save est la seule écriture,
// settings.teams en est la projection, et la base garde la cohérence (un
// agent par équipe, un agent supprimé sort de son équipe). Sur une base
// PGlite neuve, socle + toutes les migrations.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { openDb, type Db } from "../platform/db.ts";
import { migrateDatabase } from "../platform/migrate.ts";
import { teamFromRow } from "../edge/_shared/agent-teams.ts";

const skip = process.env.PLATFORM_E2E === "0";

type Team = { id: string; name: string; agent_ids: string[]; lead_id: string | null; emoji?: string; focus?: string };

describe("équipes en table (0322)", { skip, timeout: 240_000 }, () => {
  let db: Db;
  const id: Record<string, string> = {};
  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params))[0];
  const teams = async () => ((await one<{ teams: Team[] }>("select settings -> 'teams' as teams from public.service_dashboards where id = $1", [id.dash]))!.teams);
  const save = (list: unknown[]) => db.query("select public.agent_teams_save($1, $2::jsonb)", [id.dash, JSON.stringify(list)]);

  before(async () => {
    db = await openDb("pglite://memory");
    await migrateDatabase(db);
    id.ws = (await one<{ id: string }>("insert into public.workspaces (name, slug, plan) values ('Espace', 'espace-teams', 'agencies') returning id"))!.id;
    id.project = (await one<{ id: string }>("insert into public.projects (workspace_id, name, slug) values ($1, 'Projet', 'projet-teams') returning id", [id.ws]))!.id;
    // L'offre gratuite plafonne à 2 agents.
    await db.command("insert into public.workspace_subscriptions (workspace_id, plan_code) values ($1, 'enterprise') on conflict (workspace_id) do update set plan_code = 'enterprise'", [id.ws]);
    id.dash = (await one<{ id: string }>(
      `insert into public.service_dashboards (workspace_id, project_id, name, settings) values ($1, $2, 'Support', '{"theme":"violet"}'::jsonb) returning id`,
      [id.ws, id.project]))!.id;
    for (const n of ["a", "b", "c"]) {
      id[n] = (await one<{ id: string }>(
        "insert into public.internal_agents (workspace_id, project_id, service_dashboard_id, name) values ($1, $2, $3, $4) returning id",
        [id.ws, id.project, id.dash, `Agent ${n}`]))!.id;
    }
  });
  after(async () => { await db?.close(); });

  it("seule agent_teams_save est ouverte aux utilisateurs connectés (0324)", async () => {
    const can = async (role: string, fn: string) => (await one<{ ok: boolean }>(
      "select has_function_privilege($1, $2, 'execute') as ok", [role, fn]))!.ok;
    for (const role of ["anon", "authenticated"]) {
      assert.equal(await can(role, "public.agent_teams_apply(uuid, uuid, jsonb)"), false, `${role} n'écrit pas sans contrôle`);
      assert.equal(await can(role, "public.agent_teams_json(uuid)"), false, `${role} ne lit pas les équipes d'un autre espace`);
    }
    assert.equal(await can("authenticated", "public.agent_teams_save(uuid, jsonb)"), true);
    assert.equal(await can("anon", "public.agent_teams_save(uuid, jsonb)"), false);
  });

  it("enregistre les équipes et les projette dans settings.teams, sans toucher aux autres réglages", async () => {
    await save([
      { id: "t1", name: "Support", agent_ids: [id.b, id.a], lead_id: id.a, emoji: "🎧", focus: "Les tickets" },
      { id: "t2", name: "Veille", agent_ids: [id.c], lead_id: null },
    ]);
    const t = await teams();
    assert.deepEqual(t.map((x) => x.id), ["t1", "t2"]);
    assert.deepEqual(t[0].agent_ids, [id.b, id.a], "l'ordre des membres est gardé");
    assert.equal(t[0].lead_id, id.a);
    assert.equal(t[0].emoji, "🎧", "le reste de la fiche est rendu tel quel");
    const theme = await one<{ theme: string }>("select settings ->> 'theme' as theme from public.service_dashboards where id = $1", [id.dash]);
    assert.equal(theme?.theme, "violet");
  });

  it("loadTeams lit les tables au format exact de la projection", async () => {
    const rows = (await db.query<Record<string, unknown>>(
      `select t.id, t.name, t.color, t.focus, t.lead_agent_id, t.extra, t.position, t.created_at,
         coalesce((select jsonb_agg(jsonb_build_object('agent_id', m.agent_id, 'position', m.position))
                   from public.agent_team_members m where m.team_id = t.id), '[]'::jsonb) as agent_team_members
       from public.agent_teams t where t.service_dashboard_id = $1 order by t.position, t.created_at`, [id.dash])) as unknown as Parameters<typeof teamFromRow>[0][];
    const strip = ({ created_at: _c, ...t }: Record<string, unknown>) => t;
    assert.deepEqual(rows.map(teamFromRow).map(strip), (await teams()).map(strip));
  });

  it("une écriture des réglages qui ne touche pas aux équipes les garde", async () => {
    await db.command(`update public.service_dashboards set settings = jsonb_set(settings, '{theme}', '"vert"') where id = $1`, [id.dash]);
    assert.equal((await teams()).length, 2);
    const theme = await one<{ theme: string }>("select settings ->> 'theme' as theme from public.service_dashboards where id = $1", [id.dash]);
    assert.equal(theme?.theme, "vert");
  });

  it("l'ancien code qui écrit settings.teams est appliqué aux tables", async () => {
    const current = await teams();
    await db.command("update public.service_dashboards set settings = jsonb_set(settings, '{teams}', $2::jsonb) where id = $1",
      [id.dash, JSON.stringify([current[0]])]);
    const n = await one<{ n: number }>("select count(*)::int as n from public.agent_teams where service_dashboard_id = $1", [id.dash]);
    assert.equal(n?.n, 1, "la table suit");
    assert.deepEqual((await teams()).map((x) => x.id), ["t1"]);
    await save(current);
    assert.equal((await teams()).length, 2);
  });

  it("un espace créé avec ses équipes les retrouve dans les tables", async () => {
    const dash = (await one<{ id: string }>(
      "insert into public.service_dashboards (workspace_id, project_id, name, settings) values ($1, $2, 'Gabarit', $3::jsonb) returning id",
      [id.ws, id.project, JSON.stringify({ teams: [{ id: "g1", name: "Gabarit", agent_ids: [], lead_id: null }] })]))!.id;
    const n = await one<{ n: number }>("select count(*)::int as n from public.agent_teams where service_dashboard_id = $1", [dash]);
    assert.equal(n?.n, 1);
  });

  it("un agent n'est que dans une équipe : le mettre ailleurs l'y déplace", async () => {
    await save([
      { id: "t1", name: "Support", agent_ids: [id.a], lead_id: id.a },
      { id: "t2", name: "Veille", agent_ids: [id.c, id.b], lead_id: null },
    ]);
    const t = await teams();
    assert.deepEqual(t[0].agent_ids, [id.a]);
    assert.deepEqual(t[1].agent_ids, [id.c, id.b]);
  });

  it("un agent supprimé sort de son équipe, et l'animateur supprimé n'anime plus", async () => {
    await db.command("delete from public.internal_agents where id = $1", [id.a]);
    const t = await teams();
    assert.deepEqual(t[0].agent_ids, []);
    assert.equal(t[0].lead_id, null);
  });

  it("une équipe retirée de la liste est supprimée", async () => {
    await save([{ id: "t2", name: "Veille", agent_ids: [id.c], lead_id: null }]);
    assert.deepEqual((await teams()).map((x) => x.id), ["t2"]);
    const n = await one<{ n: number }>("select count(*)::int as n from public.agent_teams where service_dashboard_id = $1", [id.dash]);
    assert.equal(n?.n, 1);
  });
});
