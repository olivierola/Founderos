// Les réunions en base (0330) : les tables, leurs contraintes, la lecture par
// qui a accès à l'agent (et personne d'autre), le déclencheur « ambient » des
// canaux — sur une base PGlite neuve, socle + toutes les migrations.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, describe, it } from "node:test";
import { asRole, openDb, type Db } from "../platform/db.ts";
import { migrateDatabase } from "../platform/migrate.ts";

const skip = process.env.PLATFORM_E2E === "0";

describe("réunions des agents : schéma 0330", { skip, timeout: 240_000 }, () => {
  let db: Db;
  const id: Record<string, string> = {};
  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params))[0];
  const asUser = <T>(user: string, fn: (q: Db) => Promise<T>) =>
    asRole(db, { role: "authenticated", sub: user }, (q) => fn(q as Db));

  before(async () => {
    db = await openDb("pglite://memory");
    await migrateDatabase(db);
    id.member = randomUUID();
    id.outsider = randomUUID();
    for (const u of [id.member, id.outsider]) {
      await db.command("insert into auth.users (id, email, aud, role) values ($1, $2, 'authenticated', 'authenticated')", [u, `${u}@example.com`]);
    }
    id.ws = (await one<{ id: string }>("insert into public.workspaces (name, slug) values ('Espace', 'espace-meet') returning id"))!.id;
    id.project = (await one<{ id: string }>("insert into public.projects (workspace_id, name, slug) values ($1, 'Projet', 'projet') returning id", [id.ws]))!.id;
    await db.command("insert into public.workspace_members (workspace_id, user_id, role) values ($1, $2, 'member')", [id.ws, id.member]);
    id.agent = (await one<{ id: string }>(
      "insert into public.internal_agents (workspace_id, project_id, name) values ($1, $2, 'Léa') returning id", [id.ws, id.project]))!.id;
  });

  it("l'agent porte la fonction, éteinte par défaut", async () => {
    const a = await one<{ meeting_enabled: boolean; meeting_settings: Record<string, unknown> }>(
      "select meeting_enabled, meeting_settings from public.internal_agents where id = $1", [id.agent]);
    assert.equal(a!.meeting_enabled, false);
    assert.deepEqual(a!.meeting_settings, {});
  });

  it("une réunion, ses participants, ses énoncés, ses décisions et son compte rendu", async () => {
    id.meeting = (await one<{ id: string }>(
      `insert into public.agent_meetings (agent_id, workspace_id, project_id, platform, meeting_url, title, invited_by)
       values ($1, $2, $3, 'meet', 'https://meet.google.com/abc-defg-hij', 'Point hebdo', $4) returning id`,
      [id.agent, id.ws, id.project, id.member]))!.id;
    const m = await one<{ status: string; transport: string; speaking_mode: string; confidentiality: string; muted: boolean }>(
      "select status, transport, speaking_mode, confidentiality, muted from public.agent_meetings where id = $1", [id.meeting]);
    assert.deepEqual(m, { status: "scheduled", transport: "browser", speaking_mode: "on_demand", confidentiality: "internal", muted: false });

    await db.command("insert into public.agent_meeting_participants (meeting_id, external_ref, display_name, is_host) values ($1, 'p1', 'Marc', true)", [id.meeting]);
    await db.command("insert into public.agent_meeting_utterances (meeting_id, speaker_name, text) values ($1, 'Marc', 'Léa, tu as les chiffres ?')", [id.meeting]);
    await db.command("insert into public.agent_meeting_utterances (meeting_id, speaker_name, by_agent, text, interrupted) values ($1, 'Léa', true, 'Oui, je', true)", [id.meeting]);
    await db.command("insert into public.agent_meeting_events (meeting_id, kind, reason, latency_ms) values ($1, 'spoke', 'interpellé', 1400)", [id.meeting]);
    await db.command("insert into public.agent_meeting_outputs (meeting_id, kind, text, owner_name) values ($1, 'action', 'Envoyer le devis', 'Marc')", [id.meeting]);

    // Un même participant n'entre qu'une fois.
    await assert.rejects(
      db.command("insert into public.agent_meeting_participants (meeting_id, external_ref, display_name) values ($1, 'p1', 'Marc bis')", [id.meeting]));
    // Les valeurs hors liste sont refusées.
    await assert.rejects(db.command("update public.agent_meetings set status = 'perdue' where id = $1", [id.meeting]));
    await assert.rejects(db.command("update public.agent_meetings set speaking_mode = 'bavard' where id = $1", [id.meeting]));
    await assert.rejects(db.command("update public.agent_meetings set transport = 'recall' where id = $1", [id.meeting]));
    await assert.rejects(db.command("insert into public.agent_meeting_outputs (meeting_id, kind, text) values ($1, 'idee', 'x')", [id.meeting]));
  });

  it("un événement d'agenda ne crée qu'une réunion par créneau", async () => {
    const at = "2026-12-01T14:00:00Z";
    const ins = () => db.command(
      `insert into public.agent_meetings (agent_id, platform, meeting_url, scheduled_at, external_event_uid)
       values ($1, 'teams', 'https://teams.microsoft.com/l/meetup-join/x', $2, 'evt-1')`, [id.agent, at]);
    await ins();
    await assert.rejects(ins());
    // La même série, un autre jour : une autre réunion.
    await db.command(
      `insert into public.agent_meetings (agent_id, platform, scheduled_at, external_event_uid) values ($1, 'teams', $2, 'evt-1')`,
      [id.agent, "2026-12-08T14:00:00Z"]);
  });

  it("qui a accès à l'agent lit tout ; un inconnu ne lit rien ; personne n'écrit hors du backend", async () => {
    const seen = await asUser(id.member, async (q) => ({
      meetings: (await q.query("select id from public.agent_meetings where id = $1", [id.meeting])).length,
      participants: (await q.query("select id from public.agent_meeting_participants where meeting_id = $1", [id.meeting])).length,
      utterances: (await q.query("select id from public.agent_meeting_utterances where meeting_id = $1", [id.meeting])).length,
      events: (await q.query("select id from public.agent_meeting_events where meeting_id = $1", [id.meeting])).length,
      outputs: (await q.query("select id from public.agent_meeting_outputs where meeting_id = $1", [id.meeting])).length,
    }));
    assert.deepEqual(seen, { meetings: 1, participants: 1, utterances: 2, events: 1, outputs: 1 });

    const hidden = await asUser(id.outsider, async (q) => ({
      meetings: (await q.query("select id from public.agent_meetings").catch(() => [])).length,
      utterances: (await q.query("select id from public.agent_meeting_utterances").catch(() => [])).length,
    }));
    assert.deepEqual(hidden, { meetings: 0, utterances: 0 });

    // Même un membre n'écrit pas directement : tout passe par /meeting/v1.
    const wrote = await asUser(id.member, (q) =>
      q.command("update public.agent_meetings set muted = true where id = $1", [id.meeting]).catch(() => 0));
    assert.equal(wrote, 0);
    const still = await one<{ muted: boolean }>("select muted from public.agent_meetings where id = $1", [id.meeting]);
    assert.equal(still!.muted, false);
  });

  it("les canaux acceptent le mode « ambient »", async () => {
    const ch = await one<{ id: string }>(
      `insert into public.internal_agent_channels (workspace_id, project_id, agent_id, provider, external_team_id, trigger)
       values ($1, $2, $3, 'slack', 'T1', 'ambient') returning id`, [id.ws, id.project, id.agent]);
    assert.ok(ch!.id);
    await assert.rejects(db.command("update public.internal_agent_channels set trigger = 'toujours' where id = $1", [ch!.id]));
  });

  it("la boîte « À valider » montre ce qui demande quelqu'un (0331)", async () => {
    await db.command(
      `insert into public.workspace_subscriptions (workspace_id, plan_code) values ($1, 'enterprise')
       on conflict (workspace_id) do update set plan_code = 'enterprise'`, [id.ws]);
    const dash = (await one<{ id: string }>(
      "insert into public.service_dashboards (workspace_id, project_id, name) values ($1, $2, 'Opérations') returning id", [id.ws, id.project]))!.id;
    const agent = (await one<{ id: string }>(
      "insert into public.internal_agents (workspace_id, project_id, service_dashboard_id, name) values ($1, $2, $3, 'Nina') returning id",
      [id.ws, id.project, dash]))!.id;
    const meeting = async (status: string, extra: Record<string, unknown> = {}) => (await one<{ id: string }>(
      `insert into public.agent_meetings (agent_id, workspace_id, project_id, platform, title, status, summary, error, ended_at)
       values ($1, $2, $3, 'teams', $4, $5, $6, $7, $8) returning id`,
      [agent, id.ws, id.project, `Réunion ${status}`, status, extra.summary ?? null, extra.error ?? null, extra.ended_at ?? null]))!.id;
    const waiting = await meeting("waiting_room");
    const failed = await meeting("failed", { error: "entrée refusée par la réunion" });
    const withActions = await meeting("ended", { summary: "On livre jeudi.", ended_at: new Date().toISOString() });
    const done = await meeting("ended", { summary: "Rien à faire.", ended_at: new Date().toISOString() });
    const old = await meeting("ended", { summary: "Vieux.", ended_at: new Date(Date.now() - 10 * 86_400_000).toISOString() });
    await meeting("scheduled");
    for (const m of [withActions, old]) {
      await db.command("insert into public.agent_meeting_outputs (meeting_id, kind, text) values ($1, 'action', 'Envoyer le devis')", [m]);
    }
    await db.command("insert into public.agent_meeting_outputs (meeting_id, kind, text, status) values ($1, 'action', 'Fait', 'filed')", [done]);

    type Item = { kind: string; ref_id: string; title: string; body: string | null; meta: Record<string, unknown> };
    const inbox = () => asUser(id.member, (q) => q.query<Item>("select kind, ref_id, title, body, meta from public.sd_collaborator_inbox($1)", [dash]));
    const items = (await inbox()).filter((i) => i.kind === "meeting");
    const byRef = new Map(items.map((i) => [i.ref_id, i]));
    assert.deepEqual(new Set(byRef.keys()), new Set([waiting, failed, withActions]));
    assert.equal(byRef.get(waiting)!.meta.state, "waiting_room");
    assert.equal(byRef.get(failed)!.meta.state, "failed");
    assert.equal(byRef.get(failed)!.body, "entrée refusée par la réunion");
    assert.equal(byRef.get(withActions)!.meta.state, "report");
    assert.equal(byRef.get(withActions)!.meta.open_actions, 1);
    assert.equal(byRef.get(withActions)!.body, "On livre jeudi.");

    // Écartée, elle disparaît pour cette personne.
    await asUser(id.member, (q) => q.command(
      "insert into public.sd_inbox_dismissals (user_id, kind, ref_id) values ($1, 'meeting', $2)", [id.member, failed]));
    assert.ok(!(await inbox()).some((i) => i.ref_id === failed));
    // Un inconnu ne voit rien.
    const outsider = await asRole(db, { role: "authenticated", sub: id.outsider }, (q) =>
      q.query("select kind from public.sd_collaborator_inbox($1) where kind = 'meeting'", [dash]).catch(() => []));
    assert.equal(outsider.length, 0);
  });

  it("les e-mails des membres : pour le backend seulement ; la date d'effacement d'une transcription", async () => {
    const emails = await db.query<{ workspace_member_emails: string }>("select * from public.workspace_member_emails($1)", [id.ws]);
    assert.deepEqual(emails.map((e) => Object.values(e)[0]), [`${id.member}@example.com`]);
    // Un utilisateur connecté, même membre, ne l'appelle pas.
    await assert.rejects(asUser(id.member, (q) => q.query("select * from public.workspace_member_emails($1)", [id.ws])));
    const col = await one<{ transcript_purged_at: string | null }>("select transcript_purged_at from public.agent_meetings where id = $1", [id.meeting]);
    assert.equal(col!.transcript_purged_at, null);
  });

  it("les tables suivent le direct", async () => {
    const rows = await db.query<{ tablename: string }>(
      "select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'agent_meeting%' order by 1");
    assert.deepEqual(rows.map((r) => r.tablename), [
      "agent_meeting_events", "agent_meeting_outputs", "agent_meeting_participants", "agent_meeting_utterances", "agent_meetings",
    ]);
  });
});
