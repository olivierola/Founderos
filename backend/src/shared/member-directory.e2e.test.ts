// L'annuaire des membres (0327) : un membre de l'organisation y lit le nom,
// l'e-mail et le rôle de chacun ; quelqu'un d'extérieur n'y lit rien. Et deux
// appels de l'écran Organisation qui échouaient : user_permissions (une
// fonction à une seule colonne de sortie, mal servie par la couche REST
// locale) et billing_entitlements (0328). Le vrai serveur auto-hébergé sur une
// base PGlite neuve, supabase-js en face.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

const PORT = Number(process.env.DIRECTORY_E2E_PORT ?? 18799);
process.env.PLATFORM = "self";
process.env.DATABASE_URL = "pglite://memory";
process.env.JWT_SECRET = "e2e-secret-e2e-secret-e2e-secret-e2e-secret";
process.env.FUNCTIONS_URL = `http://localhost:${PORT}`;
process.env.STORAGE_DIR = `${process.env.TEMP ?? "/tmp"}/founderos-directory-e2e-${process.pid}`;
process.env.MGMT_PORT = "0";
delete process.env.LLM_UPSTREAM;
delete process.env.AUTH_SMTP_HOST;
delete process.env.RESEND_API_KEY;

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

const skip = process.env.PLATFORM_E2E === "0";

describe("annuaire des membres d'une organisation (0327)", { skip, timeout: 240_000 }, () => {
  let server: import("node:http").Server;
  let platform: import("../platform/platform.ts").Platform;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const as: Record<string, any> = {};
  const id: Record<string, string> = {};
  const stamp = Date.now();

  before(async () => {
    const { env } = await import("../env.ts");
    const { startPlatform } = await import("../platform/platform.ts");
    const { createServer } = await import("../server.ts");
    const { createClient } = await import("@supabase/supabase-js");
    platform = await startPlatform({
      ...env.platform!, publicUrl: env.functionsUrl, anonKey: env.supabaseAnonKey, serviceKey: env.supabaseServiceRoleKey,
      workers: false,
    }, () => {});
    server = createServer(undefined, { platform });
    await new Promise<void>((r) => server.listen(PORT, r));
    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    admin = createClient(env.functionsUrl, env.supabaseServiceRoleKey, opts);
    for (const who of ["camille", "dominique", "intrus"]) {
      const c = createClient(env.functionsUrl, env.supabaseAnonKey, opts);
      const su = await c.auth.signUp({ email: `${who}-${stamp}@example.com`, password: "correct horse battery staple" });
      assert.equal(su.error, null, su.error?.message);
      id[who] = su.data.user!.id;
      as[who] = c;
    }
    const { data: ws } = await admin.from("workspaces").insert({ name: "Espace", slug: `espace-dir-${stamp}` }).select("id").single();
    id.ws = ws.id;
    await admin.from("workspace_members").upsert([
      { workspace_id: id.ws, user_id: id.camille, role: "owner" },
      { workspace_id: id.ws, user_id: id.dominique, role: "member" },
    ], { onConflict: "workspace_id,user_id" });
    await admin.from("profiles").upsert({ id: id.camille, full_name: "Camille Martin" });
    const { data: pr } = await admin.from("projects").insert({ workspace_id: id.ws, name: "Projet", slug: `projet-dir-${stamp}` }).select("id").single();
    id.project = pr.id;
  });

  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await platform.close();
  });

  it("un membre lit le nom, l'e-mail et le rôle de chacun", async () => {
    const { data, error } = await as.dominique.rpc("workspace_member_directory", { p_workspace: id.ws });
    assert.equal(error, null, error?.message);
    const byId = new Map((data as Array<{ user_id: string; role: string; full_name: string | null; email: string }>).map((m) => [m.user_id, m]));
    assert.equal(byId.size, 2);
    assert.equal(byId.get(id.camille)?.full_name, "Camille Martin");
    assert.equal(byId.get(id.camille)?.role, "owner");
    assert.equal(byId.get(id.dominique)?.email, `dominique-${stamp}@example.com`);
  });

  it("quelqu'un d'extérieur n'y lit rien", async () => {
    const { data, error } = await as.intrus.rpc("workspace_member_directory", { p_workspace: id.ws });
    assert.equal(error, null);
    assert.deepEqual(data, []);
  });

  it("une fonction à une seule colonne de sortie rend des objets, comme PostgREST", async () => {
    const { data, error } = await as.camille.rpc("user_permissions", { p_user: id.camille, p_project: id.project });
    assert.equal(error, null, error?.message);
    assert.ok(Array.isArray(data) && data.length > 0, "la propriétaire a toutes les permissions");
    assert.equal(typeof (data as Array<{ permission_key: string }>)[0].permission_key, "string");
  });

  it("les droits de l'offre se chargent (0328 : les agents planifiés)", async () => {
    const { data, error } = await as.camille.rpc("billing_entitlements", { p_workspace: id.ws });
    assert.equal(error, null, error?.message);
    assert.ok(data && typeof data === "object");
    const { data: n, error: e2 } = await admin.rpc("billing_resource_count", { p_workspace: id.ws, p_metric: "scheduled_agents" });
    assert.equal(e2, null, e2?.message);
    assert.equal(Number(n), 0);
  });

  it("une fonction sans paramètre, ou appelée avec des arguments null, répond", async () => {
    const staff = await as.camille.rpc("is_platform_staff");
    assert.equal(staff.error, null, staff.error?.message);
    assert.equal(typeof staff.data, "boolean");
    const sso = await as.intrus.rpc("sso_login_options");
    assert.equal(sso.error, null, sso.error?.message);
    const nul = await as.camille.rpc("user_permissions", { p_user: null, p_project: null });
    assert.equal(nul.error, null, nul.error?.message);
    assert.deepEqual(nul.data, []);
  });

  it("l'ancienne lecture par profiles est bien impossible (ce que 0327 remplace)", async () => {
    const { error } = await as.dominique.from("workspace_members")
      .select("user_id, profiles:profiles!workspace_members_user_id_fkey(email, full_name)").eq("workspace_id", id.ws);
    assert.ok(error, "la requête des quatre écrans échouait");
  });
});
