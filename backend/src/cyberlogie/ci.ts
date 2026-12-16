// La CI d'une application : les étapes de cyber.yaml (install, typecheck,
// test, build…), dans l'ordre, sur un commit. Exécutée par Cyberlogie dans un
// worktree ; la même liste tourne dans Gitea Actions quand un runner est branché.
import { randomBytes } from "node:crypto";
import path from "node:path";
import { appPaths } from "./config.ts";
import { cleanEnv, run } from "./exec.ts";
import { checkoutDetached, headSha } from "./git.ts";
import { ensureDeps, INSTALL_STEP } from "./install.ts";
import { readManifest } from "./manifest.ts";
import { getApp, getCiRun, insert, updateCiRun, type CiRunRow, type CiStep } from "./store.ts";

const STEP_TIMEOUT = () => Number(process.env.CYBERLOGIE_CI_STEP_TIMEOUT_MS) || 15 * 60_000;
const chains = new Map<string, Promise<unknown>>();

/** Une à la fois par application (les étapes se partagent les dossiers). */
function serial<T>(appId: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(appId) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(appId, next.catch(() => {}));
  return next;
}

const safeRef = (ref: string) => ref.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 60);

export interface CiRequest { appId: string; ref: string; sha?: string; taskId?: string | null; trigger: "task" | "push" | "manual" | "deploy"; userId?: string | null; dir?: string }

/** Crée le run (en file) et le lance ; `wait` : attendre la fin. */
export async function startCi(req: CiRequest, wait = false): Promise<CiRunRow> {
  const row = await insert<CiRunRow>("cl_ci_runs", { app_id: req.appId, task_id: req.taskId ?? null, ref: req.ref, sha: req.sha ?? null, trigger: req.trigger, status: "queued", created_by: req.userId ?? null });
  const done = serial(req.appId, () => executeCi(row.id, req)).catch((e) => console.error("[cyberlogie] ci :", e instanceof Error ? e.message : e));
  if (wait) { await done; return getCiRun(row.id); }
  return row;
}

async function executeCi(runId: string, req: CiRequest) {
  const app = await getApp(req.appId);
  const p = appPaths(app.id);
  let dir = req.dir;
  let sha = req.sha;
  if (!dir) {
    sha ??= await headSha(p.repo, req.ref);
    dir = path.join(p.worktrees, `ci-${safeRef(req.ref)}`);
    await checkoutDetached(p.repo, dir, sha);
  } else {
    sha ??= await headSha(dir);
  }
  const manifest = await readManifest(dir);
  const steps: CiStep[] = manifest.ci.map((s) => ({ name: s.name, run: s.run, status: "pending" }));
  await updateCiRun(runId, { status: "running", sha, steps, started_at: new Date().toISOString() });
  const env = cleanEnv({
    CI: "1",
    BETTER_AUTH_SECRET: randomBytes(24).toString("base64url"),
    DATABASE_URL: "pglite://memory",
    // Le build de la CI ne touche pas au .next d'un serveur de dev du même dossier.
    NEXT_DIST_DIR: ".next-ci",
  });
  let failed = false;
  for (const step of steps) {
    if (failed) { step.status = "skipped"; continue; }
    step.status = "running";
    await updateCiRun(runId, { steps });
    const t0 = Date.now();
    try {
      if (INSTALL_STEP.test(step.run)) {
        const r = await ensureDeps(dir);
        step.cached = r.cached;
        step.output = r.output.slice(-6000);
        step.status = "passed";
      } else {
        const r = await run(step.run, { cwd: dir, env, timeoutMs: STEP_TIMEOUT() });
        step.output = (r.timedOut ? "délai dépassé\n" : "") + r.output.slice(-8000);
        step.status = r.code === 0 ? "passed" : "failed";
      }
    } catch (e) {
      step.output = (e instanceof Error ? e.message : String(e)).slice(-8000);
      step.status = "failed";
    }
    step.duration_ms = Date.now() - t0;
    if (step.status === "failed") failed = true;
    await updateCiRun(runId, { steps });
  }
  await updateCiRun(runId, { status: failed ? "failed" : "passed", steps, finished_at: new Date().toISOString() });
}
