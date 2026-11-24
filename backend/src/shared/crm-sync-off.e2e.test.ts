// La synchronisation du CRM éteinte (0321) : une écriture sur un run ne
// recopie plus rien dans le CRM, et crm_sync_set(true) la rallume. Sur une base
// PGlite neuve, socle + toutes les migrations.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { openDb, type Db } from "../platform/db.ts";
import { migrateDatabase } from "../platform/migrate.ts";

const skip = process.env.PLATFORM_E2E === "0";

describe("synchronisation du CRM éteinte (0321)", { skip, timeout: 240_000 }, () => {
  let db: Db;
  const state = async () => (await db.query<{ tgname: string; tgenabled: string }>(
    `select t.tgname, t.tgenabled from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where c.relname = 'internal_agent_runs' and t.tgname = 'trg_crm_sync_agent_runs'`))[0];

  before(async () => {
    db = await openDb("pglite://memory");
    await migrateDatabase(db);
  });
  after(async () => { await db?.close(); });

  it("les déclencheurs du CRM sur les tables du moteur sont désactivés", async () => {
    const t = await state();
    assert.ok(t, "le déclencheur existe toujours (désactivé, pas supprimé)");
    assert.equal(t.tgenabled, "D");
    const live = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_trigger where tgname like 'trg\\_crm\\_sync\\_%' and tgenabled <> 'D'`);
    assert.equal(live[0].n, 0);
  });

  it("crm_sync_set(true) les rallume, crm_sync_set(false) les éteint", async () => {
    const on = await db.query<{ n: number }>("select public.crm_sync_set(true) as n");
    assert.ok(on[0].n > 30, `${on[0].n} déclencheurs`);
    assert.equal((await state()).tgenabled, "O");
    await db.query("select public.crm_sync_set(false)");
    assert.equal((await state()).tgenabled, "D");
  });
});
