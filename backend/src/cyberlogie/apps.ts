// Créer une application à partir d'un template : sa ligne, son équipe, ses
// trois environnements (aperçu, staging, production) et leurs secrets, puis
// son dépôt (copie du template, premier commit, Gitea si branché) et ses
// dépendances, en arrière-plan.
import { cp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { appPaths, cfg } from "./config.ts";
import { headSha, initRepo } from "./git.ts";
import { createGiteaRepo, deleteGiteaRepo, pushToGitea } from "./gitea.ts";
import { ensureDeps } from "./install.ts";
import { startEnvironment, stopApp } from "./envs.ts";
import { admin, getApp, insert, listEnvs, updateApp, type AppRow, type EnvRow } from "./store.ts";
import { seedEnvSecrets } from "./vars.ts";

export const ROLES = ["orchestrator", "product", "architect", "frontend", "backend", "fullstack", "qa", "devops", "reviewer"] as const;
/** Les rôles qui reçoivent des tâches (l'orchestrateur répartit, il ne code pas). */
export const WORK_ROLES = ROLES.filter((r) => r !== "orchestrator");
export type Role = (typeof ROLES)[number];

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
}

async function uniqueSlug(workspaceId: string, base: string): Promise<string> {
  const { data } = await admin().from("cl_apps").select("slug").eq("workspace_id", workspaceId).like("slug", `${base}%`);
  const taken = new Set(((data ?? []) as Array<{ slug: string }>).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  throw new Error("nom déjà pris");
}

export interface CreateAppInput {
  workspaceId: string; projectId?: string | null; name: string; description?: string; template?: string;
  formula?: "cloud" | "self_hosted"; targetId?: string | null; agents?: Array<{ agent_id: string; role: Role }>; userId: string;
  /** La demande écrite sur l'accueil : envoyée au pilote dès que l'application est prête. */
  brief?: string; briefMode?: "build" | "plan";
  /** Les images jointes à la demande (déjà enregistrées, sans application). */
  briefAssets?: string[];
}

export async function createApplication(input: CreateAppInput): Promise<AppRow> {
  const template = input.template || "cyber-base";
  const tplDir = path.join(cfg.templatesDir(), template);
  if (!existsSync(path.join(tplDir, "cyber.yaml"))) throw new Error(`template inconnu : ${template}`);
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("un nom est requis");
  const version = ((await readFile(path.join(tplDir, "cyber.yaml"), "utf8")).match(/^version:\s*(.+)$/m)?.[1] ?? "1.0.0").trim();
  const app = await insert<AppRow>("cl_apps", {
    workspace_id: input.workspaceId, project_id: input.projectId ?? null, name, slug: await uniqueSlug(input.workspaceId, slugify(name)),
    description: input.description?.trim() || null, template, template_version: version, status: "creating",
    git_provider: cfg.gitea() ? "gitea" : "local", formula: input.formula ?? "cloud", target_id: input.targetId ?? null, created_by: input.userId,
    settings: input.brief?.trim() ? { brief: input.brief.trim().slice(0, 8000), brief_mode: input.briefMode === "plan" ? "plan" : "build", brief_assets: input.briefAssets ?? [] } : {},
  });
  if (input.briefAssets?.length) {
    const { attachAssets, ownedAssets } = await import("./assets.ts");
    await attachAssets(app.id, await ownedAssets(input.workspaceId, input.briefAssets));
  }
  if (input.agents?.length) await setTeam(app.id, input.agents);
  const envs: Array<Partial<EnvRow>> = [
    { kind: "preview", name: "preview", branch: app.default_branch },
    { kind: "staging", name: "staging", branch: app.default_branch, auto_deploy: true },
    { kind: "production", name: "production", branch: app.default_branch, requires_approval: true },
  ];
  for (const e of envs) {
    const row = await insert<EnvRow>("cl_environments", { app_id: app.id, ...e });
    await seedEnvSecrets(app.id, row.id);
  }
  void scaffold(app.id).catch(async (e) => {
    console.error("[cyberlogie] création :", e instanceof Error ? e.message : e);
    await updateApp(app.id, { status: "error", status_detail: (e instanceof Error ? e.message : String(e)).slice(0, 2000) }).catch(() => {});
  });
  return app;
}

export async function setTeam(appId: string, agents: Array<{ agent_id: string; role: string }>) {
  await admin().from("cl_app_agents").delete().eq("app_id", appId);
  const rows = agents.filter((a) => a.agent_id && (ROLES as readonly string[]).includes(a.role)).map((a) => ({ app_id: appId, agent_id: a.agent_id, role: a.role }));
  if (rows.length) {
    const { error } = await admin().from("cl_app_agents").insert(rows);
    if (error) throw new Error(error.message);
  }
}

const SKIP = new Set(["node_modules", ".next", ".data", ".git", "test-results", "playwright-report"]);

/** Le dépôt : copie du template, nom de l'application, premier commit, Gitea, dépendances. */
export async function scaffold(appId: string) {
  const app = await getApp(appId);
  const p = appPaths(app.id);
  const tplDir = path.join(cfg.templatesDir(), app.template);
  await rm(p.repo, { recursive: true, force: true });
  await mkdir(p.root, { recursive: true });
  await updateApp(app.id, { status_detail: "Copie du template" });
  await cp(tplDir, p.repo, { recursive: true, filter: (src) => !SKIP.has(path.basename(src)) && !/\.tsbuildinfo$/.test(src) });
  const pkgPath = path.join(p.repo, "package.json");
  const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as Record<string, unknown>;
  pkg.name = app.slug;
  await writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  await initRepo(p.repo, app.default_branch);
  if (cfg.gitea()) {
    await updateApp(app.id, { status_detail: "Dépôt Gitea" });
    const repo = await createGiteaRepo(app.slug, app.description ?? app.name);
    await pushToGitea(p.repo, repo.cloneUrl, app.default_branch);
    await updateApp(app.id, { git_remote: repo.cloneUrl, git_web_url: repo.webUrl });
  }
  await updateApp(app.id, { status_detail: "Installation des dépendances" });
  await ensureDeps(p.repo);
  await updateApp(app.id, { status: "ready", status_detail: `Prêt (${(await headSha(p.repo)).slice(0, 8)})` });
  await kickoff(app.id);
}

/** Après la création : la demande de l'accueil part au pilote et l'aperçu démarre (comme un atelier qui s'allume). */
async function kickoff(appId: string) {
  const app = await getApp(appId);
  const brief = typeof app.settings?.brief === "string" ? app.settings.brief : "";
  if (!brief || app.settings?.brief_sent || !app.created_by) return;
  await updateApp(app.id, { settings: { ...app.settings, brief_sent: true } });
  const preview = (await listEnvs(app.id)).find((e) => e.kind === "preview");
  if (preview) void startEnvironment(preview.id).catch((e) => console.warn("[cyberlogie] aperçu :", e instanceof Error ? e.message : e));
  // Import différé : assistant.ts importe ce module (ROLES).
  const { startChat } = await import("./assistant.ts");
  const assets = Array.isArray(app.settings?.brief_assets) ? (app.settings.brief_assets as string[]) : [];
  await startChat(app.id, app.created_by, brief, app.settings?.brief_mode === "plan" ? "plan" : "build", assets)
    .catch((e) => console.warn("[cyberlogie] premier message :", e instanceof Error ? e.message : e));
}

/** Supprime tout : processus, fichiers, dépôt Gitea, lignes. */
export async function deleteApplication(appId: string) {
  const app = await getApp(appId);
  await stopApp(app.id);
  if (app.git_provider === "gitea") await deleteGiteaRepo(app.slug);
  await rm(appPaths(app.id).root, { recursive: true, force: true, maxRetries: 3 }).catch((e) => console.warn("[cyberlogie] suppression des fichiers :", e instanceof Error ? e.message : e));
  const { error } = await admin().from("cl_apps").delete().eq("id", app.id);
  if (error) throw new Error(error.message);
}

/** Pousse la branche principale vers Gitea si l'application y a son dépôt. */
export async function syncRemote(app: AppRow, branch = app.default_branch) {
  if (app.git_provider !== "gitea" || !app.git_remote) return;
  await pushToGitea(appPaths(app.id).repo, app.git_remote, branch).catch((e) => console.warn("[cyberlogie] push Gitea :", e instanceof Error ? e.message : e));
}
