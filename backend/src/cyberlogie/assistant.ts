// Le pilote : la discussion avec l'équipe d'une application. On parle à
// l'orchestrateur (à défaut l'agent produit, ou le premier agent de l'équipe),
// qui répond et AGIT par des outils : état de l'application, missions (un plan
// d'étapes réparties entre les agents, suivi par l'orchestrateur), tâches
// (créer, lancer, réviser, annuler), spec, code de main, CI, déploiements,
// releases, journaux, base en lecture, sécurité, observabilité, et la vue :
// les images jointes (décrites par la vision) et l'aperçu qu'il peut regarder.
//
// Ce qui reste humain n'a pas d'outil : fusionner une branche, valider un
// déploiement en production, supprimer. L'agent le dit et renvoie au bon onglet.

import { stripLongDashes } from "../edge/_shared/reply-format.ts";
import { agentLoad, cancelTask, enqueueTask, reviseTask, ROLE_GUIDE } from "./agents.ts";
import { WORK_ROLES } from "./apps.ts";
import { assetBytes, assetContext, attachAssets, ownedAssets, saveAsset } from "./assets.ts";
import { activeMissionsText, cancelMission, createMission, listMissions, type PlanStep } from "./orchestrator.ts";
import { screenshotUrl } from "../suite/render.ts";
import { compareScreens } from "../suite/vision.ts";
import { startCi } from "./ci.ts";
import { appPaths } from "./config.ts";
import { dbCall } from "./dbadmin.ts";
import { envLogs, requestDeploy } from "./envs.ts";
import { listTree, readFileAt } from "./git.ts";
import { observability } from "./observe.ts";
import { createRelease, listReleases, releaseDraft } from "./releases.ts";
import { startScan } from "./security.ts";
import { createSpec } from "./spec.ts";
import { admin, getApp, getCiRun, getTask, insert, listEnvs, type AppRow, type TaskRow } from "./store.ts";
import { templateStatus } from "./template.ts";

export interface MessageRow {
  id: number; app_id: string; role: "user" | "assistant"; content: string; actions: Array<{ name: string; args: Record<string, unknown>; result: string }>;
  user_id: string | null; agent_id: string | null; created_at: string; asset_ids: string[]; kind: "reply" | "update"; mission_id: string | null;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });
const str = (description: string) => ({ type: "string", description });

const TOOLS = [
  { name: "app_overview", description: "L'état de l'application : équipe, environnements, missions, tâches, dernière CI, dernière analyse, template.", parameters: obj({}) },
  {
    name: "orchestrate",
    description: "Lance une MISSION : l'objectif découpé en étapes confiées aux agents de l'équipe selon leur rôle, avec leurs dépendances. Les étapes sans dépendance partent en parallèle ; tu suis la mission et tu interviens si une étape échoue. À préférer dès qu'un besoin demande plus d'une tâche.",
    parameters: obj({
      title: str("Le nom court de la mission"),
      goal: str("L'objectif d'ensemble et les décisions communes (noms de tables, routes, composants partagés, textes) que toutes les étapes doivent respecter"),
      steps: {
        type: "array", description: "Les étapes, 2 à 10 en général",
        items: obj({
          key: str("Une clé courte et unique : schema, pages, tests…"),
          title: str("Court, à l'infinitif"),
          role: { type: "string", enum: [...WORK_ROLES] },
          prompt: str("Les consignes complètes de l'étape : quoi, où, critères d'acceptation, tests attendus"),
          depends_on: { type: "array", items: { type: "string" }, description: "Les clés des étapes à fusionner avant" },
          refs: { type: "array", items: { type: "string" }, description: "Les identifiants des images utiles à l'étape (défaut : toutes celles du message)" },
          agent: str("Optionnel : le nom d'un agent précis de l'équipe"),
        }, ["key", "title", "role", "prompt"]),
      },
    }, ["title", "goal", "steps"]),
  },
  { name: "missions", description: "Les missions récentes et l'état de leurs étapes.", parameters: obj({}) },
  { name: "cancel_mission", description: "Annule une mission (les étapes en file ou en cours s'arrêtent ; le fusionné reste).", parameters: obj({ mission_id: str("") }, ["mission_id"]) },
  {
    name: "look_at_preview",
    description: "Regarde l'aperçu de l'application (capture d'une page, lue par un modèle de vision) : ce qu'il montre, ses défauts, et les écarts avec les images de référence si tu en donnes.",
    parameters: obj({
      path: str("La page, par exemple / ou /dashboard"),
      device: { type: "string", enum: ["desktop", "mobile"] },
      compare_with: { type: "array", items: { type: "string" }, description: "Les identifiants d'images de référence à comparer (défaut : celles du message)" },
      question: str("Ce que tu cherches à vérifier"),
    }, ["path"]),
  },
  { name: "image_details", description: "La description d'une image jointe (relue après coup).", parameters: obj({ image_id: str("") }, ["image_id"]) },
  { name: "list_tasks", description: "Les tâches (les plus récentes d'abord), filtrables par statut.", parameters: obj({ status: str("draft, queued, running, checking, review, merged, failed, rejected, cancelled (vide : toutes)") }) },
  { name: "get_task", description: "Une tâche en détail : consignes, résumé de l'agent, fil récent, CI, relecture.", parameters: obj({ task_id: str("L'identifiant de la tâche") }, ["task_id"]) },
  {
    name: "create_task", description: "Crée une tâche pour un agent de l'équipe (une branche, une CI, puis la revue humaine).",
    parameters: obj({
      title: str("Court, à l'infinitif"), prompt: str("Les consignes complètes : quoi, où, critères d'acceptation, tests attendus"),
      role: { type: "string", enum: [...WORK_ROLES] }, kind: { type: "string", enum: ["feature", "fix"] },
      refs: { type: "array", items: { type: "string" }, description: "Les identifiants des images utiles (défaut : celles du message)" },
      start: { type: "boolean", description: "true (défaut) : lancer tout de suite ; false : brouillon" },
      depends_on: { type: "array", items: { type: "string" }, description: "Les identifiants des tâches à fusionner avant" },
    }, ["title", "prompt", "role"]),
  },
  { name: "start_task", description: "Lance une tâche en brouillon, en échec ou annulée.", parameters: obj({ task_id: str("") }, ["task_id"]) },
  { name: "revise_task", description: "Renvoie une tâche (en revue ou en échec) à son agent avec des remarques.", parameters: obj({ task_id: str(""), note: str("Ce qu'il faut corriger") }, ["task_id", "note"]) },
  { name: "cancel_task", description: "Annule une tâche en file ou en cours.", parameters: obj({ task_id: str("") }, ["task_id"]) },
  { name: "write_spec", description: "Demande à l'agent produit une spec et son découpage en tâches (à valider dans l'onglet Spec).", parameters: obj({ brief: str("Le besoin : le message de la personne mot pour mot, puis ce que la discussion a précisé") }, ["brief"]) },
  { name: "list_files", description: "Les fichiers de la branche principale, sous un dossier.", parameters: obj({ prefix: str("Un dossier, par exemple src/features (vide : tout)") }) },
  { name: "read_file", description: "Le contenu d'un fichier de la branche principale.", parameters: obj({ path: str("Le chemin du fichier") }, ["path"]) },
  { name: "run_ci", description: "Lance la CI sur la branche principale.", parameters: obj({}) },
  { name: "deploy", description: "Demande un déploiement de main (ou d'une release) en staging ou en production. La production attend la validation d'une personne si l'environnement l'exige.", parameters: obj({ environment: { type: "string", enum: ["staging", "production"] }, release_id: str("Optionnel : une release") }, ["environment"]) },
  { name: "create_release", description: "Crée une release (tag) de main, avec des notes de version écrites par l'agent produit.", parameters: obj({ version: str("Optionnel : 1.2.0 (défaut : proposée selon les changements)") }) },
  { name: "env_logs", description: "Les dernières lignes du journal d'un environnement qui tourne.", parameters: obj({ environment: { type: "string", enum: ["preview", "staging", "production"] } }, ["environment"]) },
  { name: "query_database", description: "Une requête SQL en lecture seule sur la base d'un environnement qui tourne.", parameters: obj({ environment: { type: "string", enum: ["preview", "staging", "production"] }, sql: str("Une seule instruction SELECT") }, ["environment", "sql"]) },
  { name: "security_scan", description: "Lance l'analyse de sécurité de main (dépendances, secrets, noyau, variables).", parameters: obj({}) },
  { name: "observability", description: "Trafic, disponibilité et erreurs récentes d'un environnement.", parameters: obj({ environment: { type: "string", enum: ["preview", "staging", "production"] } }, ["environment"]) },
];

async function lead(app: AppRow): Promise<{ id: string | null; name: string; role: string; persona: string }> {
  const { data } = await admin().from("cl_app_agents").select("agent_id, role").eq("app_id", app.id);
  const team = (data ?? []) as Array<{ agent_id: string; role: string }>;
  const pick = team.find((t) => t.role === "orchestrator") ?? team.find((t) => t.role === "product") ?? team.find((t) => t.role === "architect") ?? team[0];
  if (!pick) return { id: null, name: "Pilote Cyberlogie", role: "product", persona: "" };
  const { data: a } = await admin().from("internal_agents").select("name, persona, instructions, soul").eq("id", pick.agent_id).maybeSingle();
  const row = a as { name?: string; persona?: string | null; instructions?: string | null; soul?: string | null } | null;
  return { id: pick.agent_id, name: row?.name ?? "Agent", role: pick.role, persona: [row?.soul, row?.persona, row?.instructions].filter((x) => x && x.trim()).join("\n\n").slice(0, 3000) };
}

async function teamText(app: AppRow): Promise<string> {
  const { data } = await admin().from("cl_app_agents").select("role, agent:internal_agents(name)").eq("app_id", app.id);
  const rows = (data ?? []) as unknown as Array<{ role: string; agent: { name: string } | null }>;
  return rows.length ? rows.map((r) => `${r.agent?.name ?? "?"} (${r.role})`).join(", ") : "aucun agent affecté (les tâches passent par l'agent par défaut)";
}

const clip = (s: string, n = 6000) => (s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} caractères de plus)` : s);
const json = (v: unknown) => clip(JSON.stringify(v, null, 1));

async function envByName(app: AppRow, name: string) {
  const env = (await listEnvs(app.id)).find((e) => e.name === name || e.kind === name);
  if (!env) throw new Error(`pas d'environnement « ${name} »`);
  return env;
}

async function sameAppTask(app: AppRow, id: unknown): Promise<TaskRow> {
  const task = await getTask(String(id ?? ""));
  if (task.app_id !== app.id) throw new Error("cette tâche n'est pas de cette application");
  return task;
}

const ids = (v: unknown) => (Array.isArray(v) ? v.map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)) : []);

function executor(app: AppRow, userId: string, ctx: { leadId: string | null; assets: string[] }) {
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    switch (name) {
      case "app_overview": {
        const [envs, tasks, ci, scan, tpl] = await Promise.all([
          listEnvs(app.id),
          admin().from("cl_tasks").select("id, title, status, role, attempts").eq("app_id", app.id).order("created_at", { ascending: false }).limit(60),
          admin().from("cl_ci_runs").select("ref, status, created_at").eq("app_id", app.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
          admin().from("cl_scans").select("status, summary, created_at").eq("app_id", app.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
          templateStatus(app),
        ]);
        const list = (tasks.data ?? []) as Array<{ id: string; title: string; status: string; role: string; attempts: number }>;
        const counts = list.reduce<Record<string, number>>((a, t) => { a[t.status] = (a[t.status] ?? 0) + 1; return a; }, {});
        return json({
          app: { name: app.name, description: app.description, status: app.status, formula: app.formula, template: `${tpl.template} ${tpl.current}${tpl.upgradable ? ` (mise à jour ${tpl.latest} disponible)` : ""}` },
          team: await teamText(app),
          agents: agentLoad(),
          environments: envs.map((e) => ({ name: e.name, status: e.status, url: e.url, auto_deploy: e.auto_deploy, requires_approval: e.requires_approval })),
          missions: await activeMissionsText(app.id),
          tasks: { counts, active: list.filter((t) => ["queued", "running", "checking", "review"].includes(t.status)).map((t) => ({ id: t.id, title: t.title, status: t.status, role: t.role })) },
          last_ci: ci.data, last_scan: scan.data,
        });
      }
      case "list_tasks": {
        let q = admin().from("cl_tasks").select("id, title, status, role, attempts, ai_review, depends_on, created_at").eq("app_id", app.id).order("created_at", { ascending: false }).limit(50);
        if (args.status) q = q.eq("status", String(args.status));
        const { data } = await q;
        return json(((data ?? []) as Array<Record<string, unknown>>).map((t) => ({ ...t, ai_review: (t.ai_review as { verdict?: string } | null)?.verdict ?? null })));
      }
      case "get_task": {
        const task = await sameAppTask(app, args.task_id);
        const { data: events } = await admin().from("cl_task_events").select("kind, text, at").eq("task_id", task.id).order("id", { ascending: false }).limit(15);
        const ci = task.ci_run_id ? await getCiRun(task.ci_run_id).catch(() => null) : null;
        const failed = ci?.steps?.find((s) => s.status === "failed");
        return json({
          id: task.id, title: task.title, status: task.status, role: task.role, kind: task.kind, attempts: task.attempts, prompt: clip(task.prompt, 2000),
          summary: task.summary, error: task.error, branch: task.branch, changes: `${task.files_changed} fichier(s), +${task.insertions} −${task.deletions}`,
          locked_violations: task.locked_violations, destructive_migrations: task.destructive_migrations,
          ci: ci ? { status: ci.status, failed_step: failed ? { name: failed.name, output: clip(String(failed.output ?? ""), 1500) } : null } : null,
          ai_review: task.ai_review, recent_events: ((events ?? []) as Array<{ kind: string; text: string }>).reverse().map((e) => `${e.kind} : ${e.text.slice(0, 300)}`),
        });
      }
      case "create_task": {
        const title = String(args.title ?? "").trim();
        const prompt = String(args.prompt ?? "").trim();
        if (!title || !prompt) return "ERROR: un titre et des consignes sont requis.";
        const role = (WORK_ROLES as readonly string[]).includes(String(args.role)) ? String(args.role) : "fullstack";
        const start = args.start !== false;
        const deps = ids(args.depends_on);
        const refs = (await ownedAssets(app.workspace_id, args.refs ? ids(args.refs) : ctx.assets)).map((a) => a.id);
        const task = await insert<TaskRow>("cl_tasks", {
          app_id: app.id, title: title.slice(0, 200), prompt: prompt.slice(0, 8000), role, kind: args.kind === "fix" ? "fix" : "feature",
          status: start ? "queued" : "draft", created_by: userId, depends_on: deps, asset_ids: refs,
        });
        if (start) enqueueTask(task.id);
        return json({ created: task.id, title: task.title, status: task.status, note: start ? "déjà lancée : inutile d'appeler start_task" : "en brouillon : start_task pour la lancer" });
      }
      case "start_task": {
        const task = await sameAppTask(app, args.task_id);
        if (["queued", "running", "checking"].includes(task.status)) return `La tâche est déjà lancée (« ${task.status} »).`;
        if (!["draft", "failed", "cancelled"].includes(task.status)) return `ERROR: la tâche est « ${task.status} », elle ne se lance pas.`;
        await admin().from("cl_tasks").update({ status: "queued", branch: null, base_sha: null, attempts: 0 }).eq("id", task.id);
        enqueueTask(task.id);
        return "Tâche lancée.";
      }
      case "revise_task": { const t = await sameAppTask(app, args.task_id); await reviseTask(t.id, String(args.note ?? "")); return "Renvoyée à l'agent."; }
      case "cancel_task": { const t = await sameAppTask(app, args.task_id); await cancelTask(t.id); return "Tâche annulée."; }
      case "orchestrate": {
        const steps = (Array.isArray(args.steps) ? args.steps : []) as PlanStep[];
        const refs = (await ownedAssets(app.workspace_id, ctx.assets)).map((a) => a.id);
        const { mission, tasks } = await createMission(app, {
          title: String(args.title ?? ""), goal: String(args.goal ?? ""), steps: steps.map((st) => ({ ...st, refs: st.refs ? ids(st.refs) : undefined })),
          assetIds: refs, agentId: ctx.leadId, userId,
        });
        return json({
          mission: mission.id, title: mission.title,
          steps: tasks.map((t) => ({ id: t.id, key: t.step_key, title: t.title, role: t.role, waits_for: t.depends_on.length })),
          note: "lancée : les étapes sans dépendance partent tout de suite, les autres à la fusion de celles dont elles dépendent. Tu rendras compte au fil de l'eau.",
        });
      }
      case "missions": return json((await listMissions(app.id, 8)).map((m) => ({ id: m.id, title: m.title, status: m.status, steps: m.tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, role: t.role })) })));
      case "cancel_mission": {
        const { data } = await admin().from("cl_missions").select("app_id").eq("id", String(args.mission_id ?? "")).maybeSingle();
        if ((data as { app_id?: string } | null)?.app_id !== app.id) return "ERROR: mission introuvable dans cette application.";
        const m = await cancelMission(String(args.mission_id));
        return json({ mission: m.id, status: m.status });
      }
      case "look_at_preview": {
        const env = await envByName(app, "preview");
        if (env.status !== "running" || !env.url) return "ERROR: l'aperçu ne tourne pas. Il démarre depuis le Studio (ou demande à la personne de le relancer).";
        const p = String(args.path ?? "/").trim() || "/";
        const mobile = args.device === "mobile";
        const shot = await screenshotUrl(`${env.url}${p.startsWith("/") ? p : `/${p}`}`, { width: mobile ? 390 : 1280, height: mobile ? 844 : 800 });
        const saved = await saveAsset({ workspaceId: app.workspace_id, appId: app.id, userId, name: `Aperçu ${p}${mobile ? " (mobile)" : ""}.png`, bytes: shot, kind: "screenshot", describe: false });
        const refs = await ownedAssets(app.workspace_id, args.compare_with ? ids(args.compare_with) : ctx.assets);
        const references = await Promise.all(refs.filter((r) => r.kind === "reference").map(async (r) => ({ bytes: await assetBytes(r), mime: r.mime, label: r.name })));
        const analysis = await compareScreens({ bytes: shot, mime: "image/png" }, references, String(args.question ?? ""), { workspaceId: app.workspace_id, projectId: app.project_id, feature: "cyberlogie_vision", metadata: { app_id: app.id, path: p } });
        await admin().from("cl_assets").update({ status: "ready", description: analysis }).eq("id", saved.id);
        return json({ screenshot: saved.id, path: p, compared_with: references.map((r) => r.label), analysis });
      }
      case "image_details": return (await assetContext(ids([args.image_id]), { wait: true })) || "ERROR: image introuvable.";
      case "write_spec": { const s = await createSpec(app.id, String(args.brief ?? ""), userId); return json({ spec: s.id, status: "rédaction en cours, à valider dans l'onglet Spec" }); }
      case "list_files": {
        const prefix = String(args.prefix ?? "").replace(/^\.?\/+/, "");
        const tree = await listTree(appPaths(app.id).repo, app.default_branch);
        return clip(tree.filter((e) => e.type === "blob" && e.path.startsWith(prefix)).map((e) => e.path).slice(0, 400).join("\n") || "(aucun fichier)");
      }
      case "read_file": return clip(await readFileAt(appPaths(app.id).repo, app.default_branch, String(args.path ?? "")), 20_000);
      case "run_ci": { const r = await startCi({ appId: app.id, ref: app.default_branch, trigger: "manual", userId }); return json({ ci: r.id, status: r.status }); }
      case "deploy": {
        const env = await envByName(app, String(args.environment));
        let sha: string | undefined;
        if (args.release_id) {
          const rel = (await listReleases(app.id)).find((r) => r.id === String(args.release_id));
          if (!rel) return "ERROR: release introuvable.";
          sha = rel.sha;
        }
        const dep = await requestDeploy(env.id, { sha, userId, releaseId: args.release_id ? String(args.release_id) : null });
        return json({ deployment: dep.id, status: dep.status, note: dep.status === "awaiting_approval" ? "attend la validation d'une personne (Livrer › Environnements)" : "en cours", destructive: dep.destructive });
      }
      case "create_release": {
        const draft = await releaseDraft(app.id);
        if (!draft.commits.length) return "ERROR: rien de nouveau sur main depuis la dernière release.";
        const rel = await createRelease(app.id, { version: args.version ? String(args.version) : undefined, userId });
        return json({ release: rel.id, version: rel.version, notes: clip(rel.notes ?? "", 2000) });
      }
      case "env_logs": return clip(envLogs((await envByName(app, String(args.environment))).id, 80).join("\n") || "(rien : l'environnement ne tourne pas ici)", 8000);
      case "query_database": return json(await dbCall((await envByName(app, String(args.environment))).id, { op: "query", sql: String(args.sql ?? "") }));
      case "security_scan": { const s = await startScan(app.id, userId); return json({ scan: s.id, status: "en cours, résultat dans Tester › Sécurité" }); }
      case "observability": {
        const o = await observability((await envByName(app, String(args.environment))).id, 60);
        return json({ traffic: o.traffic.total, uptime_24h: o.health.uptime, last_check: o.health.last, errors: o.errors.slice(0, 10).map((e) => ({ message: e.message, count: e.count })) });
      }
      default: return `ERROR: outil inconnu ${name}`;
    }
  };
}

export async function listMessages(appId: string, before?: number): Promise<MessageRow[]> {
  let q = admin().from("cl_messages").select("*").eq("app_id", appId).order("id", { ascending: false }).limit(60);
  if (before) q = q.lt("id", before);
  const { data } = await q;
  return ((data ?? []) as MessageRow[]).reverse();
}

export type ChatMode = "build" | "chat" | "plan";

/** Un tour en cours : la question, les actions déjà faites (montrées en direct dans le Studio). */
export interface LiveTurn { user_message_id: number; started_at: string; agent_id: string | null; agent_name: string; mode: ChatMode; actions: MessageRow["actions"] }
const live = new Map<string, LiveTurn>();
export const liveTurn = (appId: string): LiveTurn | null => live.get(appId) ?? null;

/** Les outils qui ne changent rien (mode Discuter). */
const READ_ONLY = new Set(["app_overview", "list_tasks", "get_task", "list_files", "read_file", "env_logs", "query_database", "observability", "missions", "look_at_preview", "image_details"]);

const MODE_GUIDE: Record<ChatMode, string> = {
  build: "Mode Construire : agis. Une demande qui touche plusieurs couches (données, logique, pages, tests) devient une mission avec orchestrate ; une retouche isolée, une tâche avec create_task. Lance sans demander la permission pour ce qui est réversible.",
  chat: "Mode Discuter : tu ne crées ni ne lances rien. Tu regardes, tu expliques, tu proposes un plan court. La personne repassera en mode Construire pour agir.",
  plan: "Mode Planifier : pour ce besoin, demande une spec avec write_spec (découpage en tâches à valider). Elle s'écrit en arrière-plan, en une minute environ : dis qu'elle sera à valider dans l'onglet Spec, sans dire qu'elle est prête.",
};

/** Un tour de discussion, attendu jusqu'au bout (API et tests). */
export async function chat(appId: string, userId: string, text: string, mode: ChatMode = "build", assetIds: string[] = []): Promise<{ user: MessageRow; reply: MessageRow }> {
  const { user, done } = await begin(appId, userId, text, mode, assetIds);
  return { user, reply: await done };
}

/** Un tour de discussion en arrière-plan : la question est enregistrée, la réponse arrive ensuite (GET /chat montre le tour en cours). */
export async function startChat(appId: string, userId: string, text: string, mode: ChatMode = "build", assetIds: string[] = []): Promise<{ user: MessageRow }> {
  const { user, done } = await begin(appId, userId, text, mode, assetIds);
  void done.catch((e) => console.warn("[cyberlogie] pilote :", e instanceof Error ? e.message : e));
  return { user };
}

async function begin(appId: string, userId: string, text: string, mode: ChatMode, assetIds: string[]): Promise<{ user: MessageRow; done: Promise<MessageRow> }> {
  const app = await getApp(appId);
  const assets = await ownedAssets(app.workspace_id, assetIds);
  const content = (text.trim() || (assets.length ? "Voici des images." : "")).slice(0, 8000);
  if (!content) throw new Error("message vide");
  if (live.has(app.id)) throw new Error("le pilote répond déjà : attendez la fin de sa réponse");
  const agent = await lead(app);
  const history = await listMessages(app.id);
  await attachAssets(app.id, assets);
  const user = await insert<MessageRow>("cl_messages", { app_id: app.id, role: "user", content, user_id: userId, asset_ids: assets.map((a) => a.id) });
  const turn: LiveTurn = { user_message_id: user.id, started_at: new Date().toISOString(), agent_id: agent.id, agent_name: agent.name, mode, actions: [] };
  live.set(app.id, turn);
  const done = answer(app, agent, userId, content, history, turn, assets.map((a) => a.id)).finally(() => live.delete(app.id));
  return { user, done };
}

async function answer(app: AppRow, agent: Awaited<ReturnType<typeof lead>>, userId: string, content: string, history: MessageRow[], turn: LiveTurn, assetIds: string[]): Promise<MessageRow> {
  const actions = turn.actions;
  const run = executor(app, userId, { leadId: agent.id, assets: assetIds });
  // Les images du message, décrites par la vision (attendues une minute au plus).
  const seen = assetIds.length ? await assetContext(assetIds, { wait: true }) : "";
  const tools = turn.mode === "chat" ? TOOLS.filter((t) => READ_ONLY.has(t.name)) : turn.mode === "plan" ? TOOLS.filter((t) => READ_ONLY.has(t.name) || t.name === "write_spec") : TOOLS;
  let reply = "";
  try {
    const { ephemeral } = await import("../harness/ephemeral.ts");
    const r = await ephemeral({
      family: "cyberlogie-pilot",
      tier: "standard",
      maxSteps: 12,
      timeoutMs: 4 * 60_000,
      system: [
        `Tu es ${agent.name}, ${agent.role === "orchestrator" ? "l'orchestrateur" : agent.role === "product" ? "l'agent produit" : `l'agent ${agent.role}`} et le chef de projet de l'équipe qui construit l'application « ${app.name} »${app.description ? ` (${app.description})` : ""} dans Cyberlogie, l'atelier logiciel de la suite Cyber. L'application part du template ${app.template} (comptes, organisations, paiements Stripe, e-mails, API, audit : déjà là).`,
        "Tu orchestres plusieurs agents qui travaillent en parallèle, chacun sur sa branche. Pour un besoin large : une mission (orchestrate) dont l'objectif fixe les décisions communes (noms des tables et des routes, composants partagés, textes), puis des étapes testables avec leurs dépendances (le schéma avant la logique, la logique avant les pages, les tests à la fin), les étapes indépendantes sans dépendance entre elles pour qu'elles partent ensemble. Choisis le rôle de chaque étape d'après l'équipe. Les agents reçoivent l'objectif, le plan et les images : inutile de les répéter dans chaque étape.",
        "Les images jointes par la personne (maquettes, captures, croquis, logos) te sont décrites par un modèle de vision ; elles partent avec les tâches et les étapes. Pour vérifier un résultat à l'écran, regarde l'aperçu avec look_at_preview, en le comparant aux images de référence s'il y en a.",
        ROLE_GUIDE[agent.role] ?? "",
        agent.persona ? `Ta personnalité et tes consignes dans Cyberpo :\n${agent.persona}` : "",
        `L'équipe : ${await teamText(app)}.`,
        "Tu parles avec la personne responsable de l'application, dans le Studio : elle voit l'aperçu de l'application à côté de toi. Tu réponds brièvement et tu agis avec tes outils : regarder l'état avant de répondre sur l'état, créer des tâches précises (une branche chacune, testables), lancer, réviser, déployer en staging, créer une release. Pour un besoin large, passe par write_spec. Ne crée pas de doublon : regarde les tâches existantes.",
        "Un message peut citer un élément sélectionné dans l'aperçu (page, balise, texte, sélecteur) : la tâche doit viser cet élément précisément, avec la page et le texte cités.",
        MODE_GUIDE[turn.mode],
        "Ce qui reste à la personne : fusionner une branche (bouton Valider sur la carte de la tâche), valider un déploiement en production, supprimer. Dis-le simplement quand c'est le cas.",
        "Français, phrases courtes, sans tirets longs. Pas de liste d'options : une recommandation.",
      ].filter(Boolean).join("\n\n"),
      messages: [
        ...history.slice(-16).map((m) => ({
          role: m.role,
          content: (m.kind === "update" ? "[compte rendu de mission] " : "") + m.content
            + (m.asset_ids?.length ? `\n[${m.asset_ids.length} image(s) jointe(s) : ${m.asset_ids.join(", ")}]` : "")
            + (m.actions?.length ? `\n[actions : ${m.actions.map((a) => a.name).join(", ")}]` : ""),
        })),
        { role: "user" as const, content: seen ? `${content}\n\n[Images jointes à ce message, décrites par la vision]\n${seen}` : content },
      ],
      tools,
      executor: async (name, args) => {
        let result: string;
        if (!tools.some((t) => t.name === name)) result = `ERROR: l'outil ${name} n'est pas permis dans ce mode.`;
        else try { result = await run(name, args); } catch (e) { result = `ERROR: ${e instanceof Error ? e.message : String(e)}`; }
        actions.push({ name, args, result: result.slice(0, 600) });
        return result;
      },
      usage: { workspaceId: app.workspace_id, projectId: app.project_id, feature: "cyberlogie_pilot", metadata: { app_id: app.id, agent_id: agent.id, mode: turn.mode } },
    });
    reply = stripLongDashes(r.content.trim()) || (actions.length ? "C'est fait." : "Je n'ai rien à ajouter.");
  } catch (e) {
    reply = `Je ne peux pas répondre pour l'instant : ${e instanceof Error ? e.message : String(e)}`;
  }
  return insert<MessageRow>("cl_messages", { app_id: app.id, role: "assistant", content: reply.slice(0, 20_000), actions, agent_id: agent.id });
}
