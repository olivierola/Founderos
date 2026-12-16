// NOYAU VERROUILLÉ. L'administration de la base par Cyberlogie (onglet Base de
// données) : tables, lignes, requêtes en LECTURE SEULE, migrations, sauvegarde.
// Depuis 1.1.0 : quelques actions d'administration du SaaS (onglets Business),
// chacune tracée dans le journal d'audit.
// Fermée sans CYBER_ADMIN_TOKEN ; le même code sert PGlite et Postgres.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { getRawClient, type RawClient } from "./db";

export function adminAuthorized(req: Request): boolean {
  const token = env().CYBER_ADMIN_TOKEN;
  if (!token) return false;
  const got = Buffer.from((req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(token);
  return got.length === want.length && timingSafeEqual(got, want);
}

type Row = Record<string, unknown>;

async function run(raw: RawClient, text: string, params: unknown[] = []): Promise<{ rows: Row[]; fields: string[] }> {
  if (raw.kind === "pglite") {
    const r = await raw.client.query<Row>(text, params);
    return { rows: r.rows, fields: r.fields.map((f) => f.name) };
  }
  const rows = (await raw.client.unsafe(text, params as never[])) as unknown as Row[];
  return { rows: [...rows], fields: rows.length ? Object.keys(rows[0]!) : [] };
}

/** Une requête de l'utilisateur, dans une transaction en lecture seule, une seule instruction. */
export async function readOnlyQuery(text: string, limit = 500) {
  const raw = getRawClient()!;
  const q = text.trim().replace(/;\s*$/, "");
  if (!q || q.includes(";")) throw new Error("Une seule instruction, sans « ; » au milieu.");
  if (raw.kind === "pglite") {
    await raw.client.exec("begin read only");
    try {
      const r = await run(raw, q);
      return { ...r, rows: r.rows.slice(0, limit), truncated: r.rows.length > limit };
    } finally {
      await raw.client.exec("rollback");
    }
  }
  const rows = await raw.client.begin("read only", (tx) => tx.unsafe(q)) as unknown as Row[];
  return { rows: [...rows].slice(0, limit), fields: rows.length ? Object.keys(rows[0]!) : [], truncated: rows.length > limit };
}

export async function listTables() {
  const raw = getRawClient()!;
  const { rows } = await run(raw, `select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`);
  const cols = await run(raw, `select table_name, column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`);
  const out = [];
  for (const r of rows) {
    const name = String(r.name);
    const c = await run(raw, `select count(*)::int as n from "${name.replace(/"/g, '""')}"`);
    out.push({
      name,
      rows: Number(c.rows[0]?.n ?? 0),
      columns: cols.rows.filter((x) => x.table_name === name).map((x) => ({ name: String(x.column_name), type: String(x.data_type), nullable: x.is_nullable === "YES" })),
    });
  }
  return out;
}

export async function tableRows(table: string, limit = 50, offset = 0) {
  const tables = (await listTables()).map((t) => t.name);
  if (!tables.includes(table)) throw new Error("Table inconnue");
  const raw = getRawClient()!;
  return run(raw, `select * from "${table.replace(/"/g, '""')}" limit $1 offset $2`, [Math.min(limit, 500), Math.max(0, offset)]);
}

export async function migrations() {
  const raw = getRawClient()!;
  const applied = await run(raw, `select hash, created_at from drizzle.__drizzle_migrations order by created_at`).catch(() => ({ rows: [] as Row[], fields: [] }));
  const journal = JSON.parse(await readFile(path.resolve("drizzle/meta/_journal.json"), "utf8").catch(() => '{"entries":[]}')) as { entries: Array<{ tag: string; when: number }> };
  const appliedWhen = new Set(applied.rows.map((r) => Number(r.created_at)));
  return journal.entries.map((e) => ({ tag: e.tag, when: e.when, applied: appliedWhen.has(e.when) }));
}

/** Une sauvegarde complète (PGlite : le dossier de données, tar.gz). Postgres : sauvegardes du service managé. */
export async function backup(): Promise<Blob | null> {
  const raw = getRawClient()!;
  if (raw.kind !== "pglite") return null;
  return raw.client.dumpDataDir("gzip");
}

export type AdminAction =
  | { action: "user_ban"; user_id: string; reason?: string }
  | { action: "user_unban"; user_id: string }
  | { action: "set_plan"; organization_id: string; plan: string };

/** Une action d'administration demandée depuis Cyberlogie (Business › Clients). */
export async function adminAction(body: Record<string, unknown>) {
  const raw = getRawClient()!;
  const a = body as AdminAction;
  const audit = (action: string, target: string, metadata: Record<string, unknown>, org: string | null = null) =>
    run(raw, `insert into audit_log (id, organization_id, actor_id, action, target, metadata) values ($1, $2, $3, $4, $5, $6)`, [randomUUID(), org, "cyberlogie", action, target, JSON.stringify(metadata)]);
  switch (a.action) {
    case "user_ban": {
      const r = await run(raw, `update "user" set banned = true, ban_reason = $2 where id = $1 returning id`, [String(a.user_id), String(a.reason ?? "Suspendu par l'administration").slice(0, 300)]);
      if (!r.rows.length) throw new Error("Utilisateur introuvable");
      await run(raw, `delete from session where user_id = $1`, [String(a.user_id)]);
      await audit("admin.user_ban", String(a.user_id), { reason: a.reason ?? null });
      return { ok: true };
    }
    case "user_unban": {
      const r = await run(raw, `update "user" set banned = false, ban_reason = null, ban_expires = null where id = $1 returning id`, [String(a.user_id)]);
      if (!r.rows.length) throw new Error("Utilisateur introuvable");
      await audit("admin.user_unban", String(a.user_id), {});
      return { ok: true };
    }
    case "set_plan": {
      const plan = String(a.plan);
      if (!["free", "pro", "business"].includes(plan)) throw new Error("Plan inconnu");
      const org = await run(raw, `select id from organization where id = $1`, [String(a.organization_id)]);
      if (!org.rows.length) throw new Error("Organisation introuvable");
      await run(raw, `insert into subscription (id, organization_id, plan, status, updated_at) values ($1, $2, $3, 'active', now())
        on conflict (organization_id) do update set plan = excluded.plan, status = 'active', updated_at = now()`, [randomUUID(), String(a.organization_id), plan]);
      await audit("admin.set_plan", String(a.organization_id), { plan }, String(a.organization_id));
      return { ok: true };
    }
    default:
      throw new Error("Action inconnue");
  }
}
