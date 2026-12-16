// Le harnais (Claude Agent SDK), de bout en bout sur la plateforme locale : le
// vrai serveur (comme index.ts) sur une base PGlite neuve, toutes les
// migrations comprises, un appel HTTP à internal-agent-run, le vrai
// sous-processus Claude Code derrière la passerelle des modèles, et les lignes
// que le front lit vérifiées dans la base.
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

const PORT = Number(process.env.HARNESS_E2E_PORT ?? 18791);
process.env.PLATFORM = "self";
process.env.DATABASE_URL = "pglite://memory";
process.env.JWT_SECRET = "e2e-secret-e2e-secret-e2e-secret-e2e-secret";
process.env.FUNCTIONS_URL = `http://localhost:${PORT}`;
process.env.STORAGE_DIR = `${process.env.TEMP ?? "/tmp"}/founderos-harness-e2e-${process.pid}`;
process.env.MGMT_PORT = "0";
delete process.env.AUTH_SMTP_HOST;
delete process.env.RESEND_API_KEY;

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { FakeLlm } from "./testing.ts";
import type { Kit } from "./toolkit/mcp.ts";

const skip = process.env.PLATFORM_E2E === "0";

describe("harnais Claude Agent SDK sur la plateforme locale (HTTP ↔ Claude Code ↔ PostgreSQL)", { skip, timeout: 240_000 }, () => {
  let server: import("node:http").Server;
  let platform: import("../platform/platform.ts").Platform;
  let llm: FakeLlm;
  let dataDir: string;
  let stop: () => Promise<void>;
  let serviceKey: string;
  const id: Record<string, string> = {};

  const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await platform.db.query<T>(sql, params))[0];

  before(async () => {
    const { env } = await import("../env.ts");
    const { startPlatform } = await import("../platform/platform.ts");
    const { createServer } = await import("../server.ts");
    const { createClient } = await import("@supabase/supabase-js");
    const { createHarness } = await import("./host.ts");
    const { agentSupport, startRuntime, stopRuntime } = await import("./runtime.ts");
    const { resetUpstreamCaches } = await import("../edge/_shared/llm-upstream.ts");
    // Après l'environnement de la plateforme : testing.ts charge la config (env.ts).
    const { startFakeLlm } = await import("./testing.ts");

    platform = await startPlatform({
      ...env.platform!, publicUrl: env.functionsUrl, anonKey: env.supabaseAnonKey, serviceKey: env.supabaseServiceRoleKey,
    }, () => {});
    server = createServer(undefined, { platform });
    await new Promise<void>((r) => server.listen(PORT, r));
    serviceKey = env.supabaseServiceRoleKey;

    llm = await startFakeLlm();
    // La connexion par défaut de la plateforme pointe sur la fausse passerelle :
    // c'est par elle que loadAgentProfile résout les paliers de l'agent.
    Object.assign(process.env, {
      LLM_UPSTREAM: "litellm", LLM_BASE_URL: llm.baseUrl, LLM_API_KEY: "test",
      LLM_MODEL_DEFAULT: "e2e-std", LLM_MODEL_HEAVY: "e2e-heavy", LLM_MODEL_LIGHT: "e2e-light",
    });
    resetUpstreamCaches();
    dataDir = await mkdtemp(path.join(os.tmpdir(), "founderos-harness-e2e-"));
    // Un outillage réduit à un produit métier (lot « metier ») : la recherche
    // d'un client, sans dépendre des connecteurs de l'espace.
    const kit: Kit = {
      agentName: "Ops", isOrchestrator: false, skills: [],
      legacy: {
        defs: [{ name: "support_desk", description: "Look up a FounderOS client record.", parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } }],
        run: async (_name, args) => `Client ${String(args.name)} : responsable = Léa Martin`,
      },
    };
    const admin = createClient(env.functionsUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    // Comme index.ts : les agents FounderOS, leur profil et leur outillage.
    const agents = agentSupport(admin, { kit: async () => kit });
    const host = await createHarness({ dataDir });
    const rt = startRuntime(host, admin, serviceKey, agents.support);
    // Un espace neuf n'a pas de crédits : le contrôle est testé ailleurs.
    rt.checkCredits = async () => {};
    stop = async () => { await stopRuntime(); await host.close(); };

    id.ws = (await one<{ id: string }>("insert into public.workspaces (name, slug) values ('Espace', 'espace-harness') returning id"))!.id;
    id.project = (await one<{ id: string }>("insert into public.projects (workspace_id, name, slug) values ($1, 'Projet', 'projet-harness') returning id", [id.ws]))!.id;
    id.agent = (await one<{ id: string }>(
      "insert into public.internal_agents (workspace_id, project_id, name) values ($1, $2, 'Ops') returning id",
      [id.ws, id.project]))!.id;
    id.conv = (await one<{ id: string }>(
      "insert into public.internal_agent_conversations (agent_id, workspace_id, project_id, title) values ($1, $2, $3, 'Acme') returning id",
      [id.agent, id.ws, id.project]))!.id;
    await platform.db.command(
      "insert into public.internal_agent_messages (conversation_id, agent_id, role, content) values ($1, $2, 'user', 'Trouve qui gère le client Acme, puis dis-moi son nom.')",
      [id.conv, id.agent]);
  });

  after(async () => {
    await stop?.();
    await llm?.close();
    await new Promise<void>((r) => server.close(() => r()));
    await platform.close();
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  });

  it("l'ancien moteur est retiré (0314) : ni file de ticks, ni état de run, ni choix de moteur", async () => {
    const tables = await platform.db.query<{ t: string | null }>(
      "select to_regclass(x)::text as t from unnest(array['public.internal_agent_run_state', 'public.internal_agent_run_inbox', 'public.internal_agent_tool_outputs', 'public.internal_agent_call_ledger']) as x");
    assert.ok(tables.every((r) => r.t === null), JSON.stringify(tables));
    const fns = await platform.db.query("select 1 from pg_proc where proname in ('drain_agent_ticks', 'agent_tick_enqueue', 'agent_run_wake')");
    assert.equal(fns.length, 0);
    await assert.rejects(platform.db.query("select harness from public.internal_agents limit 1"));
    const meta = await one<{ run_meta: unknown }>("select run_meta from public.internal_agent_runs limit 0");
    assert.equal(meta, undefined, "run_meta existe (0313)");
  });

  it("un tour de chat : run, timeline, message de l'agent, consommation et session écrits en base", async () => {
    llm.script = [
      { tools: [{ id: "c0", name: "open_lot", args: { lot: "metier" } }] },
      { tools: [{ id: "c1", name: "support_desk", args: { name: "Acme" } }] },
      { text: "Léa Martin gère Acme." },
    ];
    const res = await fetch(`http://localhost:${PORT}/functions/v1/internal-agent-run`, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id: id.agent, mode: "chat", conversation_id: id.conv }),
    });
    assert.equal(res.status, 200, await res.clone().text());
    const out = (await res.json()) as { run_id: string; queued?: boolean };
    assert.equal(out.queued, true);

    const end = Date.now() + 30_000;
    let run: Record<string, unknown> | undefined;
    while (Date.now() < end) {
      run = await one("select status, final_output, opencode_session_id, tokens_in, live_output from public.internal_agent_runs where id = $1", [out.run_id]);
      if (run?.status !== "running") break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(run?.status, "succeeded");
    assert.equal(run?.final_output, "Léa Martin gère Acme.");
    // L'agent FounderOS : son prompt (buildAgentSystem) et le contexte du run, le modèle de la plateforme.
    const work = llm.requests.filter((r) => JSON.stringify(r.tools ?? []).includes("open_lot"));
    assert.ok(work.length >= 3, `${work.length} requête(s) de l'agent`);
    assert.equal(work[0].model, "e2e-std");
    const system = JSON.stringify((work[0].messages as Array<{ role: string; content: unknown }>).filter((m) => m.role === "system"));
    assert.match(system, /Tu es Ops/);
    assert.doesNotMatch(system, /You are Claude Code/);
    // Le contexte du run n'est pas dans le prompt système (il le changerait à
    // chaque tour) : il ouvre le message de la personne.
    assert.doesNotMatch(system, /<run_context/);
    const first = (work[0].messages as Array<{ role: string; content: unknown }>).find((m) => m.role === "user");
    assert.match(JSON.stringify(first?.content), /<run_context mode=\\"chat\\">[\s\S]*Trouve qui gère le client Acme/);
    // Les appels sans outils de l'agent (s'il y en a) partent sur le palier léger ou lourd, jamais sur le moyen par défaut.
    const isPlan = (r: Record<string, unknown>) => JSON.stringify(r.messages ?? "").includes("execution plan");
    assert.ok(llm.annex.filter((r) => !isPlan(r)).every((r) => r.model === "e2e-light"), `annexes : ${llm.annex.map((r) => r.model).join(", ")}`);
    assert.ok([...llm.annex, ...llm.requests].filter(isPlan).every((r) => r.model === "e2e-heavy"), "le plan préalable sur le palier lourd");
    assert.equal(run?.live_output, null);
    assert.ok(Number(run?.tokens_in) > 0);

    const conv = await one<{ opencode_session_id: string }>("select opencode_session_id from public.internal_agent_conversations where id = $1", [id.conv]);
    assert.equal(conv?.opencode_session_id, run?.opencode_session_id);

    const events = await platform.db.query<{ kind: string; payload: { tool?: string } }>(
      "select kind, payload from public.internal_agent_run_events where run_id = $1 order by created_at", [out.run_id]);
    const tools = events.filter((e) => e.kind === "tool_call" || e.kind === "tool_result").map((e) => `${e.kind}:${e.payload.tool}`);
    assert.deepEqual(tools, ["tool_call:open_lot", "tool_result:open_lot", "tool_call:support_desk", "tool_result:support_desk"]);
    assert.equal(events[0].kind, "status", "le moteur et le modèle du tour, en premier");

    const reply = await one<{ content: string; run_id: string }>(
      "select content, run_id from public.internal_agent_messages where conversation_id = $1 and role = 'assistant'", [id.conv]);
    assert.equal(reply?.content, "Léa Martin gère Acme.");
    assert.equal(reply?.run_id, out.run_id);

    const usage = await platform.db.query<{ metadata: Record<string, unknown> }>(
      "select metadata from public.llm_usage where metadata->>'run_id' = $1", [out.run_id]);
    assert.ok(usage.length >= 2, `${usage.length} ligne(s) de consommation`);
    assert.equal(usage[0].metadata.harness, "claude-sdk");
  });
});
