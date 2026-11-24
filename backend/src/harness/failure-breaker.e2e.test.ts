// Le disjoncteur des missions (0244, repris en 0320) en base : trois échecs de
// l'agent sortent l'item de la file autonome ; trois pannes du fournisseur de
// modèles, non. Sur une base PGlite neuve, socle + toutes les migrations.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { openDb, type Db } from "../platform/db.ts";
import { migrateDatabase } from "../platform/migrate.ts";

const skip = process.env.PLATFORM_E2E === "0";

describe("disjoncteur des missions : les pannes du fournisseur ne comptent pas", { skip, timeout: 240_000 }, () => {
  let db: Db;
  const id: Record<string, string> = {};
  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params))[0];

  /** Un item armé, confié à l'agent, avec trois runs terminés de la cause donnée. */
  async function itemWithFailures(name: string, kinds: Array<string | null>): Promise<string> {
    const issue = (await one<{ id: string }>(
      `insert into public.pj_issues (pj_project_id, workspace_id, name, agent_brief, agent_autorun)
       values ($1, $2, $3, 'Faire le point', true) returning id`, [id.pj, id.ws, name]))!.id;
    await db.command("insert into public.pj_issue_agents (issue_id, agent_id, workspace_id) values ($1, $2, $3)", [issue, id.agent, id.ws]);
    const mission = (await one<{ id: string }>(
      `insert into public.internal_agent_missions (agent_id, workspace_id, project_id, title, pj_issue_id)
       values ($1, $2, $3, $4, $5) returning id`, [id.agent, id.ws, id.project, name, issue]))!.id;
    let t = 0;
    for (const kind of kinds) {
      await db.command(
        `insert into public.internal_agent_runs (agent_id, workspace_id, project_id, mission_id, status, failure_kind, created_at, finished_at)
         values ($1, $2, $3, $4, 'failed', $5, now() - make_interval(hours => $6), now() - make_interval(hours => $6))`,
        [id.agent, id.ws, id.project, mission, kind, 5 - t++]);
    }
    return issue;
  }

  const queued = async () => new Set((await db.query<{ issue_id: string }>(
    "select issue_id from public.pj_agent_autorun_queue(interval '1 minute', 50)")).map((r) => r.issue_id));

  before(async () => {
    db = await openDb("pglite://memory");
    await migrateDatabase(db);
    id.ws = (await one<{ id: string }>("insert into public.workspaces (name, slug) values ('Espace', 'espace-disj') returning id"))!.id;
    id.project = (await one<{ id: string }>("insert into public.projects (workspace_id, name, slug) values ($1, 'Projet', 'projet-disj') returning id", [id.ws]))!.id;
    id.agent = (await one<{ id: string }>(
      "insert into public.internal_agents (workspace_id, project_id, name, mission_enabled) values ($1, $2, 'Agent', true) returning id",
      [id.ws, id.project]))!.id;
    id.pj = (await one<{ id: string }>(
      "insert into public.pj_projects (workspace_id, project_id, name, identifier) values ($1, $2, 'Suivi', 'DISJ') returning id",
      [id.ws, id.project]))!.id;
    await db.command("insert into public.pj_project_agents (pj_project_id, agent_id, workspace_id) values ($1, $2, $3)", [id.pj, id.agent, id.ws]);
  });

  after(async () => { await db?.close(); });

  it("trois échecs de l'agent : l'item sort de la file", async () => {
    const issue = await itemWithFailures("Agent", ["agent", null, "agent"]);
    assert.equal((await queued()).has(issue), false);
  });

  it("trois pannes du fournisseur : l'item reste dans la file", async () => {
    const issue = await itemWithFailures("Fournisseur", ["provider_quota", "provider_credits", "provider_auth"]);
    assert.equal((await queued()).has(issue), true);
  });

  it("deux échecs de l'agent et une panne du fournisseur : pas encore trois échecs de l'agent", async () => {
    const issue = await itemWithFailures("Mélange", ["agent", "provider_quota", "agent"]);
    assert.equal((await queued()).has(issue), true);
  });
});
