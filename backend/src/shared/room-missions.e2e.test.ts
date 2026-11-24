// Les missions de room sont des missions du suivi (0326) : le pilote des rooms
// (room-orchestrator.ts) découpe, lance la frontière des dépendances, transmet
// les résultats, conclut, et tout vit dans pj_projects / pj_issues. Le vrai
// serveur auto-hébergé sur une base PGlite neuve, supabase-js en face ; la
// remise d'une tâche à son agent est simulée (le harnais ne tourne pas ici).
//
// Lent (les migrations, ~20 s) : PLATFORM_E2E=0 le saute.

const PORT = Number(process.env.ROOM_MISSIONS_E2E_PORT ?? 18798);
process.env.PLATFORM = "self";
process.env.DATABASE_URL = "pglite://memory";
process.env.JWT_SECRET = "e2e-secret-e2e-secret-e2e-secret-e2e-secret";
process.env.FUNCTIONS_URL = `http://localhost:${PORT}`;
process.env.STORAGE_DIR = `${process.env.TEMP ?? "/tmp"}/founderos-room-missions-e2e-${process.pid}`;
process.env.MGMT_PORT = "0";
delete process.env.LLM_UPSTREAM;
delete process.env.AUTH_SMTP_HOST;
delete process.env.RESEND_API_KEY;

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

const skip = process.env.PLATFORM_E2E === "0";

describe("missions de room dans le suivi (0326)", { skip, timeout: 240_000 }, () => {
  let server: import("node:http").Server;
  let platform: import("../platform/platform.ts").Platform;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any;
  let orch: typeof import("../edge/_shared/room-orchestrator.ts");
  const id: Record<string, string> = {};
  const sent: Array<{ agentId: string; brief: string; context?: string; taskId?: string | null }> = [];
  let room: import("../edge/_shared/room-orchestrator.ts").RoomRef;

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
    admin = createClient(env.functionsUrl, env.supabaseServiceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
    orch = await import("../edge/_shared/room-orchestrator.ts");

    const one = async (table: string, row: Record<string, unknown>) => {
      const { data, error } = await admin.from(table).insert(row).select("id").single();
      assert.equal(error, null, `${table} : ${error?.message}`);
      return data.id as string;
    };
    id.ws = await one("workspaces", { name: "Espace", slug: `espace-rooms-${Date.now()}` });
    id.project = await one("projects", { workspace_id: id.ws, name: "Projet", slug: "projet" });
    await admin.from("workspace_subscriptions").upsert({ workspace_id: id.ws, plan_code: "enterprise" }, { onConflict: "workspace_id" });
    id.dash = await one("service_dashboards", { workspace_id: id.ws, project_id: id.project, name: "Marketing" });
    id.room = await one("service_rooms", { dashboard_id: id.dash, workspace_id: id.ws, project_id: id.project, title: "Lancement" });
    const agent = (name: string, extra: Record<string, unknown> = {}) => one("internal_agents", {
      workspace_id: id.ws, project_id: id.project, service_dashboard_id: id.dash, name, ...extra,
    });
    id.lead = await agent("Assistant", { is_orchestrator: true });
    id.nova = await agent("Nova");
    id.iris = await agent("Iris");
    room = { id: id.room, dashboard_id: id.dash, workspace_id: id.ws, project_id: id.project, title: "Lancement" };

    // La remise simulée : un vrai run et un vrai message (les clés du suivi y pointent).
    orch.setRoomDispatchForTests(async (_a, opts) => {
      sent.push({ agentId: opts.agentId, brief: opts.brief, context: opts.context, taskId: opts.taskId });
      const runId = await one("internal_agent_runs", { agent_id: opts.agentId, workspace_id: id.ws, project_id: id.project, status: "running" });
      const messageId = await one("service_room_messages", {
        room_id: id.room, workspace_id: id.ws, project_id: id.project, author_kind: "agent", agent_id: opts.agentId,
        content: "", status: "thinking", run_id: runId, mission_id: opts.missionId ?? null, task_id: opts.taskId ?? null,
      });
      return { runId, messageId };
    });
  });

  after(async () => {
    orch?.setRoomDispatchForTests(null);
    await new Promise<void>((r) => server.close(() => r()));
    await platform.close();
  });

  const items = async () => {
    const { data } = await admin.from("pj_issues").select("id, name, run_status, state_id, completed_at, run_id, run_message_id, result_summary, pj_states(group)")
      .eq("pj_project_id", id.mission).order("sort_order");
    return data as Array<{ id: string; name: string; run_status: string; completed_at: string | null; run_id: string | null; run_message_id: string | null; result_summary: string | null; pj_states: { group: string } | null }>;
  };
  const mission = async () => (await admin.from("pj_projects").select("*").eq("id", id.mission).single()).data;

  it("une mission planifiée dans une room devient une mission du suivi", async () => {
    const assistant = { id: id.lead, name: "Assistant", persona: null, instructions: null, is_orchestrator: true };
    const missionId = await orch.createMission(admin, room, assistant, {
      title: "Plan de lancement produit", objective: "Lancer le produit en septembre.", rationale: "Étude, puis plan, puis synthèse.",
      milestones: [{ ref: "m1", title: "Étude", day_start: 0, day_end: 1 }, { ref: "m2", title: "Livraison", day_start: 1, day_end: 3 }],
      tasks: [
        { ref: "t1", title: "Étudier le marché", brief: "Étudie le marché.", agent: "Nova", milestone: "m1", depends_on: [] },
        { ref: "t2", title: "Rédiger le plan", brief: "Rédige le plan.", agent: "Iris", milestone: "m2", depends_on: ["t1"] },
        { ref: "t3", title: "Synthèse", brief: "Fais la synthèse.", agent: "Nova", milestone: "m2", depends_on: ["t1", "t2"] },
      ],
    }, new Map([["Nova", id.nova], ["Iris", id.iris]]), null);
    assert.ok(missionId);
    id.mission = missionId!;
    const m = await mission();
    assert.equal(m.room_id, id.room);
    assert.equal(m.dashboard_id, id.dash);
    assert.equal(m.execution_status, "planning");
    assert.equal(m.identifier, "PLP");
    assert.equal(m.planning_lead_agent_id, id.lead);
    const list = await items();
    assert.deepEqual(list.map((i) => i.run_status), ["todo", "todo", "todo"]);
    assert.ok(list.every((i) => i.pj_states?.group === "unstarted"), "dans « À faire » du suivi");
    const tasks = await orch.loadTasks(admin, id.mission);
    assert.deepEqual(tasks.map((t) => t.agent_id), [id.nova, id.iris, id.nova]);
    assert.deepEqual(tasks[2].depends_on.sort(), [tasks[0].id, tasks[1].id].sort());
    const { count } = await admin.from("pj_modules").select("id", { count: "exact", head: true }).eq("pj_project_id", id.mission);
    assert.equal(count, 2);
  });

  it("la frontière ne lance que ce qui est prêt", async () => {
    await orch.advanceRoomMission(admin, id.mission);
    assert.deepEqual(sent.map((s) => s.agentId), [id.nova]);
    const list = await items();
    assert.deepEqual(list.map((i) => i.run_status), ["in_progress", "todo", "todo"]);
    assert.equal(list[0].pj_states?.group, "started");
    assert.ok(list[0].run_id && list[0].run_message_id);
    assert.equal((await mission()).execution_status, "running");
    // Une seconde passe ne relance rien.
    await orch.advanceRoomMission(admin, id.mission);
    assert.equal(sent.length, 1);
  });

  it("un résultat ferme la tâche dans le suivi et part avec la suivante", async () => {
    const [t1] = await items();
    await orch.completeMissionTask(admin, { missionId: id.mission, taskId: t1.id, ok: true, output: "Le marché croît de 12 % par an." });
    const list = await items();
    assert.equal(list[0].run_status, "done");
    assert.equal(list[0].pj_states?.group, "completed");
    assert.ok(list[0].completed_at);
    assert.match(list[0].result_summary ?? "", /12 %/);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].agentId, id.iris);
    assert.match(sent[1].context ?? "", /Le marché croît de 12 %/, "le résultat amont est transmis");
    assert.equal((await mission()).progress, 33);
  });

  it("déplacer une carte dans le suivi est une consigne pour le pilote", async () => {
    const list = await items();
    // L'humain remet la tâche 2 en « À faire » : elle redevient prête et repart.
    const { data: todo } = await admin.from("pj_states").select("id").eq("pj_project_id", id.mission).eq("group", "unstarted").eq("is_default", true).single();
    await admin.from("pj_issues").update({ state_id: todo.id }).eq("id", list[1].id);
    assert.equal((await items())[1].run_status, "todo");
    await orch.advanceRoomMission(admin, id.mission);
    assert.equal(sent.length, 3);
    assert.equal(sent[2].agentId, id.iris);
  });

  it("la dernière tâche finie, la mission se conclut une fois, par l'assistant", async () => {
    const list = await items();
    await orch.completeMissionTask(admin, { missionId: id.mission, taskId: list[1].id, ok: true, output: "Plan en cinq étapes." });
    assert.equal(sent.length, 4);
    assert.match(sent[3].context ?? "", /Plan en cinq étapes/);
    await orch.completeMissionTask(admin, { missionId: id.mission, taskId: list[2].id, ok: true, output: "Synthèse livrée." });
    const m = await mission();
    assert.equal(m.execution_status, "done");
    assert.equal(m.progress, 100);
    assert.ok(m.completed_at);
    const report = sent.filter((s) => s.agentId === id.lead);
    assert.equal(report.length, 1, "un seul compte rendu");
    assert.match(report[0].brief, /compte rendu final/);
    await orch.advanceRoomMission(admin, id.mission);
    assert.equal(sent.filter((s) => s.agentId === id.lead).length, 1, "une passe de plus ne le répète pas");
    const { data: ev } = await admin.from("pj_mission_events").select("kind").eq("pj_project_id", id.mission);
    const kinds = (ev as Array<{ kind: string }>).map((e) => e.kind);
    assert.ok(kinds.includes("planned") && kinds.includes("dispatched") && kinds.includes("completed"));
    assert.equal(kinds.filter((k) => k === "finished").length, 1);
  });

  it("une tâche dont le run est mort est rattrapée au passage suivant", async () => {
    const assistant = { id: id.lead, name: "Assistant", persona: null, instructions: null, is_orchestrator: true };
    const mid = (await orch.createMission(admin, room, assistant, {
      title: "Veille", objective: "", rationale: "",
      milestones: [{ ref: "m1", title: "Veille" }],
      tasks: [
        { ref: "a", title: "Lire", brief: "Lis.", agent: "Nova", milestone: "m1", depends_on: [] },
        { ref: "b", title: "Résumer", brief: "Résume.", agent: "Iris", milestone: "m1", depends_on: ["a"] },
      ],
    }, new Map([["Nova", id.nova], ["Iris", id.iris]]), null))!;
    await orch.advanceRoomMission(admin, mid);
    const [a] = await orch.loadTasks(admin, mid);
    // Le run s'est terminé hors du moteur (worker tué) après avoir répondu.
    await admin.from("internal_agent_runs").update({ status: "succeeded" }).eq("id", a.run_id);
    const { data: msg } = await admin.from("pj_issues").select("run_message_id").eq("id", a.id).single();
    await admin.from("service_room_messages").update({ content: "Trois articles lus.", status: "done" }).eq("id", msg.run_message_id);
    const before = sent.length;
    await orch.advanceRoomMission(admin, mid);
    const [a2, b2] = await orch.loadTasks(admin, mid);
    assert.equal(a2.status, "done");
    assert.match(a2.result_summary ?? "", /Trois articles/);
    assert.equal(b2.status, "in_progress");
    assert.equal(sent.length, before + 1);
  });

  it("les missions de la room se retrouvent par room_id, et une mission ordinaire n'est pas pilotée", async () => {
    const { data } = await admin.from("pj_projects").select("id, name").eq("room_id", id.room);
    assert.equal(data.length, 2);
    const plain = (await admin.from("pj_projects").insert({ workspace_id: id.ws, project_id: id.project, name: "Ordinaire", identifier: "ORD" }).select("id").single()).data.id;
    assert.equal(await orch.loadMission(admin, plain), null);
    await orch.advanceRoomMission(admin, plain); // ne fait rien, ne casse rien
  });
});
