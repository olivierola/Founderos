// /cyberlogie/v1 : l'API de Cyberlogie pour l'application (JWT de la personne,
// appartenance à l'espace de travail vérifiée à chaque requête).
//
//   GET    /status                               moteur, Gitea, routeur, file des agents
//   GET    /templates                            les templates disponibles
//   GET    /agents?workspace_id=                 les agents de Cyberpo affectables
//   GET    /apps?workspace_id=      POST /apps   les applications ; en créer une
//   GET    /apps/:id   PATCH   DELETE            une application
//   PUT    /apps/:id/team                        l'équipe [{agent_id, role}]
//   GET    /apps/:id/specs          POST         les specs ; en demander une (brief)
//   GET    /apps/:id/tasks          POST         les tâches ; en créer une
//   GET    /tasks/:id                            une tâche, son fil, sa CI
//   GET    /tasks/:id/diff                       son diff
//   POST   /tasks/:id/{start|cancel|approve|reject|revise|preview|preview-stop}
//   GET    /apps/:id/tree?ref=  /file?ref=&path=  /commits?ref=
//   GET    /apps/:id/ci             POST         les runs de CI ; en lancer un
//   GET    /ci/:id
//   GET    /apps/:id/environments                avec leurs derniers déploiements
//   PATCH  /environments/:id                     auto_deploy, requires_approval, target_id
//   POST   /environments/:id/{deploy|start|stop}   GET /environments/:id/logs
//   POST   /deployments/:id/{approve|cancel|rollback}
//   GET    /apps/:id/domains        POST         DELETE /domains/:id   POST /domains/:id/verify
//   GET    /apps/:id/vars   PUT /apps/:id/vars   DELETE /apps/:id/vars/:varId
//   POST   /environments/:id/db                  {op: tables|rows|query|migrations}
//   GET    /environments/:id/backups  POST       POST /environments/:id/restore {file}
//   GET    /targets?workspace_id=   POST /targets   DELETE /targets/:id
//
//   V2
//   GET    /inbox?workspace_id=                  ce qui attend une décision (toutes les apps)
//   GET    /apps/:id/activity   /apps/:id/team/stats
//   GET|PUT /apps/:id/autopilot                  le pilote automatique
//   GET    /apps/:id/template   POST /apps/:id/template/upgrade
//   GET    /apps/:id/export?format=zip|bundle     le code, exportable
//   POST   /specs/:id/approve                    valide la spec et lance ses tâches
//   GET|POST /apps/:id/chat                      le pilote (discussion avec l'équipe)
//   GET    /apps/:id/releases  /releases/draft  POST /apps/:id/releases  POST /releases/:id/deploy
//   GET    /apps/:id/scans     POST              GET /scans/:id
//   GET    /environments/:id/observability?minutes=
//   GET    /environments/:id/business/{revenue|customers|stripe}   POST /environments/:id/business/action
//
//   V3 (Studio, CI/CD, sécurité, données)
//   GET    /apps/:id/chat → {messages, live}      POST {text, mode, async}  le tour en cours se suit en direct
//   GET    /apps/:id/delivery?days=              DORA, CI, flux main → staging → production
//   GET    /apps/:id/watch?refresh=1             veille : avis OSV, versions npm, runtime, template
//   GET    /environments/:id/hardening           en-têtes de sécurité, cookies, HTTPS
//   GET    /apps/:id/secrets   POST /apps/:id/secrets/rotate {key, environment_id}
//
//   Orchestrateur et images
//   POST   /assets {workspace_id, app_id?, name, data, hint?}   une image (data URL), décrite par la vision
//   GET    /apps/:id/assets   GET|DELETE /assets/:id   POST /assets/:id/analyze
//   GET    /files/:id?k=                         le fichier d'une image (lien signé, sans session)
//   GET    /apps/:id/missions   POST /missions/:id/cancel
//   POST   /apps/:id/chat {text, mode, async, asset_ids}   POST /apps {…, brief_assets}

import express, { Router, type NextFunction, type Request, type Response } from "express";
import { encryptSecret } from "../edge/_shared/crypto.ts";
import { harnessRuntime } from "../harness/runtime.ts";
import { userFromToken } from "../meeting/access.ts";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { agentLoad, approveTask, cancelTask, enqueueTask, reReview, rejectTask, reviseTask } from "./agents.ts";
import { analyzeAsset, assetBytes, deleteAsset, getAsset, publicAsset, saveAsset, type AssetRow } from "./assets.ts";
import { cancelMission, getMission, listMissions } from "./orchestrator.ts";
import { verifyFile } from "../suite/media.ts";
import { renderState } from "../suite/render.ts";
import { chat, listMessages, liveTurn, startChat, type ChatMode } from "./assistant.ts";
import { delivery } from "./delivery.ts";
import { hardening } from "./hardening.ts";
import { rotateSecret, secretsMatrix } from "./secrets.ts";
import { watch } from "./watch.ts";
import { customerAction, customers, revenue, stripeSetup } from "./business.ts";
import { activity, inbox, teamStats } from "./insights.ts";
import { observability } from "./observe.ts";
import { autopilotOf, setAutopilot } from "./pilot.ts";
import { createRelease, deployRelease, listReleases, releaseDraft } from "./releases.ts";
import { startScan } from "./security.ts";
import { templateStatus } from "./template.ts";
import { createApplication, deleteApplication, ROLES, setTeam } from "./apps.ts";
import { startCi } from "./ci.ts";
import { cfg } from "./config.ts";
import { backupEnv, dbCall, listBackups, readBackup, restoreBackup } from "./dbadmin.ts";
import { addDomain, dnsInstructions, removeDomain, verifyDomain, type DomainRow } from "./domains.ts";
import {
  approveDeployment, cancelDeployment, envLogs, envRuntime, requestDeploy, rollbackTo, startEnvironment, startTaskPreview,
  stopEnvironment, stopTaskPreview, taskPreviewState,
} from "./envs.ts";
import { appPaths } from "./config.ts";
import { diffText, exportRepo, listTree, log, readFileAt } from "./git.ts";
import { giteaStatus } from "./gitea.ts";
import { listTemplates } from "./manifest.ts";
import { agentLoadInfo } from "./service.ts";
import { approveSpec, createSpec } from "./spec.ts";
import { admin, getApp, getCiRun, getDeployment, getEnv, getTask, insert, listEnvs, NotFound, updateApp, updateEnv, type AppRow, type TaskRow } from "./store.ts";
import { deleteVar, listVars, setVar } from "./vars.ts";

class HttpError extends Error { constructor(readonly status: number, msg: string) { super(msg); } }

const uuid = (v: unknown, name = "identifiant"): string => {
  const s = String(v ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, `${name} invalide`);
  return s;
};

async function auth(req: Request, res: Response, next: NextFunction) {
  const token = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  const user = await userFromToken(admin(), token);
  if (!user) return res.status(401).json({ error: "session invalide" });
  res.locals.user = user;
  next();
}

const me = (res: Response) => (res.locals.user as { id: string }).id;

async function requireWorkspace(res: Response, workspaceId: unknown): Promise<string> {
  const ws = uuid(workspaceId, "workspace_id");
  const { data } = await admin().from("workspace_members").select("user_id").eq("workspace_id", ws).eq("user_id", me(res)).maybeSingle();
  if (!data) throw new HttpError(403, "vous n'êtes pas membre de cet espace de travail");
  return ws;
}

async function requireApp(res: Response, appId: unknown): Promise<AppRow> {
  const app = await getApp(uuid(appId, "application"));
  await requireWorkspace(res, app.workspace_id);
  return app;
}

async function requireTask(res: Response, id: unknown): Promise<TaskRow> {
  const task = await getTask(uuid(id, "tâche"));
  await requireApp(res, task.app_id);
  return task;
}

async function requireEnvRow(res: Response, id: unknown) {
  const env = await getEnv(uuid(id, "environnement"));
  await requireApp(res, env.app_id);
  return env;
}

type Handler = (req: Request, res: Response) => Promise<unknown>;
const h = (fn: Handler) => async (req: Request, res: Response) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : e instanceof NotFound ? 404 : 400;
    const msg = e instanceof Error ? e.message : String(e);
    if (status >= 500 || !(e instanceof HttpError || e instanceof NotFound)) console.warn("[cyberlogie] requête :", msg);
    if (!res.headersSent) res.status(status).json({ error: msg });
  }
};

export function cyberlogieRouter(): Router {
  const r = Router();
  // Une image arrive en data URL (10 Mo au plus, un tiers de plus en base64).
  const small = express.json({ limit: "2mb" });
  const large = express.json({ limit: "15mb" });
  r.use((req, res, next) => (req.method === "POST" && req.path === "/assets" ? large : small)(req, res, next));

  // Le fichier d'une image : un lien signé, pour les balises <img> (sans en-tête Authorization).
  r.get("/files/:id", async (req, res) => {
    try {
      const id = uuid(req.params.id);
      if (!verifyFile("cl", id, req.query.k)) return res.status(403).json({ error: "lien invalide" });
      const a = await getAsset(id);
      res.setHeader("content-type", a.mime);
      res.setHeader("cache-control", "private, max-age=86400");
      res.setHeader("x-content-type-options", "nosniff");
      if (a.mime === "image/svg+xml") res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'");
      res.end(await assetBytes(a));
    } catch { if (!res.headersSent) res.status(404).json({ error: "image introuvable" }); }
  });

  r.use(auth);

  r.get("/status", h(async () => ({
    harness: !!harnessRuntime(),
    render: renderState(),
    gitea: await giteaStatus(),
    proxy: { port: cfg.proxyPort(), domain: cfg.domain() },
    agents: agentLoad(),
    ...agentLoadInfo(),
  })));

  r.get("/templates", h(async () => ({ templates: await listTemplates() })));

  r.get("/agents", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.query.workspace_id);
    const { data } = await admin().from("internal_agents").select("id, name, description, avatar_emoji, avatar_url, accent_color, project_id").eq("workspace_id", ws).eq("is_archived", false).order("name");
    return { agents: data ?? [], roles: ROLES };
  }));

  // ── Applications ──
  r.get("/apps", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.query.workspace_id);
    const { data, error } = await admin().from("cl_apps").select("*").eq("workspace_id", ws).neq("status", "archived").order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    const apps = (data ?? []) as AppRow[];
    const ids = apps.map((a) => a.id);
    const [{ data: envs }, { data: tasks }] = await Promise.all([
      ids.length ? admin().from("cl_environments").select("app_id, kind, status, url").in("app_id", ids) : Promise.resolve({ data: [] }),
      ids.length ? admin().from("cl_tasks").select("app_id, status").in("app_id", ids) : Promise.resolve({ data: [] }),
    ]);
    return {
      apps: apps.map((a) => ({
        ...a,
        environments: ((envs ?? []) as Array<{ app_id: string }>).filter((e) => e.app_id === a.id),
        tasks: ((tasks ?? []) as Array<{ app_id: string; status: string }>).filter((t) => t.app_id === a.id).reduce<Record<string, number>>((acc, t) => { acc[t.status] = (acc[t.status] ?? 0) + 1; return acc; }, {}),
      })),
    };
  }));

  r.post("/apps", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.body?.workspace_id);
    const app = await createApplication({
      workspaceId: ws, projectId: req.body?.project_id ?? null, name: String(req.body?.name ?? ""), description: req.body?.description,
      template: req.body?.template, formula: req.body?.formula === "self_hosted" ? "self_hosted" : "cloud", targetId: req.body?.target_id ?? null,
      agents: Array.isArray(req.body?.agents) ? req.body.agents : [], userId: me(res),
      brief: typeof req.body?.brief === "string" ? req.body.brief : undefined, briefMode: req.body?.brief_mode === "plan" ? "plan" : "build",
      briefAssets: Array.isArray(req.body?.brief_assets) ? (req.body.brief_assets as unknown[]).map(String) : [],
    });
    return { app };
  }));

  r.get("/apps/:id", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const { data: team } = await admin().from("cl_app_agents").select("agent_id, role, agent:internal_agents(id, name, avatar_emoji, avatar_url, accent_color, description)").eq("app_id", app.id);
    return { app, team: team ?? [], paths: { repo: appPaths(app.id).repo } };
  }));

  r.patch("/apps/:id", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const patch: Partial<AppRow> = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim().slice(0, 80);
    if (typeof req.body?.description === "string") patch.description = req.body.description.slice(0, 2000);
    if (req.body?.formula === "cloud" || req.body?.formula === "self_hosted") patch.formula = req.body.formula;
    if (req.body?.target_id !== undefined) patch.target_id = req.body.target_id ? uuid(req.body.target_id, "cible") : null;
    await updateApp(app.id, patch);
    return { app: await getApp(app.id) };
  }));

  r.delete("/apps/:id", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    await deleteApplication(app.id);
  }));

  r.put("/apps/:id/team", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const agents = Array.isArray(req.body?.agents) ? req.body.agents as Array<{ agent_id: string; role: string }> : [];
    for (const a of agents) {
      const { data } = await admin().from("internal_agents").select("workspace_id").eq("id", uuid(a.agent_id, "agent")).maybeSingle();
      if ((data as { workspace_id?: string } | null)?.workspace_id !== app.workspace_id) throw new HttpError(403, "agent d'un autre espace de travail");
    }
    await setTeam(app.id, agents);
  }));

  // ── Specs et tâches ──
  r.get("/apps/:id/specs", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const { data } = await admin().from("cl_specs").select("*").eq("app_id", app.id).order("created_at", { ascending: false }).limit(30);
    return { specs: data ?? [] };
  }));

  r.post("/apps/:id/specs", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return { spec: await createSpec(app.id, String(req.body?.brief ?? ""), me(res), req.body?.agent_id ?? null) };
  }));

  r.get("/apps/:id/tasks", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const { data } = await admin().from("cl_tasks").select("*").eq("app_id", app.id).order("created_at", { ascending: false }).limit(200);
    return { tasks: data ?? [] };
  }));

  r.post("/apps/:id/tasks", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const title = String(req.body?.title ?? "").trim();
    const prompt = String(req.body?.prompt ?? "").trim();
    if (!title || !prompt) throw new HttpError(400, "un titre et des consignes sont requis");
    const role = (ROLES as readonly string[]).includes(req.body?.role) ? req.body.role : "fullstack";
    const start = typeof req.body?.start === "boolean" ? req.body.start : autopilotOf(app).auto_start;
    const dependsOn = Array.isArray(req.body?.depends_on) ? (req.body.depends_on as unknown[]).map((x) => uuid(x, "dépendance")) : [];
    const task = await insert<TaskRow>("cl_tasks", {
      app_id: app.id, title: title.slice(0, 200), prompt: prompt.slice(0, 8000), role, agent_id: req.body?.agent_id ? uuid(req.body.agent_id, "agent") : null,
      kind: req.body?.kind === "fix" ? "fix" : "feature", depends_on: dependsOn, status: start ? "queued" : "draft", created_by: me(res),
    });
    if (start) enqueueTask(task.id);
    return { task };
  }));

  r.get("/tasks/:id", h(async (req, res) => {
    const task = await requireTask(res, req.params.id);
    const after = Number(req.query.after ?? 0) || 0;
    const { data: events } = await admin().from("cl_task_events").select("*").eq("task_id", task.id).gt("id", after).order("id").limit(500);
    const ci = task.ci_run_id ? await getCiRun(task.ci_run_id).catch(() => null) : null;
    return { task, events: events ?? [], ci, preview: taskPreviewState(task.id) };
  }));

  r.get("/tasks/:id/diff", h(async (req, res) => {
    const task = await requireTask(res, req.params.id);
    if (!task.base_sha || !task.head_sha) return { diff: "" };
    return { diff: await diffText(appPaths(task.app_id).repo, task.base_sha, task.head_sha) };
  }));

  r.post("/tasks/:id/:action", h(async (req, res) => {
    const task = await requireTask(res, req.params.id);
    switch (req.params.action) {
      case "start":
        if (!["draft", "failed", "cancelled"].includes(task.status)) throw new HttpError(400, "cette tâche est déjà lancée");
        await admin().from("cl_tasks").update({ status: "queued", branch: null, base_sha: null, attempts: 0 }).eq("id", task.id);
        enqueueTask(task.id);
        break;
      case "cancel": await cancelTask(task.id); break;
      case "approve": await approveTask(task.id, me(res), { force: req.body?.force === true }); break;
      case "reject": await rejectTask(task.id, me(res), req.body?.note); break;
      case "revise": await reviseTask(task.id, String(req.body?.note ?? "").trim() || "Reprends et corrige."); break;
      case "preview": return startTaskPreview(task.id);
      case "preview-stop": await stopTaskPreview(task.id); break;
      case "review": return { task: await reReview(task.id) };
      default: throw new HttpError(404, "action inconnue");
    }
    return { task: await getTask(task.id) };
  }));

  // ── Code ──
  r.get("/apps/:id/tree", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return { entries: await listTree(appPaths(app.id).repo, String(req.query.ref || app.default_branch)) };
  }));
  r.get("/apps/:id/file", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const content = await readFileAt(appPaths(app.id).repo, String(req.query.ref || app.default_branch), String(req.query.path ?? ""));
    return { content: content.length > 500_000 ? content.slice(0, 500_000) : content, truncated: content.length > 500_000 };
  }));
  r.get("/apps/:id/commits", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return { commits: await log(appPaths(app.id).repo, String(req.query.ref || app.default_branch), 60) };
  }));

  // ── CI ──
  r.get("/apps/:id/ci", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const { data } = await admin().from("cl_ci_runs").select("id, app_id, task_id, ref, sha, trigger, status, started_at, finished_at, created_at").eq("app_id", app.id).order("created_at", { ascending: false }).limit(50);
    return { runs: data ?? [] };
  }));
  r.post("/apps/:id/ci", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    if (app.status !== "ready") throw new HttpError(400, "l'application n'est pas prête");
    return { run: await startCi({ appId: app.id, ref: String(req.body?.ref || app.default_branch), trigger: "manual", userId: me(res) }) };
  }));
  r.get("/ci/:id", h(async (req, res) => {
    const run = await getCiRun(uuid(req.params.id));
    await requireApp(res, run.app_id);
    return { run };
  }));

  // ── Environnements et déploiements ──
  r.get("/apps/:id/environments", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const envs = await listEnvs(app.id);
    const { data: deps } = await admin().from("cl_deployments").select("id, environment_id, sha, ref, status, url, rollback_of, requested_by, approved_by, started_at, finished_at, created_at").eq("app_id", app.id).order("created_at", { ascending: false }).limit(100);
    return { environments: envs.map((e) => ({ ...e, runtime: envRuntime(e.id), deployments: ((deps ?? []) as Array<{ environment_id: string }>).filter((d) => d.environment_id === e.id).slice(0, 15) })) };
  }));
  r.patch("/environments/:id", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    const patch: Record<string, unknown> = {};
    if (typeof req.body?.auto_deploy === "boolean") patch.auto_deploy = req.body.auto_deploy;
    if (typeof req.body?.requires_approval === "boolean") patch.requires_approval = req.body.requires_approval;
    if (req.body?.target_id !== undefined) patch.target_id = req.body.target_id ? uuid(req.body.target_id, "cible") : null;
    if (req.body?.resources && typeof req.body.resources === "object") {
      const r = req.body.resources as Record<string, unknown>;
      patch.settings = { ...env.settings, resources: {
        replicas: Number.isFinite(Number(r.replicas)) ? Math.max(1, Math.min(20, Math.round(Number(r.replicas)))) : undefined,
        cpu: typeof r.cpu === "string" && /^\d+(\.\d+)?m?$/.test(r.cpu) ? r.cpu : undefined,
        memory: typeof r.memory === "string" && /^\d+(Mi|Gi)$/.test(r.memory) ? r.memory : undefined,
      } };
    }
    await updateEnv(env.id, patch);
    return { environment: await getEnv(env.id) };
  }));
  r.post("/environments/:id/:action", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    switch (req.params.action) {
      case "deploy": return { deployment: await requestDeploy(env.id, { sha: req.body?.sha, userId: me(res) }) };
      case "start": return { environment: await startEnvironment(env.id) };
      case "stop": await stopEnvironment(env.id); return { environment: await getEnv(env.id) };
      case "db": return dbCall(env.id, { op: req.body?.op, table: req.body?.table, limit: req.body?.limit, offset: req.body?.offset, sql: req.body?.sql });
      case "backups": return backupEnv(env.id);
      case "restore": return restoreBackup(env.id, String(req.body?.file ?? ""));
      default: throw new HttpError(404, "action inconnue");
    }
  }));
  r.get("/environments/:id/logs", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    return { logs: envLogs(env.id, Number(req.query.tail) || 400), runtime: envRuntime(env.id) };
  }));
  r.get("/environments/:id/backups", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    return { backups: await listBackups(env.id) };
  }));
  r.get("/environments/:id/backups/:file", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    const buf = await readBackup(env.id, String(req.params.file));
    res.setHeader("content-type", "application/gzip");
    res.setHeader("content-disposition", `attachment; filename="${String(req.params.file)}"`);
    res.end(buf);
  }));
  r.get("/deployments/:id", h(async (req, res) => {
    const dep = await getDeployment(uuid(req.params.id));
    await requireApp(res, dep.app_id);
    return { deployment: dep };
  }));
  r.post("/deployments/:id/:action", h(async (req, res) => {
    const dep = await getDeployment(uuid(req.params.id));
    await requireApp(res, dep.app_id);
    switch (req.params.action) {
      case "approve": return { deployment: await approveDeployment(dep.id, me(res)) };
      case "cancel": await cancelDeployment(dep.id); return { deployment: await getDeployment(dep.id) };
      case "rollback": return { deployment: await rollbackTo(dep.id, me(res)) };
      default: throw new HttpError(404, "action inconnue");
    }
  }));

  // ── Domaines ──
  r.get("/apps/:id/domains", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const { data } = await admin().from("cl_domains").select("*").eq("app_id", app.id).order("created_at");
    return { domains: ((data ?? []) as DomainRow[]).map((d) => ({ ...d, dns: dnsInstructions(d) })) };
  }));
  r.post("/apps/:id/domains", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return { domain: await addDomain(app.id, uuid(req.body?.environment_id, "environnement"), String(req.body?.hostname ?? "")) };
  }));
  r.post("/domains/:id/verify", h(async (req, res) => {
    const { data } = await admin().from("cl_domains").select("app_id").eq("id", uuid(req.params.id)).maybeSingle();
    if (!data) throw new HttpError(404, "domaine introuvable");
    await requireApp(res, (data as { app_id: string }).app_id);
    return { domain: await verifyDomain(String(req.params.id)) };
  }));
  r.delete("/domains/:id", h(async (req, res) => {
    const { data } = await admin().from("cl_domains").select("app_id").eq("id", uuid(req.params.id)).maybeSingle();
    if (!data) throw new HttpError(404, "domaine introuvable");
    await requireApp(res, (data as { app_id: string }).app_id);
    await removeDomain((data as { app_id: string }).app_id, String(req.params.id));
  }));

  // ── Variables ──
  r.get("/apps/:id/vars", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return { vars: await listVars(app.id) };
  }));
  r.put("/apps/:id/vars", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const envId = req.body?.environment_id ? uuid(req.body.environment_id, "environnement") : null;
    if (envId && (await getEnv(envId)).app_id !== app.id) throw new HttpError(403, "environnement d'une autre application");
    await setVar(app.id, envId, String(req.body?.key ?? "").trim(), String(req.body?.value ?? ""), req.body?.is_secret !== false, me(res));
  }));
  r.delete("/apps/:id/vars/:varId", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    await deleteVar(app.id, uuid(req.params.varId));
  }));

  // ── Cibles (formule) ──
  r.get("/targets", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.query.workspace_id);
    const { data } = await admin().from("cl_targets").select("id, workspace_id, name, kind, formula, config, created_at, secret_iv").eq("workspace_id", ws).order("created_at");
    return { targets: ((data ?? []) as Array<Record<string, unknown>>).map(({ secret_iv, ...t }) => ({ ...t, has_secret: !!secret_iv })) };
  }));
  r.post("/targets", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.body?.workspace_id);
    const kind = ["local", "kubernetes", "compose"].includes(req.body?.kind) ? req.body.kind : "local";
    const secret = typeof req.body?.secret === "string" && req.body.secret.trim() ? await encryptSecret(req.body.secret) : null;
    const target = await insert<Record<string, unknown>>("cl_targets", {
      workspace_id: ws, name: String(req.body?.name ?? kind).slice(0, 80), kind, formula: req.body?.formula === "self_hosted" ? "self_hosted" : "cloud",
      config: typeof req.body?.config === "object" && req.body.config ? req.body.config : {},
      secret_ciphertext: secret?.ciphertext ?? null, secret_iv: secret?.iv ?? null, created_by: me(res),
    });
    delete target.secret_ciphertext; delete target.secret_iv;
    return { target };
  }));
  r.delete("/targets/:id", h(async (req, res) => {
    const { data } = await admin().from("cl_targets").select("workspace_id").eq("id", uuid(req.params.id)).maybeSingle();
    if (!data) throw new HttpError(404, "cible introuvable");
    await requireWorkspace(res, (data as { workspace_id: string }).workspace_id);
    await admin().from("cl_targets").delete().eq("id", String(req.params.id));
  }));

  // ── V2 : synthèses ──
  r.get("/inbox", h(async (req, res) => inbox(await requireWorkspace(res, req.query.workspace_id))));
  r.get("/apps/:id/activity", h(async (req, res) => ({ items: await activity((await requireApp(res, req.params.id)).id) })));
  r.get("/apps/:id/team/stats", h(async (req, res) => ({ members: await teamStats((await requireApp(res, req.params.id)).id) })));

  // ── Pilote automatique ──
  r.get("/apps/:id/autopilot", h(async (req, res) => ({ autopilot: autopilotOf(await requireApp(res, req.params.id)) })));
  r.put("/apps/:id/autopilot", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return { autopilot: await setAutopilot(app.id, (req.body ?? {}) as Record<string, never>) };
  }));

  // ── Template et export ──
  r.get("/apps/:id/template", h(async (req, res) => templateStatus(await requireApp(res, req.params.id))));
  r.post("/apps/:id/template/upgrade", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    if (app.status !== "ready") throw new HttpError(400, "l'application n'est pas prête");
    const t = await templateStatus(app);
    if (!t.upgradable) throw new HttpError(400, `déjà à jour (${t.current})`);
    const { data: open } = await admin().from("cl_tasks").select("id").eq("app_id", app.id).eq("kind", "upgrade").in("status", ["draft", "queued", "running", "checking", "review"]).limit(1);
    if (open?.length) throw new HttpError(400, "une mise à jour du template est déjà en cours");
    const notes = t.changes.map((c) => `## ${c.version}\n${c.notes}`).join("\n\n");
    const task = await insert<TaskRow>("cl_tasks", {
      app_id: app.id, title: `Passer à ${app.template} ${t.latest}`, kind: "upgrade", template_version: t.latest, role: "devops", status: "queued", created_by: me(res),
      prompt: `Mettre l'application à jour de ${app.template} ${t.current} vers ${t.latest}. Le nouveau noyau est posé par Cyberlogie. Adapte ce qui casse, sans réécrire le noyau.\n\nNotes de version :\n${notes || "(aucune)"}`,
    });
    enqueueTask(task.id);
    return { task };
  }));
  r.get("/apps/:id/export", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const format = req.query.format === "bundle" ? "bundle" : "zip";
    const dir = await mkdtemp(path.join(os.tmpdir(), "cyberlogie-export-"));
    const file = path.join(dir, `${app.slug}.${format === "zip" ? "zip" : "bundle"}`);
    try {
      await exportRepo(appPaths(app.id).repo, app.default_branch, format, file);
      await new Promise<void>((resolve, reject) => res.download(file, path.basename(file), (e) => (e ? reject(e) : resolve())));
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }));

  // ── Spec validée ──
  r.post("/specs/:id/approve", h(async (req, res) => {
    const { data } = await admin().from("cl_specs").select("app_id").eq("id", uuid(req.params.id, "spec")).maybeSingle();
    if (!data) throw new HttpError(404, "spec introuvable");
    await requireApp(res, (data as { app_id: string }).app_id);
    return { started: await approveSpec(String(req.params.id), me(res)) };
  }));

  // ── Le pilote (discussion) ──
  r.get("/apps/:id/chat", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const messages = await listMessages(app.id, Number(req.query.before) || undefined);
    const live = liveTurn(app.id);
    // Les images citées (jointes, ou capturées par l'orchestrateur), avec leur lien.
    const shots = (list: Array<{ result: string }>) => list.map((a) => { try { return String((JSON.parse(a.result) as { screenshot?: string }).screenshot ?? ""); } catch { return ""; } }).filter(Boolean);
    const wanted = [...new Set([...messages.flatMap((m) => [...(m.asset_ids ?? []), ...shots(m.actions ?? [])]), ...shots(live?.actions ?? [])])];
    const { data } = wanted.length ? await admin().from("cl_assets").select("*").in("id", wanted).eq("app_id", app.id) : { data: [] };
    const assets = Object.fromEntries(((data ?? []) as AssetRow[]).map((a) => [a.id, publicAsset(a)]));
    return { messages, live, assets };
  }));
  r.post("/apps/:id/chat", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    if (app.status !== "ready") throw new HttpError(400, "l'application n'est pas prête");
    const mode: ChatMode = req.body?.mode === "chat" || req.body?.mode === "plan" ? req.body.mode : "build";
    const assets = Array.isArray(req.body?.asset_ids) ? (req.body.asset_ids as unknown[]).map(String) : [];
    if (req.body?.async === true) return startChat(app.id, me(res), String(req.body?.text ?? ""), mode, assets);
    return chat(app.id, me(res), String(req.body?.text ?? ""), mode, assets);
  }));

  // ── Images ──
  r.post("/assets", h(async (req, res) => {
    const ws = await requireWorkspace(res, req.body?.workspace_id);
    let appId: string | null = null;
    if (req.body?.app_id) {
      const app = await requireApp(res, req.body.app_id);
      if (app.workspace_id !== ws) throw new HttpError(403, "application d'un autre espace de travail");
      appId = app.id;
    }
    const a = await saveAsset({ workspaceId: ws, appId, userId: me(res), name: String(req.body?.name ?? ""), data: String(req.body?.data ?? ""), hint: typeof req.body?.hint === "string" ? req.body.hint : undefined });
    return { asset: publicAsset(a) };
  }));
  r.get("/apps/:id/assets", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const { data } = await admin().from("cl_assets").select("*").eq("app_id", app.id).order("created_at", { ascending: false }).limit(200);
    return { assets: ((data ?? []) as AssetRow[]).map(publicAsset) };
  }));
  const requireAsset = async (res: Response, id: unknown) => {
    const a = await getAsset(uuid(id, "image"));
    await requireWorkspace(res, a.workspace_id);
    return a;
  };
  r.get("/assets/:id", h(async (req, res) => ({ asset: publicAsset(await requireAsset(res, req.params.id)) })));
  r.post("/assets/:id/analyze", h(async (req, res) => {
    const a = await requireAsset(res, req.params.id);
    void analyzeAsset(a.id, typeof req.body?.hint === "string" ? req.body.hint : undefined);
    return { asset: publicAsset({ ...a, status: "analyzing" }) };
  }));
  r.delete("/assets/:id", h(async (req, res) => { await deleteAsset(await requireAsset(res, req.params.id)); }));

  // ── Missions ──
  r.get("/apps/:id/missions", h(async (req, res) => ({ missions: await listMissions((await requireApp(res, req.params.id)).id, Number(req.query.limit) || 20) })));
  r.post("/missions/:id/cancel", h(async (req, res) => {
    const m = await getMission(uuid(req.params.id, "mission"));
    await requireApp(res, m.app_id);
    return { mission: await cancelMission(m.id) };
  }));

  // ── V3 : livraison, veille, durcissement, secrets ──
  r.get("/apps/:id/delivery", h(async (req, res) => delivery((await requireApp(res, req.params.id)).id, Number(req.query.days) || 30)));
  r.get("/apps/:id/watch", h(async (req, res) => watch((await requireApp(res, req.params.id)).id, req.query.refresh === "1")));
  r.get("/environments/:id/hardening", h(async (req, res) => hardening((await requireEnvRow(res, req.params.id)).id)));
  r.get("/apps/:id/secrets", h(async (req, res) => secretsMatrix((await requireApp(res, req.params.id)).id)));
  r.post("/apps/:id/secrets/rotate", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return rotateSecret(app.id, String(req.body?.key ?? ""), uuid(req.body?.environment_id, "environnement"), me(res));
  }));

  // ── Releases ──
  r.get("/apps/:id/releases", h(async (req, res) => ({ releases: await listReleases((await requireApp(res, req.params.id)).id) })));
  r.get("/apps/:id/releases/draft", h(async (req, res) => releaseDraft((await requireApp(res, req.params.id)).id)));
  r.post("/apps/:id/releases", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    return { release: await createRelease(app.id, { version: req.body?.version, notes: req.body?.notes, userId: me(res) }) };
  }));
  r.post("/releases/:id/deploy", h(async (req, res) => {
    const { data } = await admin().from("cl_releases").select("app_id").eq("id", uuid(req.params.id, "release")).maybeSingle();
    if (!data) throw new HttpError(404, "release introuvable");
    await requireApp(res, (data as { app_id: string }).app_id);
    const env = await requireEnvRow(res, req.body?.environment_id);
    if (env.app_id !== (data as { app_id: string }).app_id) throw new HttpError(403, "environnement d'une autre application");
    return { deployment: await deployRelease(String(req.params.id), env.id, me(res)) };
  }));

  // ── Sécurité ──
  r.get("/apps/:id/scans", h(async (req, res) => {
    const app = await requireApp(res, req.params.id);
    const { data } = await admin().from("cl_scans").select("*").eq("app_id", app.id).order("created_at", { ascending: false }).limit(20);
    return { scans: data ?? [] };
  }));
  r.post("/apps/:id/scans", h(async (req, res) => ({ scan: await startScan((await requireApp(res, req.params.id)).id, me(res)) })));

  // ── Observabilité et business (par environnement) ──
  r.get("/environments/:id/observability", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    return observability(env.id, Number(req.query.minutes) || 60);
  }));
  r.get("/environments/:id/business/:view", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    switch (req.params.view) {
      case "revenue": return revenue(env.id);
      case "customers": return customers(env.id, String(req.query.q ?? ""));
      case "stripe": return stripeSetup(env.id);
      default: throw new HttpError(404, "vue inconnue");
    }
  }));
  r.post("/environments/:id/business/action", h(async (req, res) => {
    const env = await requireEnvRow(res, req.params.id);
    return customerAction(env.id, (req.body ?? {}) as { action: string });
  }));

  return r;
}
