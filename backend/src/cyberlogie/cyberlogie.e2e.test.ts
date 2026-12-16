// Cyberlogie de bout en bout, sur le vrai serveur auto-hébergé (base PGlite
// neuve) et le vrai template Cyber Base : création d'une application (copie,
// git, npm ci), une tâche (un exécutant simulé tient lieu d'agent), la CI de la
// branche (typecheck, tests, build), la revue, la fusion, le déploiement
// automatique en staging, la production sur validation, le retour arrière, le
// routeur par nom d'hôte, un domaine, les variables, la base et sa sauvegarde.
//
// Lent (npm ci, plusieurs builds Next : ~10 min) et il lance des processus
// Node : CYBERLOGIE_E2E=1 pour le lancer.

import os from "node:os";
import path from "node:path";

const PORT = Number(process.env.CYBERLOGIE_E2E_PORT ?? 18_871);
const PROXY = PORT + 19;
const DATA = path.join(os.tmpdir(), `cyberlogie-e2e-${process.pid}`);
process.env.PLATFORM = "self";
process.env.DATABASE_URL = "pglite://memory";
process.env.JWT_SECRET = "e2e-secret-e2e-secret-e2e-secret-e2e-secret";
process.env.FUNCTIONS_URL = `http://localhost:${PORT}`;
process.env.STORAGE_DIR = path.join(DATA, "storage");
process.env.MGMT_PORT = "0";
process.env.HARNESS_AGENTS = "0";
process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.CYBERLOGIE_DIR = DATA;
process.env.CYBERLOGIE_PROXY_PORT = String(PROXY);
process.env.CYBERLOGIE_PORTS = `${PORT + 30}-${PORT + 99}`;
delete process.env.GITEA_URL;
delete process.env.GITEA_TOKEN;
delete process.env.AUTH_SMTP_HOST;
delete process.env.RESEND_API_KEY;

import assert from "node:assert/strict";
import http from "node:http";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";

const skip = process.env.CYBERLOGIE_E2E !== "1";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(label: string, fn: () => Promise<T | null | undefined | false>, ms: number): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  for (;;) {
    try { const v = await fn(); if (v) return v as T; last = v; } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`${label} : jamais atteint (${last instanceof Error ? last.message : JSON.stringify(last)?.slice(0, 400)})`);
    await wait(1000);
  }
}

/** Une requête au routeur avec un nom d'hôte (*.localhost ne résout pas dans Node). */
function viaProxy(host: string, p: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PROXY, path: p, headers: { host } }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("Cyberlogie : du template à la production", { skip, timeout: 30 * 60_000 }, () => {
  let server: http.Server;
  let platform: import("../platform/platform.ts").Platform;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  let token = "";
  const id: Record<string, string> = {};
  const stamp = Date.now();
  const api = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(`http://localhost:${PORT}/cyberlogie/v1${p}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({})) as Record<string, any>;
    return { status: r.status, data };
  };

  before(async () => {
    await mkdir(DATA, { recursive: true });
    const { env } = await import("../env.ts");
    const { startPlatform } = await import("../platform/platform.ts");
    const { createServer } = await import("../server.ts");
    const { createClient } = await import("@supabase/supabase-js");
    platform = await startPlatform({ ...env.platform!, publicUrl: env.functionsUrl, anonKey: env.supabaseAnonKey, serviceKey: env.supabaseServiceRoleKey, workers: false }, () => {});
    server = createServer(undefined, { platform });
    await new Promise<void>((r) => server.listen(PORT, r));
    const { startCyberlogie } = await import("./service.ts");
    await startCyberlogie();
    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    admin = createClient(env.functionsUrl, env.supabaseServiceRoleKey, opts);
    const c = createClient(env.functionsUrl, env.supabaseAnonKey, opts);
    const su = await c.auth.signUp({ email: `dev-${stamp}@example.com`, password: "correct horse battery staple" });
    assert.equal(su.error, null, su.error?.message);
    id.user = su.data.user!.id;
    token = su.data.session!.access_token;
    const outsider = await createClient(env.functionsUrl, env.supabaseAnonKey, opts).auth.signUp({ email: `out-${stamp}@example.com`, password: "correct horse battery staple" });
    id.outsiderToken = outsider.data.session!.access_token;
    id.ws = (await admin.from("workspaces").insert({ name: "Espace", slug: `espace-cl-${stamp}` }).select("id").single()).data.id;
    await admin.from("workspace_members").upsert([{ workspace_id: id.ws, user_id: id.user, role: "owner" }]);
    id.agent = (await admin.from("internal_agents").insert({ workspace_id: id.ws, name: "Ada", persona: "Rigoureuse.", created_by: id.user }).select("id").single()).data.id;
    // L'exécutant simulé : il écrit une fonctionnalité et son test, ou touche le noyau si on le lui demande.
    const { setTaskWorker } = await import("./agents.ts");
    setTaskWorker(async (ctx) => {
      if (ctx.task.prompt.includes("NOYAU")) {
        await writeFile(path.join(ctx.wt, "src/core/ids.ts"), "export const newId = () => 'x';\nexport const sha256 = (s: string) => s;\n");
        return { lastText: "J'ai touché au noyau.", failure: null, cost: 0, model: "fake" };
      }
      await mkdir(path.join(ctx.wt, "src/features/hello"), { recursive: true });
      await writeFile(path.join(ctx.wt, "src/features/hello/greet.ts"), "export const greet = (name: string) => `Bonjour ${name}`;\n");
      await writeFile(path.join(ctx.wt, "tests/unit/hello.test.ts"), "import { expect, it } from \"vitest\";\nimport { greet } from \"@/features/hello/greet\";\n\nit(\"salue\", () => { expect(greet(\"Ada\")).toBe(\"Bonjour Ada\"); });\n");
      return { lastText: "Fonctionnalité hello ajoutée, avec son test.", failure: null, cost: 0, model: "fake" };
    });
  });

  after(async () => {
    const { stopCyberlogie } = await import("./service.ts");
    await stopCyberlogie().catch(() => {});
    server?.closeAllConnections?.();
    await new Promise<void>((r) => server?.close(() => r()) ?? r());
    await platform?.close().catch(() => {});
    await rm(DATA, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  });

  it("refuse qui n'est pas de l'espace de travail", async () => {
    const r = await fetch(`http://localhost:${PORT}/cyberlogie/v1/apps?workspace_id=${id.ws}`, { headers: { Authorization: `Bearer ${id.outsiderToken}` } });
    assert.equal(r.status, 403);
  });

  it("liste le template et crée une application depuis lui", async () => {
    const t = await api("GET", "/templates");
    assert.ok(t.data.templates.some((x: { id: string }) => x.id === "cyber-base"));
    const c = await api("POST", "/apps", { workspace_id: id.ws, name: "Mon CRM", description: "Un CRM", agents: [{ agent_id: id.agent, role: "fullstack" }] });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    id.app = c.data.app.id;
    assert.equal(c.data.app.slug, "mon-crm");
    const ready = await until("application prête", async () => {
      const a = await api("GET", `/apps/${id.app}`);
      if (a.data.app?.status === "error") throw new Error(a.data.app.status_detail);
      return a.data.app?.status === "ready" ? a.data : null;
    }, 8 * 60_000);
    assert.equal(ready.team.length, 1);
    const envs = await api("GET", `/apps/${id.app}/environments`);
    assert.deepEqual(envs.data.environments.map((e: { kind: string }) => e.kind).sort(), ["preview", "production", "staging"]);
    for (const e of envs.data.environments) id[`env_${e.kind}`] = e.id;
    const files = await api("GET", `/apps/${id.app}/tree`);
    assert.ok(files.data.entries.some((e: { path: string }) => e.path === "src/core/auth.ts"));
    const vars = await api("GET", `/apps/${id.app}/vars`);
    assert.ok(vars.data.vars.some((v: { key: string; value: string | null }) => v.key === "BETTER_AUTH_SECRET" && v.value === null), "secret masqué");
  });

  it("une tâche : branche, exécutant, CI verte, revue, puis fusion", async () => {
    const c = await api("POST", `/apps/${id.app}/tasks`, { title: "Ajouter un message d'accueil", prompt: "Une fonction greet et son test.", role: "fullstack" });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    id.task = c.data.task.id;
    const t = await until("tâche en revue", async () => {
      const r = await api("GET", `/tasks/${id.task}`);
      if (r.data.task?.status === "failed") throw new Error(r.data.task.error);
      return r.data.task?.status === "review" ? r.data : null;
    }, 15 * 60_000);
    assert.equal(t.ci?.status, "passed", JSON.stringify(t.ci?.steps?.map((s: { name: string; status: string; output?: string }) => [s.name, s.status, s.status === "failed" ? s.output?.slice(-800) : ""])));
    assert.equal(t.task.files_changed, 2);
    assert.deepEqual(t.task.locked_violations, []);
    assert.equal(t.task.agent_id, id.agent);
    assert.ok(t.events.some((e: { text: string }) => /Ada commence/.test(e.text)));
    const d = await api("GET", `/tasks/${id.task}/diff`);
    assert.match(d.data.diff, /src\/features\/hello\/greet\.ts/);
    const ok = await api("POST", `/tasks/${id.task}/approve`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.task.status, "merged");
    const commits = await api("GET", `/apps/${id.app}/commits`);
    assert.match(commits.data.commits[0].subject, /Fusion : Ajouter un message d'accueil/);
  });

  it("le noyau verrouillé arrête la fusion sans validation explicite", async () => {
    const c = await api("POST", `/apps/${id.app}/tasks`, { title: "Toucher au noyau", prompt: "NOYAU", role: "fullstack" });
    id.coreTask = c.data.task.id;
    const t = await until("tâche noyau en revue", async () => {
      const r = await api("GET", `/tasks/${id.coreTask}`);
      return r.data.task?.status === "review" ? r.data : null;
    }, 15 * 60_000);
    assert.deepEqual(t.task.locked_violations, ["src/core/ids.ts"]);
    const refused = await api("POST", `/tasks/${id.coreTask}/approve`, {});
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, /noyau verrouillé/);
    const rej = await api("POST", `/tasks/${id.coreTask}/reject`, { note: "pas le noyau" });
    assert.equal(rej.data.task.status, "rejected");
  });

  it("la fusion déploie staging, servi par le routeur et sain", async () => {
    const env = await until("staging en ligne", async () => {
      const r = await api("GET", `/apps/${id.app}/environments`);
      const s = r.data.environments.find((e: { kind: string }) => e.kind === "staging");
      const last = s?.deployments?.[0];
      if (last?.status === "failed") {
        const full = await api("GET", `/deployments/${last.id}`);
        throw new Error(full.data.deployment.log.slice(-1500));
      }
      return s?.status === "running" && last?.status === "live" ? s : null;
    }, 15 * 60_000);
    id.dep1 = env.deployments[0].id;
    const h = await viaProxy("staging--mon-crm.localhost", "/api/health");
    assert.equal(h.status, 200, h.body);
    assert.equal(JSON.parse(h.body).db, true);
    const home = await viaProxy("staging--mon-crm.localhost", "/");
    assert.match(home.body, /production/i);
  });

  it("la base de staging : tables, requête en lecture seule, migrations, sauvegarde", async () => {
    const t = await api("POST", `/environments/${id.env_staging}/db`, { op: "tables" });
    assert.equal(t.status, 200, JSON.stringify(t.data));
    assert.ok(t.data.tables.some((x: { name: string }) => x.name === "user"));
    const q = await api("POST", `/environments/${id.env_staging}/db`, { op: "query", sql: "select count(*)::int as n from organization" });
    assert.equal(q.data.rows[0].n, 0);
    const w = await api("POST", `/environments/${id.env_staging}/db`, { op: "query", sql: "drop table note" });
    assert.equal(w.status, 400);
    const m = await api("POST", `/environments/${id.env_staging}/db`, { op: "migrations" });
    assert.ok(m.data.migrations.every((x: { applied: boolean }) => x.applied));
    const b = await api("POST", `/environments/${id.env_staging}/backups`, {});
    assert.equal(b.status, 200, JSON.stringify(b.data));
    assert.ok(b.data.size > 1000);
    const list = await api("GET", `/environments/${id.env_staging}/backups`);
    assert.equal(list.data.backups.length, 1);
  });

  it("un domaine local, vérifié d'office, routé vers staging", async () => {
    const d = await api("POST", `/apps/${id.app}/domains`, { environment_id: id.env_staging, hostname: "crm-demo.localhost" });
    assert.equal(d.data.domain.status, "verified");
    const h = await viaProxy("crm-demo.localhost", "/api/health");
    assert.equal(h.status, 200);
    const bad = await api("POST", `/apps/${id.app}/domains`, { environment_id: id.env_staging, hostname: "pas un domaine" });
    assert.equal(bad.status, 400);
  });

  it("les variables : écrites chiffrées, masquées si secrètes", async () => {
    assert.equal((await api("PUT", `/apps/${id.app}/vars`, { key: "APP_NAME", value: "CRM Démo", is_secret: false })).status, 200);
    assert.equal((await api("PUT", `/apps/${id.app}/vars`, { key: "STRIPE_SECRET_KEY", value: "sk_test_x", environment_id: id.env_production })).status, 200);
    assert.equal((await api("PUT", `/apps/${id.app}/vars`, { key: "PORT", value: "1" })).status, 400);
    const v = await api("GET", `/apps/${id.app}/vars`);
    assert.equal(v.data.vars.find((x: { key: string }) => x.key === "APP_NAME").value, "CRM Démo");
    assert.equal(v.data.vars.find((x: { key: string }) => x.key === "STRIPE_SECRET_KEY").value, null);
  });

  it("la production attend la validation, puis le retour arrière repart sans elle", async () => {
    const d = await api("POST", `/environments/${id.env_production}/deploy`, {});
    assert.equal(d.data.deployment.status, "awaiting_approval");
    const a = await api("POST", `/deployments/${d.data.deployment.id}/approve`, {});
    assert.equal(a.data.deployment.status, "queued");
    await until("production en ligne", async () => {
      const r = await api("GET", `/deployments/${d.data.deployment.id}`);
      if (r.data.deployment.status === "failed") throw new Error(r.data.deployment.log.slice(-1500));
      return r.data.deployment.status === "live";
    }, 10 * 60_000);
    const h = await viaProxy("production--mon-crm.localhost", "/api/health");
    assert.equal(h.status, 200);
    // Retour arrière de staging vers son premier déploiement.
    const rb = await api("POST", `/deployments/${id.dep1}/rollback`, {});
    assert.equal(rb.status, 200, JSON.stringify(rb.data));
    assert.equal(rb.data.deployment.status, "queued");
    await until("retour arrière en ligne", async () => {
      const r = await api("GET", `/deployments/${rb.data.deployment.id}`);
      if (r.data.deployment.status === "failed") throw new Error(r.data.deployment.log.slice(-1500));
      return r.data.deployment.status === "live";
    }, 10 * 60_000);
    const old = await api("GET", `/deployments/${id.dep1}`);
    assert.equal(old.data.deployment.status, "superseded");
  });

  it("arrête un environnement, puis supprime l'application", async () => {
    await api("POST", `/environments/${id.env_staging}/stop`, {});
    const h = await viaProxy("staging--mon-crm.localhost", "/api/health");
    assert.equal(h.status, 502);
    const del = await api("DELETE", `/apps/${id.app}`);
    assert.equal(del.status, 200, JSON.stringify(del.data));
    const list = await api("GET", `/apps?workspace_id=${id.ws}`);
    assert.equal(list.data.apps.length, 0);
    // Les dépendances partagées ont survécu aux worktrees retirés et à la suppression.
    const { readdir, readFile } = await import("node:fs/promises");
    const stores = (await readdir(path.join(DATA, "deps"))).filter((n) => !n.includes(".tmp-"));
    assert.ok(stores.length >= 1 && stores.length <= 2, `dépôts de dépendances : ${stores.join(", ")}`);
    for (const s of stores) assert.ok((await readFile(path.join(DATA, "deps", s, "node_modules", ".cyberlogie-install"), "utf8")).length > 0);
  });
});
