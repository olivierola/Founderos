// Les agents de Cyberpo au travail dans Cyberlogie.
//
// Une tâche = un agent, une branche, un worktree. L'agent (Claude Agent SDK,
// via le harnais) a les outils natifs de code (Read, Write, Edit, Glob, Grep,
// Bash) confinés à son worktree :
//   - il n'écrit pas dans le noyau verrouillé du template (cyber.yaml → locked) ;
//   - Bash ne lance que des commandes de développement (npm, npx, node, git en lecture) ;
//   - aucune variable de l'application ni du backend ne lui est montrée.
// Il travaille avec SA connexion et SES routes de modèles de Cyberpo (repli :
// la connexion de la plateforme), et chaque passage est un run « cyberlogie »
// dans sa fiche, compté au même compteur que ses autres runs.
//
// La chaîne : une tâche attend que ses dépendances soient fusionnées, l'agent
// travaille, Cyberlogie commit, contrôle le noyau et les migrations, lance la
// CI. Le pilote automatique (pilot.ts) relance l'agent si la CI est rouge, fait
// relire la branche par l'agent relecteur, renvoie les remarques bloquantes,
// puis la tâche attend la revue humaine. Validée, la branche est fusionnée
// dans main (aperçu à chaud, staging déployé si auto_deploy, analyse de
// sécurité), et les tâches qui en dépendaient partent.

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { HookCallbackMatcher } from "@anthropic-ai/claude-agent-sdk";
import { primaryModel, resolveModelAlias, routeAlias } from "../edge/_shared/llm-upstream.ts";
import { loadAgentProfile, platformConnection, type AgentConnection } from "../harness/agent-profile.ts";
import { AgentSession } from "../harness/engine.ts";
import { appPaths, cfg } from "./config.ts";
import { startCi } from "./ci.ts";
import { requestDeploy, stopTaskPreview } from "./envs.ts";
import { addWorktree, commitAll, deleteBranch, diffStat, headSha, mergeBranch, removeWorktree } from "./git.ts";
import { cleanEnv, run } from "./exec.ts";
import { ensureDeps, NPM_MUTATES, unlinkDeps } from "./install.ts";
import { isGenerated, lockedViolations, matchesAny, readManifest, type Manifest } from "./manifest.ts";
import { isDestructiveSql, isMigrationFile } from "./migrations.ts";
import { autopilotOf, closeAgentRun, countUsage, newTally, openAgentRun, type RunTally } from "./pilot.ts";
import { reviewNote, reviewTask } from "./review.ts";
import { syncRemote, slugify } from "./apps.ts";
import { applyTemplate } from "./template.ts";
import {
  admin, getApp, getCiRun, getTask, listEnvs, taskEvent, updateApp, updateTask,
  type AppRow, type CiRunRow, type TaskRow,
} from "./store.ts";

const BOT = { name: "Cyberlogie", email: "bot@cyberlogie.local" };

// ── Les rôles ────────────────────────────────────────────────────────────────

export const ROLE_GUIDE: Record<string, string> = {
  orchestrator: "Tu es l'orchestrateur. Tu transformes une demande en mission : des étapes testables confiées aux agents selon leur rôle, avec leurs dépendances, les indépendantes en parallèle. Tu suis l'avancement et tu débloques.",
  product: "Tu es l'agent produit. Tu clarifies le besoin, écris des user stories testables et découpes le travail.",
  architect: "Tu es l'architecte. Tu poses les tables, les frontières entre fonctionnalités et les conventions, sans sur-ingénierie.",
  frontend: "Tu es développeur front. Pages et composants React (Next.js App Router), accessibles et sobres, textes FR et EN.",
  backend: "Tu es développeur back. Tables Drizzle, server actions, routes d'API, validation zod, isolation par organisation.",
  fullstack: "Tu es développeur full-stack. Tu livres la fonctionnalité de bout en bout : tables, logique, pages, tests.",
  qa: "Tu es l'agent QA. Tu écris et renforces les tests (tests/unit, base PGlite en mémoire), tu corriges ce qu'ils révèlent.",
  devops: "Tu es l'agent DevOps. Scripts, variables, santé de l'application et CI, sans toucher au noyau verrouillé.",
  reviewer: "Tu es le relecteur. Tu relis le code de la branche, corriges les défauts évidents et listes le reste dans ton résumé.",
};

const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Les commandes que Bash peut lancer dans le worktree. */
const BASH_ALLOW = /^\s*(npm (run [\w:.-]+|test|t|ci|install|i|ls|outdated|view)\b|npx (tsc|vitest|drizzle-kit|next lint|prettier|eslint)\b|node (scripts\/|-e |--version)|git (status|diff|log|show|branch|ls-files)\b|ls\b|dir\b|pwd\b|cat\b|head\b|tail\b|wc\b|echo\b|mkdir\b|find \.|grep\b)/;
const BASH_DENY = /(curl|wget|ssh|scp|sudo|docker|kubectl|helm|git (push|remote|config|reset --hard|clean)|printenv|\benv\b|\bset\b|rm -rf? \/|\.\.[\\/]|~\/|\$\(|`)/;

/** Les chemins absolus d'une commande : ceux d'un disque (même entre guillemets) et ceux hors guillemets. */
function absolutePaths(command: string): string[] {
  const drive = command.match(/[A-Za-z]:[\\/][^\s"'|;&<>]*/g) ?? [];
  const bare = command.replace(/"[^"]*"|'[^']*'/g, " ").split(/[\s<>|;&()=]+/).filter((t) => t.startsWith("/"));
  return [...drive, ...bare].filter((p) => p !== "/dev/null");
}

/**
 * Une commande que Bash peut lancer : de développement, et sans chemin hors du
 * worktree (sans worktree connu : aucun chemin absolu). Un garde-fou, pas une
 * isolation : un script du dépôt lancé par npm run fait ce qu'il veut.
 */
export function bashAllowed(command: string, wt?: string): string | null {
  const parts = command.split(/&&|\|\||;|\|/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return "commande vide";
  if (BASH_DENY.test(command)) return "commande non permise dans Cyberlogie (réseau, système, secrets ou hors du dossier)";
  const outside = absolutePaths(command).find((p) => !wt || isOutside(wt, p));
  if (outside) return `${outside} est en dehors de ton dossier de travail : utilise des chemins relatifs${wt ? ` (tu es dans ${wt.replace(/\\/g, "/")})` : ""}.`;
  const bad = parts.find((p) => !BASH_ALLOW.test(p));
  return bad ? `commande non permise : « ${bad.slice(0, 80)} ». Permis : npm run/test/install, npx tsc/vitest/drizzle-kit, node scripts/…, git en lecture, ls/cat/grep.` : null;
}

/** Le garde du worktree : noyau verrouillé et commandes. */
/**
 * Un chemin d'outil en chemin du système. Sous Windows, l'agent écrit souvent
 * à la manière de Git Bash (/c/Users/…, /cygdrive/c/…) : résolu tel quel, ce
 * chemin sortirait du worktree et échapperait au contrôle du noyau verrouillé.
 */
export function nativePath(p: string): string {
  if (process.platform !== "win32") return p;
  const m = p.match(/^\/(?:cygdrive\/|mnt\/)?([a-zA-Z])(\/.*)?$/);
  return m ? `${m[1]!.toUpperCase()}:${m[2] ?? "/"}` : p;
}

/** Un chemin d'outil relatif au worktree (« ../… » : en dehors). */
export function worktreeRel(wt: string, file: string): string {
  return path.relative(wt, path.resolve(wt, nativePath(file))).replace(/\\/g, "/");
}

export function isOutside(wt: string, file: string): boolean {
  const rel = worktreeRel(wt, file);
  return rel.startsWith("../") || rel === ".." || path.isAbsolute(rel);
}

/** Les outils de lecture : le chemin lu, ou la racine fixe d'un motif absolu. */
const READ_TOOLS = new Set(["Read", "Glob", "Grep", "LS"]);
function readTarget(args: Record<string, unknown>): string {
  const p = String(args.file_path ?? args.path ?? "");
  if (p) return p;
  const pattern = String(args.pattern ?? "");
  return /^([A-Za-z]:[\\/]|\/)/.test(pattern) ? pattern.split(/[*?{[]/)[0]! : "";
}

export function taskGuard(wt: string, manifest: Manifest, onDeny?: (reason: string) => void): HookCallbackMatcher {
  return {
    hooks: [async (input) => {
      if (input.hook_event_name !== "PreToolUse") return {};
      const args = (input.tool_input ?? {}) as Record<string, unknown>;
      const deny = (reason: string) => {
        onDeny?.(reason);
        return { hookSpecificOutput: { hookEventName: "PreToolUse" as const, permissionDecision: "deny" as const, permissionDecisionReason: reason } };
      };
      if (READ_TOOLS.has(input.tool_name)) {
        const target = readTarget(args);
        if (target && isOutside(wt, target)) return deny(`${target} est en dehors de ton dossier de travail : lis seulement dans ${wt.replace(/\\/g, "/")}.`);
      }
      if (FILE_TOOLS.has(input.tool_name)) {
        const file = String(args.file_path ?? args.notebook_path ?? "");
        const rel = worktreeRel(wt, file);
        if (isOutside(wt, file)) return deny(`${file} est en dehors de ton dossier de travail. Écris seulement dans ${wt.replace(/\\/g, "/")} (par exemple ${wt.replace(/\\/g, "/")}/src/app/page.tsx).`);
        if (/(^|\/)node_modules(\/|$)/.test(rel)) return deny("node_modules ne se modifie pas à la main : ajoute la dépendance avec npm install.");
        if (isGenerated(rel)) return deny(`${rel} est écrit par drizzle-kit : change le schéma (src/features/<nom>/schema.ts), puis lance npm run db:generate.`);
        if (matchesAny(rel, manifest.locked)) return deny(`${rel} fait partie du noyau verrouillé du template (${manifest.locked.join(", ")}). Construis dans src/features, src/app ou tests ; si le noyau doit changer, dis-le dans ton résumé.`);
      }
      if (input.tool_name === "Bash") {
        const command = String(args.command ?? "");
        const why = bashAllowed(command, wt);
        if (why) return deny(why);
        // npm écrirait dans les dépendances partagées : ce worktree reçoit les siennes.
        if (NPM_MUTATES.test(command)) await unlinkDeps(wt);
      }
      return {};
    }],
  };
}

// ── Les migrations destructives ──────────────────────────────────────────────

/** Les fichiers de migration d'un diff qui suppriment ou réécrivent des données. */
async function destructiveMigrations(wt: string, files: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const f of files.filter(isMigrationFile)) {
    const sql = await readFile(path.join(wt, f), "utf8").catch(() => "");
    if (isDestructiveSql(sql)) out.push(f);
  }
  return out;
}

// ── L'orchestrateur ─────────────────────────────────────────────────────────

/** Une étape a changé d'état : l'orchestrateur de sa mission suit (import différé : il importe ce module). */
function notify(taskId: string, what: "review" | "merged" | "failed" | "rejected" | "cancelled") {
  void import("./orchestrator.ts").then((m) => m.onTaskChange(taskId, what)).catch(() => {});
}

// ── La file ─────────────────────────────────────────────────────────────────

const queue: string[] = [];
const running = new Map<string, AgentSession | null>();
const waitNoted = new Set<string>();
let pumping = false;
let pumpAgain = false;

/** Les tâches remises en file pendant leur propre passage (reprise automatique). */
const requeued = new Set<string>();
/** Les incidents qui méritent un nouvel essai, et les tâches qui l'ont déjà eu. */
const TRANSIENT = /process exited with code|ECONNRESET|socket hang up|fetch failed|EPIPE|terminated unexpectedly/i;
const crashRetried = new Set<string>();

export function enqueueTask(taskId: string) {
  if (running.has(taskId)) { requeued.add(taskId); return; }
  if (!queue.includes(taskId)) queue.push(taskId);
  void pump();
}

/** Ce que les dépendances d'une tâche permettent : partir, attendre, ou rien (sortie de la file). */
async function gate(taskId: string): Promise<"go" | "wait" | "drop"> {
  const task = await getTask(taskId);
  if (task.status !== "queued") return "drop";
  if (!task.depends_on?.length) return "go";
  const { data } = await admin().from("cl_tasks").select("id, title, status").in("id", task.depends_on);
  const deps = (data ?? []) as Array<{ id: string; title: string; status: string }>;
  const dropped = deps.filter((d) => d.status === "rejected" || d.status === "cancelled");
  if (dropped.length) {
    await updateTask(task.id, { status: "draft" });
    await taskEvent(task.id, "status", `Mise en attente : ${dropped.map((d) => `« ${d.title} »`).join(", ")} a été abandonnée. Relancez-la quand vous voulez.`);
    return "drop";
  }
  const pending = deps.filter((d) => d.status !== "merged");
  if (!pending.length) return "go";
  if (!waitNoted.has(task.id)) {
    waitNoted.add(task.id);
    // Une dépendance en brouillon ne partira pas seule : le dire, avec quoi faire.
    const drafts = pending.filter((d) => d.status === "draft");
    await taskEvent(task.id, "info", `Attend la fusion de : ${pending.map((d) => `« ${d.title} »${d.status === "draft" ? " (en brouillon)" : ""}`).join(", ")}${drafts.length ? ". Lancez-la, ou validez la spec qui la contient." : ""}`);
  }
  return "wait";
}

async function pump(): Promise<void> {
  if (pumping) { pumpAgain = true; return; }
  pumping = true;
  try {
    do {
      pumpAgain = false;
      for (const id of [...queue]) {
        if (running.size >= cfg.maxAgents()) break;
        const g = await gate(id).catch(() => "go" as const);
        if (g === "wait") continue;
        queue.splice(queue.indexOf(id), 1);
        waitNoted.delete(id);
        if (g === "drop") continue;
        running.set(id, null);
        void runTask(id)
          .catch(async (e) => {
            const msg = e instanceof Error ? e.message : String(e);
            // Un incident (processus de l'agent tué, connexion coupée) n'est pas un échec de
            // la tâche : un nouvel essai, une fois, repris sur la même branche.
            if (TRANSIENT.test(msg) && !crashRetried.has(id)) {
              crashRetried.add(id);
              await updateTask(id, { status: "queued", review_note: "Le passage précédent s'est arrêté net, sans faute de ta part. Reprends où il en était : regarde git status et git diff, puis termine la tâche." } as Partial<TaskRow>).catch(() => {});
              await taskEvent(id, "status", `L'agent s'est arrêté net (${msg.slice(0, 140)}) : nouvel essai`).catch(() => {});
              requeued.add(id);
              return;
            }
            console.error("[cyberlogie] tâche :", msg);
            await updateTask(id, { status: "failed", error: msg.slice(0, 4000), finished_at: new Date().toISOString() }).catch(() => {});
            await taskEvent(id, "error", msg);
            notify(id, "failed");
          })
          .finally(() => {
            running.delete(id);
            if (requeued.delete(id) && !queue.includes(id)) queue.push(id);
            void pump();
          });
      }
    } while (pumpAgain);
  } finally {
    pumping = false;
  }
}

export const agentLoad = () => ({ running: running.size, queued: queue.length, max: cfg.maxAgents() });

/** Les tâches en cours de travail (pour l'aperçu : qui fait quoi). */
export const runningTaskIds = () => [...running.keys()];

// ── Une tâche ────────────────────────────────────────────────────────────────

async function agentOf(task: TaskRow, app: AppRow) {
  let agentId = task.agent_id;
  if (!agentId) {
    const { data } = await admin().from("cl_app_agents").select("agent_id, role").eq("app_id", app.id);
    const team = (data ?? []) as Array<{ agent_id: string; role: string }>;
    agentId = (team.find((t) => t.role === task.role) ?? team.find((t) => t.role === "fullstack") ?? team[0])?.agent_id ?? null;
    if (agentId) await updateTask(task.id, { agent_id: agentId });
  }
  if (!agentId) return { id: null, name: "Agent Cyberlogie", persona: "" };
  const { data } = await admin().from("internal_agents").select("id, name, persona, instructions, soul").eq("id", agentId).maybeSingle();
  const a = data as { id: string; name: string; persona?: string | null; instructions?: string | null; soul?: string | null } | null;
  return { id: agentId, name: a?.name ?? "Agent", persona: [a?.soul, a?.persona, a?.instructions].filter((x) => x && x.trim()).join("\n\n").slice(0, 4000) };
}

function systemPrompt(ctx: TaskContext) {
  const { app, task, agent, rules } = ctx;
  const kind = task.kind === "upgrade"
    ? `Tu mets l'application à jour vers ${app.template} ${task.template_version}. Cyberlogie a déjà posé le nouveau noyau (src/core et les fichiers verrouillés) et les versions de dépendances du template, dans un commit à part : n'y touche pas. Ton travail : adapter les fonctionnalités de l'application (src/features, src/app, tests, drizzle) pour que typecheck, tests et build passent, et signaler ce qui demande une décision.`
    : task.kind === "fix"
      ? "Tu corriges un défaut. Commence par le reproduire par un test, puis corrige au plus près."
      : "";
  return [
    `Tu es ${agent.name}, un agent de la suite Cyber, et tu travailles dans Cyberlogie sur l'application « ${app.name} »${app.description ? ` (${app.description})` : ""}.`,
    ROLE_GUIDE[task.role] ?? ROLE_GUIDE.fullstack,
    kind,
    agent.persona ? `Ta personnalité et tes consignes dans Cyberpo :\n${agent.persona}` : "",
    "Ton dossier de travail est un worktree git sur une branche à toi. Tu ne fais ni commit ni push : Cyberlogie s'en charge à la fin. Les dépendances sont déjà installées : `npm install <paquet>` seulement pour en ajouter une.",
    "Règles du template (AGENTS.md) :",
    rules,
    "Avant de finir : `npm run typecheck` et `npm test` passent. Termine par un résumé court en français : ce que tu as fait, les fichiers clés, ce qui reste ou ce qui demande une décision humaine. Pas de tirets longs.",
  ].filter(Boolean).join("\n\n");
}

/** Ce qu'un exécutant reçoit : la tâche, son worktree, ses règles. */
export interface TaskContext {
  task: TaskRow; app: AppRow; wt: string; branch: string; baseSha: string; revising: boolean; conflicts: string;
  manifest: Manifest; rules: string; agent: { id: string | null; name: string; persona: string };
  /** Le run de l'agent dans Cyberpo et sa consommation. */
  runId: string | null; tally: RunTally;
}
export interface WorkerResult { lastText: string; failure: string | null; cost: number; model: string | null }
export type TaskWorker = (ctx: TaskContext) => Promise<WorkerResult>;

let worker: TaskWorker = (ctx) => agentWorker(ctx);
/** Pour les tests : un exécutant à la place de l'agent (il écrit dans ctx.wt). */
export function setTaskWorker(w: TaskWorker | null) { worker = w ?? ((ctx) => agentWorker(ctx)); }

export async function runTask(taskId: string) {
  const ctx = await prepareTask(taskId);
  if (!ctx) return;
  await taskEvent(ctx.task.id, "status", `${ctx.agent.name} commence (${ctx.task.role})${ctx.task.attempts ? `, reprise ${ctx.task.attempts}` : ""}`);
  ctx.runId = await openAgentRun(ctx.app, ctx.agent.id, `${ctx.task.title}${ctx.task.attempts ? ` (reprise ${ctx.task.attempts})` : ""}`, ctx.task.created_by);
  if (ctx.runId) await updateTask(ctx.task.id, { run_id: ctx.runId } as Partial<TaskRow>);
  let result: WorkerResult;
  try {
    result = await worker(ctx);
  } catch (e) {
    await closeAgentRun(ctx.runId, { ok: false, tally: ctx.tally, error: e instanceof Error ? e.message : String(e) });
    throw e;
  }
  const cancelled = (await getTask(ctx.task.id)).status === "cancelled";
  await closeAgentRun(ctx.runId, { ok: !result.failure, cancelled, tally: { ...ctx.tally, cost: ctx.tally.cost || result.cost }, output: result.lastText, error: result.failure });
  await finishTask(ctx, result);
}

/** Branche, worktree (à jour de main pour une révision), noyau du template pour une mise à jour, dépendances. */
export async function prepareTask(taskId: string): Promise<TaskContext | null> {
  const task = await getTask(taskId);
  if (task.status !== "queued") return null;
  const app = await getApp(task.app_id);
  if (app.status !== "ready") throw new Error("l'application n'est pas prête");
  const p = appPaths(app.id);
  const wt = path.join(p.worktrees, task.id);
  const branch = task.branch ?? `cl/${slugify(task.title).slice(0, 30)}-${task.id.slice(0, 8)}`;
  const revising = !!task.branch;
  // Une révision repart à jour de main : la diff ne montre que le travail de la tâche.
  const baseSha = await headSha(p.repo, app.default_branch);
  await updateTask(task.id, { status: "running", branch, base_sha: baseSha, started_at: new Date().toISOString(), error: null, finished_at: null });
  await taskEvent(task.id, "status", revising ? "Reprise de la tâche avec les remarques" : "Préparation de l'espace de travail");
  await addWorktree(p.repo, wt, branch, baseSha);
  let conflicts = "";
  if (revising) {
    const r = await run(`git -c core.autocrlf=false merge --no-edit ${app.default_branch}`, { cwd: wt, env: cleanEnv({ GIT_AUTHOR_NAME: BOT.name, GIT_AUTHOR_EMAIL: BOT.email, GIT_COMMITTER_NAME: BOT.name, GIT_COMMITTER_EMAIL: BOT.email }) });
    if (r.code !== 0) {
      conflicts = r.output.trim().slice(-1500);
      await taskEvent(task.id, "info", "Conflits avec main : l'agent les résout");
    }
  }
  if (task.kind === "upgrade" && !revising) {
    const applied = await applyTemplate(wt, app.template);
    if (applied.dependencies.length) {
      const r = await run("npm install --package-lock-only --no-audit --no-fund", { cwd: wt, env: cleanEnv(), timeoutMs: 10 * 60_000 });
      if (r.code !== 0) await taskEvent(task.id, "error", `Mise à jour du package-lock : ${r.output.trim().slice(-600)}`);
    }
    await commitAll(wt, `${app.template} ${task.template_version} : noyau du template`, BOT);
    await taskEvent(task.id, "info", `Noyau ${task.template_version} posé : ${applied.files.length} fichier(s)${applied.dependencies.length ? `, dépendances ${applied.dependencies.join(", ")}` : ""}`);
  }
  const deps = await ensureDeps(wt).catch(async (e) => {
    // Un essai précédent a changé package.json sans le package-lock : npm ci refuse.
    // On remet le verrou d'accord, on le commite, et on installe.
    if (!/EUSAGE|in sync|does not satisfy/i.test(e instanceof Error ? e.message : String(e))) throw e;
    const r = await run("npm install --package-lock-only --prefer-offline --no-audit --no-fund", { cwd: wt, env: cleanEnv(), timeoutMs: 10 * 60_000 });
    if (r.code !== 0) throw new Error(`package-lock à remettre d'accord avec package.json : ${r.output.trim().slice(-1500)}`);
    await commitAll(wt, "package-lock.json d'accord avec package.json", BOT);
    await taskEvent(task.id, "info", "package-lock.json remis d'accord avec package.json");
    return ensureDeps(wt);
  });
  await taskEvent(task.id, "info", deps.cached ? "Dépendances prêtes" : "Dépendances installées");
  return {
    task, app, wt, branch, baseSha, revising, conflicts,
    manifest: await readManifest(wt),
    rules: await readFile(path.join(wt, "AGENTS.md"), "utf8").catch(() => ""),
    agent: await agentOf(task, app),
    runId: null, tally: newTally(),
  };
}

/** La connexion et les routes de l'agent dans Cyberpo ; à défaut, celles de la plateforme. */
async function connectionOf(agentId: string | null): Promise<{ connection: AgentConnection; routes: Record<string, string> }> {
  if (agentId) {
    const profile = await loadAgentProfile(admin(), agentId, { connection: "optional" }).catch(() => null);
    if (profile?.connection.baseURL && profile.routes.standard) return { connection: profile.connection, routes: profile.routes };
  }
  return platformConnection();
}

/** L'agent de Cyberpo, en session Claude Agent SDK dans le worktree. */
async function agentWorker(ctx: TaskContext): Promise<WorkerResult> {
  const { task, app, wt, manifest, agent, revising, conflicts } = ctx;
  const { harnessRuntime } = await import("../harness/runtime.ts");
  const rt = harnessRuntime();
  if (!rt) throw new Error("le moteur d'agents (Claude Agent SDK) n'est pas démarré (HARNESS_AGENTS)");
  const link = await connectionOf(agent.id);
  // La route entière (« a,b,c ») : la passerelle passe au suivant si un modèle a été retiré.
  const route = resolveModelAlias(routeAlias("heavy", "code"), link.routes, link.routes.standard) ?? link.routes.standard;
  const model = primaryModel(route);
  const light = resolveModelAlias(routeAlias("light", null), link.routes, link.routes.standard) ?? link.routes.standard;
  await taskEvent(task.id, "info", `Modèle : ${model}${link.connection.source !== "platform" ? " (connexion de l'agent)" : ""}`);

  const shared = await import("./orchestrator.ts").then((m) => m.taskContext(task)).catch(() => "");
  const message = [
    `Tâche : ${task.title}`,
    task.prompt,
    shared ? `\n${shared}` : "",
    revising && task.review_note ? `\nRemarques à traiter :\n${task.review_note}` : "",
    revising && task.summary ? `\nTon résumé précédent :\n${task.summary}` : "",
    conflicts ? `\nLa fusion de main dans ta branche a laissé des conflits (marqueurs <<<<<<< dans les fichiers). Résous-les d'abord :\n${conflicts}` : "",
  ].filter(Boolean).join("\n\n");

  let lastText = "";
  let failure: string | null = null;
  let finished!: () => void;
  const ended = new Promise<void>((r) => { finished = r; });
  const session = new AgentSession(rt.harness.engine, {
    cwd: wt, root: wt, persist: false,
    systemPrompt: systemPrompt(ctx),
    tools: ["Read", "Write", "Edit", "Glob", "Grep", "Bash"],
    // Le fil montre l'action annoncée puis, si le garde la refuse, pourquoi.
    hooks: { PreToolUse: [taskGuard(wt, manifest, (reason) => { void taskEvent(task.id, "info", `Refusé : ${reason.slice(0, 300)}`); })] },
    binding: {
      connection: () => link.connection,
      model: () => route,
      lightModel: () => light,
      toolSchemas: () => new Map(),
      onUsage: (u) => countUsage(app, u, ctx.tally, { feature: "cyberlogie_task", agentId: agent.id, runId: ctx.runId, taskId: task.id }),
      onError: (status, msg) => { void taskEvent(task.id, "error", `Fournisseur${status ? ` (${status})` : ""} : ${msg.slice(0, 300)}`); },
    },
    onMessage: (raw) => {
      const m = raw as unknown as Record<string, any>;
      if (m.type === "assistant" && !m.parent_tool_use_id) {
        for (const b of (Array.isArray(m.message?.content) ? m.message.content : []) as Array<Record<string, any>>) {
          if (b?.type === "text" && String(b.text ?? "").trim()) { lastText = String(b.text).trim(); void taskEvent(task.id, "text", lastText); }
          if (b?.type === "tool_use") { ctx.tally.actions++; void taskEvent(task.id, "tool", describeTool(String(b.name), (b.input ?? {}) as Record<string, unknown>, wt)); }
        }
      } else if (m.type === "result") {
        if (m.is_error || m.subtype !== "success") failure = String(m.result ?? "").trim() || (Array.isArray(m.errors) ? m.errors.join(" ; ") : "") || "échec de l'agent";
        else if (String(m.result ?? "").trim()) lastText = String(m.result).trim();
        finished();
      }
    },
    onExit: (err) => { if (err && !failure) failure = err instanceof Error ? err.message : String(err); finished(); },
  }, message);
  running.set(task.id, session);
  const timeout = Number(process.env.CYBERLOGIE_TASK_TIMEOUT_MS) || 45 * 60_000;
  const timer = setTimeout(() => { failure ??= "délai dépassé"; void session.interrupt(); finished(); }, timeout);
  try { await ended; } finally { clearTimeout(timer); session.close(true); }
  return { lastText, failure, cost: ctx.tally.cost, model };
}

/** Commit, diff, contrôles (noyau, migrations), CI sur la branche, puis le pilote. */
export async function finishTask(ctx: TaskContext, result: WorkerResult) {
  const { task, app, wt, branch, baseSha, manifest, agent } = ctx;
  const now = await getTask(task.id);
  if (now.status === "cancelled") { await taskEvent(task.id, "status", "Tâche annulée"); return; }

  const head = await commitAll(wt, `${task.title}\n\nTâche Cyberlogie ${task.id}`, { name: agent.name, email: `agent-${(agent.id ?? "x").slice(0, 8)}@cyberlogie.local` });
  const stat = await diffStat(wt, baseSha);
  // Une mise à jour du template touche le noyau par nature : ce n'est pas une infraction.
  const violations = task.kind === "upgrade" ? [] : lockedViolations(stat.files, manifest);
  const destructive = await destructiveMigrations(wt, stat.files);
  await updateTask(task.id, {
    head_sha: head ?? await headSha(wt), summary: result.lastText.slice(0, 8000) || null, model: result.model,
    cost_usd: Number((Number(now.cost_usd || 0) + result.cost).toFixed(6)),
    files_changed: stat.files.length, insertions: stat.insertions, deletions: stat.deletions,
    locked_violations: violations, destructive_migrations: destructive,
  });
  if (result.failure && !stat.files.length) throw new Error(result.failure);
  if (!stat.files.length) {
    await updateTask(task.id, { status: "failed", error: "l'agent n'a rien modifié", finished_at: new Date().toISOString() });
    await taskEvent(task.id, "error", "Aucun fichier modifié");
    notify(task.id, "failed");
    return;
  }
  if (result.failure) await taskEvent(task.id, "error", `L'agent s'est arrêté avant la fin : ${result.failure}`);
  await taskEvent(task.id, "info", `${stat.files.length} fichier(s), +${stat.insertions} −${stat.deletions}${violations.length ? `, noyau touché : ${violations.join(", ")}` : ""}${destructive.length ? `, migration destructive : ${destructive.join(", ")}` : ""}`);

  await updateTask(task.id, { status: "checking" });
  await taskEvent(task.id, "status", "CI sur la branche");
  const ci = await startCi({ appId: app.id, ref: branch, taskId: task.id, trigger: "task", dir: wt }, true);
  await updateTask(task.id, { ci_run_id: ci.id });
  await afterChecks(task.id, ci, ctx.rules);
}

function ciFailureNote(ci: CiRunRow): string {
  const step = (ci.steps ?? []).find((s) => s.status === "failed");
  if (!step) return "La CI a échoué. Lance `npm run typecheck`, `npm test` et `npm run build`, puis corrige.";
  return `La CI a échoué à l'étape « ${step.name} » (\`${step.run}\`). Sa sortie (fin) :\n\`\`\`\n${String(step.output ?? "").slice(-3500)}\n\`\`\`\nCorrige la cause, puis vérifie avec la même commande.`;
}

async function toReview(taskId: string, message: string, announce = true) {
  await updateTask(taskId, { status: "review", finished_at: new Date().toISOString() });
  await taskEvent(taskId, "status", message);
  if (announce) notify(taskId, "review");
}

/** Une reprise automatique : la tâche repart à son agent, sur sa branche, avec la note. */
async function autoRevise(task: TaskRow, note: string, why: string, max: number) {
  const attempts = task.attempts + 1;
  await updateTask(task.id, { status: "queued", review_note: note.slice(0, 8000), attempts } as Partial<TaskRow>);
  await taskEvent(task.id, "status", `Reprise automatique (${why}, ${attempts}/${max})`);
  enqueueTask(task.id);
}

/** Après la CI : reprise si rouge, relecture si verte, puis revue humaine (ou fusion automatique). */
async function afterChecks(taskId: string, ci: CiRunRow, rules: string) {
  const task = await getTask(taskId);
  if (task.status === "cancelled") return;
  const app = await getApp(task.app_id);
  const pilot = autopilotOf(app);
  if (ci.status !== "passed") {
    if (task.attempts < pilot.fix_attempts) return autoRevise(task, ciFailureNote(ci), "CI rouge", pilot.fix_attempts);
    return toReview(task.id, pilot.fix_attempts ? "CI en échec après les reprises automatiques : à revoir" : "CI en échec : à revoir");
  }
  if (pilot.ai_review) {
    await taskEvent(task.id, "status", "CI verte : relecture par l'agent relecteur");
    try {
      const review = await reviewTask(app, task, ci, rules, (t) => { void taskEvent(task.id, "info", `Relecture : ${t}`); });
      await updateTask(task.id, { ai_review: review } as Partial<TaskRow>);
      const blocking = review.comments.filter((c) => c.severity !== "minor").length;
      await taskEvent(task.id, "review", `${review.agent_name} : ${review.verdict === "approve" ? "favorable" : `changements demandés (${blocking})`}. ${review.summary}`, { verdict: review.verdict });
      if (review.verdict === "changes" && pilot.revise_on_review && task.attempts < pilot.fix_attempts) {
        return autoRevise(task, reviewNote(review), "relecture", pilot.fix_attempts);
      }
      if (review.verdict === "approve" && pilot.auto_merge && !task.locked_violations.length && !task.destructive_migrations.length) {
        await toReview(task.id, "CI verte et relecture favorable : fusion automatique", false);
        await approveTask(task.id, null).catch(async (e) => { await taskEvent(task.id, "error", `Fusion automatique : ${e instanceof Error ? e.message : e}`); });
        return;
      }
    } catch (e) {
      await taskEvent(task.id, "info", `Relecture automatique indisponible : ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`);
    }
  }
  return toReview(task.id, "CI verte : prête pour votre revue");
}

const reviewing = new Set<string>();

/** Relance la relecture d'une tâche en revue (après un échec ou de nouveaux commits). */
export async function reReview(taskId: string): Promise<TaskRow> {
  const task = await getTask(taskId);
  if (task.status !== "review") throw new Error("seule une tâche en revue se relit");
  if (reviewing.has(task.id)) throw new Error("une relecture est déjà en cours");
  reviewing.add(task.id);
  try { return await runReReview(task); } finally { reviewing.delete(task.id); }
}

async function runReReview(task: TaskRow): Promise<TaskRow> {
  const app = await getApp(task.app_id);
  const ci = task.ci_run_id ? await getCiRun(task.ci_run_id).catch(() => null) : null;
  const p = appPaths(app.id);
  const rules = await readFile(path.join(p.worktrees, task.id, "AGENTS.md"), "utf8").catch(() => readFile(path.join(p.repo, "AGENTS.md"), "utf8").catch(() => ""));
  await taskEvent(task.id, "status", "Relecture relancée");
  try {
    const review = await reviewTask(app, task, ci, rules, (t) => { void taskEvent(task.id, "info", `Relecture : ${t}`); });
    await updateTask(task.id, { ai_review: review } as Partial<TaskRow>);
    const blocking = review.comments.filter((c) => c.severity !== "minor").length;
    await taskEvent(task.id, "review", `${review.agent_name} : ${review.verdict === "approve" ? "favorable" : `changements demandés (${blocking})`}. ${review.summary}`, { verdict: review.verdict });
  } catch (e) {
    await taskEvent(task.id, "info", `Relecture automatique indisponible : ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`);
    throw e;
  }
  return getTask(task.id);
}

function describeTool(name: string, input: Record<string, unknown>, wt: string): string {
  const rel = (f: unknown) => worktreeRel(wt, String(f ?? ""));
  switch (name) {
    case "Write": return `Écrit ${rel(input.file_path)}`;
    case "Edit": case "MultiEdit": return `Modifie ${rel(input.file_path)}`;
    case "Read": return `Lit ${rel(input.file_path)}`;
    case "Bash": return `$ ${String(input.command ?? "").slice(0, 200)}`;
    case "Glob": return `Cherche ${String(input.pattern ?? "")}`;
    case "Grep": return `Cherche « ${String(input.pattern ?? "").slice(0, 80)} »`;
    default: return name;
  }
}

// ── Les décisions humaines ───────────────────────────────────────────────────

export async function cancelTask(taskId: string) {
  const task = await getTask(taskId);
  if (["merged", "rejected", "cancelled"].includes(task.status)) return;
  const i = queue.indexOf(taskId);
  if (i >= 0) queue.splice(i, 1);
  await updateTask(task.id, { status: "cancelled", finished_at: new Date().toISOString() });
  await taskEvent(task.id, "status", "Tâche annulée");
  notify(task.id, "cancelled");
  const s = running.get(taskId);
  if (s) { await s.interrupt(); s.close(true); }
  void pump();
}

/**
 * Fusionne la branche dans main, pousse vers Gitea, lance la CI de main puis
 * staging. `userId` null : fusion automatique du pilote. Un conflit renvoie la
 * tâche à l'agent (il part de main et le résout).
 */
export async function approveTask(taskId: string, userId: string | null, opts: { force?: boolean } = {}) {
  const task = await getTask(taskId);
  if (task.status !== "review") throw new Error("seule une tâche en revue se valide");
  if (task.locked_violations.length && !opts.force) throw new Error(`la branche touche le noyau verrouillé (${task.locked_violations.join(", ")}) : validez en connaissance de cause (force)`);
  const app = await getApp(task.app_id);
  const p = appPaths(app.id);
  await stopTaskPreview(task.id).catch(() => {});
  const merged = await mergeBranch(p.repo, task.branch!, `Fusion : ${task.title}`);
  if (!merged.ok) {
    const pilot = autopilotOf(app);
    await taskEvent(task.id, "error", "Conflit de fusion avec main");
    const max = Math.max(1, pilot.fix_attempts);
    if (task.attempts < max) {
      await autoRevise(task, "La fusion dans main a échoué : ta branche est en conflit avec des changements fusionnés depuis. Cyberlogie fusionne main dans ta branche au départ ; résous les conflits en gardant les deux intentions, puis vérifie typecheck et tests.", "conflit avec main", max);
      throw new Error("Conflit avec main : la tâche repart à son agent pour le résoudre.");
    }
    throw new Error(`conflit de fusion : ${merged.error.slice(0, 500)}`);
  }
  await updateTask(task.id, { status: "merged", head_sha: merged.sha, reviewed_by: userId } as Partial<TaskRow>);
  await taskEvent(task.id, "status", `Fusionnée dans ${app.default_branch} (${merged.sha.slice(0, 8)})${userId ? "" : " par le pilote automatique"}`);
  if (task.kind === "upgrade" && task.template_version) await updateApp(app.id, { template_version: task.template_version });
  notify(task.id, "merged");
  await removeWorktree(p.repo, path.join(p.worktrees, task.id));
  await deleteBranch(p.repo, task.branch!);
  await syncRemote(app);
  void pump();
  void afterMerge(app, merged.sha, userId);
}

async function afterMerge(app: AppRow, sha: string, userId: string | null) {
  const pilot = autopilotOf(app);
  if (pilot.scan_after_merge) {
    void import("./security.ts").then((m) => m.startScan(app.id, userId)).catch((e) => console.warn("[cyberlogie] analyse :", e instanceof Error ? e.message : e));
  }
  const ciRun = await startCi({ appId: app.id, ref: app.default_branch, sha, trigger: "push", userId }, true);
  if ((await getCiRun(ciRun.id)).status !== "passed") return;
  for (const env of await listEnvs(app.id)) {
    if (env.kind !== "preview" && env.auto_deploy && env.branch === app.default_branch) await requestDeploy(env.id, { sha, userId }).catch((e) => console.warn("[cyberlogie] déploiement auto :", e instanceof Error ? e.message : e));
  }
}

export async function rejectTask(taskId: string, userId: string, note?: string) {
  const task = await getTask(taskId);
  if (!["review", "failed"].includes(task.status)) throw new Error("seule une tâche en revue ou en échec se rejette");
  const app = await getApp(task.app_id);
  const p = appPaths(app.id);
  await stopTaskPreview(task.id).catch(() => {});
  await removeWorktree(p.repo, path.join(p.worktrees, task.id));
  if (task.branch) await deleteBranch(p.repo, task.branch);
  await updateTask(task.id, { status: "rejected", review_note: note ?? null, reviewed_by: userId } as Partial<TaskRow>);
  await taskEvent(task.id, "status", `Rejetée${note ? ` : ${note}` : ""}`);
  notify(task.id, "rejected");
  void pump();
}

/** Renvoie la tâche à l'agent, sur la même branche, avec les remarques (décision humaine : ne compte pas dans les reprises). */
export async function reviseTask(taskId: string, note: string) {
  const task = await getTask(taskId);
  if (!["review", "failed"].includes(task.status)) throw new Error("seule une tâche en revue ou en échec se révise");
  await updateTask(task.id, { status: "queued", review_note: note.slice(0, 4000) });
  await taskEvent(task.id, "status", `Révision demandée : ${note.slice(0, 300)}`);
  enqueueTask(task.id);
}

/** Au démarrage : les tâches coupées repartent en file. */
export async function recoverTasks() {
  // Le serveur répond avant la fin du démarrage : une tâche lancée entre-temps tourne
  // déjà ici, elle n'est pas un reste d'une exécution précédente.
  const { data: stale } = await admin().from("cl_tasks").select("id").in("status", ["running", "checking"]);
  const orphans = ((stale ?? []) as Array<{ id: string }>).map((t) => t.id).filter((id) => !running.has(id));
  if (orphans.length) await admin().from("cl_tasks").update({ status: "queued" }).in("id", orphans);
  const { data } = await admin().from("cl_tasks").select("id").eq("status", "queued").order("position").order("created_at");
  for (const t of (data ?? []) as Array<{ id: string }>) if (!running.has(t.id)) enqueueTask(t.id);
}
