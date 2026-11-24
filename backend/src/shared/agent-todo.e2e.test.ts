// Les suites à donner d'un agent (outil create_task) rangées dans le suivi :
// la mission « Suites à donner » est créée au premier besoin, une suite déjà
// ouverte n'est pas recréée, et la personne nommée la reçoit. Le vrai serveur
// auto-hébergé sur une base PGlite neuve, supabase-js en face.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute (les cas sans base
// tournent toujours).

const PORT = Number(process.env.TODO_E2E_PORT ?? 18797);
process.env.PLATFORM = "self";
process.env.DATABASE_URL = "pglite://memory";
process.env.JWT_SECRET = "e2e-secret-e2e-secret-e2e-secret-e2e-secret";
process.env.FUNCTIONS_URL = `http://localhost:${PORT}`;
process.env.STORAGE_DIR = `${process.env.TEMP ?? "/tmp"}/founderos-todo-e2e-${process.pid}`;
process.env.MGMT_PORT = "0";
delete process.env.LLM_UPSTREAM;
delete process.env.AUTH_SMTP_HOST;
delete process.env.RESEND_API_KEY;

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { sameTodo, TODO_PROJECT_NAME } from "../edge/_shared/agent-todo.ts";

const skip = process.env.PLATFORM_E2E === "0";

describe("deux suites disent-elles la même chose", () => {
  it("reconnaît les reformulations qu'un agent a notées en double (septembre 2026)", () => {
    const first = "Purger create_deliverable des prompts des 5 agents appelants";
    assert.ok(sameTodo(first, "Purger create_deliverable des prompts — identifier les 5 agents appelants"));
    assert.ok(sameTodo(first, "Purger create_deliverable des prompts des 5 agents concernés"));
    assert.ok(sameTodo(first, "purger CREATE_DELIVERABLE des prompts des 5 agents appelants"));
  });

  it("distingue deux suites différentes", () => {
    assert.ok(!sameTodo("Purger create_deliverable des prompts des 5 agents appelants",
      "Publier le rapport « Sources & données — Marché de l'IA 2026 »"));
    assert.ok(!sameTodo("Relancer le client Durand", "Relancer le fournisseur pour la facture de mars"));
  });
});

describe("create_task range les suites dans le suivi", { skip, timeout: 240_000 }, () => {
  let server: import("node:http").Server;
  let platform: import("../platform/platform.ts").Platform;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  let fileTodo: typeof import("../edge/_shared/agent-todo.ts").fileTodo;
  const id: Record<string, string> = {};
  const at = () => ({ workspaceId: id.ws, projectId: id.project, dashboardId: id.dash, agentId: id.agent, userId: null });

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
    ({ fileTodo } = await import("../edge/_shared/agent-todo.ts"));

    const anon = createClient(env.functionsUrl, env.supabaseAnonKey, opts);
    const su = await anon.auth.signUp({ email: `todo-${Date.now()}@example.com`, password: "correct horse battery staple" });
    assert.equal(su.error, null, su.error?.message);
    id.user = su.data.user!.id;

    const one = async (table: string, row: Record<string, unknown>) => {
      const { data, error } = await admin.from(table).insert(row).select("id").single();
      assert.equal(error, null, `${table} : ${error?.message}`);
      return data.id as string;
    };
    id.ws = await one("workspaces", { name: "Espace", slug: `espace-todo-${Date.now()}` });
    id.project = await one("projects", { workspace_id: id.ws, name: "Projet", slug: "projet" });
    await admin.from("workspace_members").upsert({ workspace_id: id.ws, user_id: id.user, role: "member" }, { onConflict: "workspace_id,user_id" });
    await admin.from("profiles").upsert({ id: id.user, full_name: "Camille Martin" });
    id.dash = await one("service_dashboards", { workspace_id: id.ws, project_id: id.project, name: "Support" });
    id.agent = await one("internal_agents", { workspace_id: id.ws, project_id: id.project, service_dashboard_id: id.dash, name: "Nova" });
  });

  after(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await platform.close();
  });

  const items = async () => {
    const { data } = await admin.from("pj_issues").select("id, name, priority, target_date, planned_by_agent, description_text, pj_project_id")
      .eq("workspace_id", id.ws).order("created_at");
    return data as Array<Record<string, string | null>>;
  };

  it("crée la mission « Suites à donner » de l'espace, avec l'item", async () => {
    const out = await fileTodo(admin, at(), {
      title: "Purger create_deliverable des prompts des 5 agents appelants", priority: "high", dueAt: "2026-12-01T09:00:00Z",
    });
    assert.match(out, /^Noté dans le suivi : SUIVI-1 /);
    const { data: projects } = await admin.from("pj_projects").select("id, name, identifier, dashboard_id").eq("project_id", id.project);
    assert.equal(projects.length, 1);
    assert.equal(projects[0].name, TODO_PROJECT_NAME);
    assert.equal(projects[0].dashboard_id, id.dash);
    const [it0] = await items();
    assert.equal(it0.priority, "high");
    assert.equal(it0.target_date, "2026-12-01");
    assert.equal(it0.planned_by_agent, id.agent, "on sait quel agent l'a notée");
  });

  it("une suite encore ouverte, reformulée, n'est pas recréée", async () => {
    const out = await fileTodo(admin, at(), { title: "Purger create_deliverable des prompts — identifier les 5 agents appelants" });
    assert.match(out, /^Déjà noté et encore ouvert : SUIVI-1 /);
    assert.equal((await items()).length, 1);
  });

  it("une suite terminée peut être notée à nouveau", async () => {
    const [first] = await items();
    await admin.from("pj_issues").update({ completed_at: new Date().toISOString() }).eq("id", first.id);
    const out = await fileTodo(admin, at(), { title: "Purger create_deliverable des prompts des 5 agents concernés" });
    assert.match(out, /^Noté dans le suivi : SUIVI-2 /);
  });

  it("la personne nommée la reçoit ; un nom inconnu reste dans la description", async () => {
    const out = await fileTodo(admin, at(), { title: "Valider le devis du fournisseur", assignee: "Camille Martin" });
    assert.match(out, /, assigné à Camille Martin\./, out);
    const item = (await items()).find((i) => i.name === "Valider le devis du fournisseur")!;
    const { data: who } = await admin.from("pj_issue_assignees").select("user_id").eq("issue_id", item.id);
    assert.deepEqual(who.map((w: { user_id: string }) => w.user_id), [id.user]);

    await fileTodo(admin, at(), { title: "Appeler le cabinet comptable", assignee: "Dominique" });
    const other = (await items()).find((i) => i.name === "Appeler le cabinet comptable")!;
    assert.match(other.description_text ?? "", /Pour : Dominique/);
  });

  it("toutes les suites de l'espace vont dans la même mission", async () => {
    const all = await items();
    assert.equal(new Set(all.map((i) => i.pj_project_id)).size, 1);
  });
});
