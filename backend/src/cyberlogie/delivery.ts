// La livraison d'une application (CI/CD), sur une fenêtre de jours :
//   DORA          fréquence de déploiement, délai de mise en production, taux
//                 d'échec des changements, temps de rétablissement ;
//   CI            taux de réussite, durée médiane, étapes lentes ou fragiles ;
//   le flux       ce qui est sur main mais pas encore en staging ou en production.
// Tout vient des tables de Cyberlogie et du dépôt : rien à brancher.

import { appPaths } from "./config.ts";
import { headSha, logRange } from "./git.ts";
import { admin, getApp, listEnvs } from "./store.ts";

const DAY = 86_400_000;
const OK_DEPLOY = new Set(["live", "superseded"]);
const DONE_DEPLOY = new Set(["live", "superseded", "failed"]);

type Level = "elite" | "high" | "medium" | "low" | null;

interface Dep { id: string; environment_id: string; sha: string | null; status: string; rollback_of: string | null; created_at: string; started_at: string | null; finished_at: string | null }
interface Run { id: string; ref: string; sha: string | null; trigger: string; status: string; steps: Array<{ name: string; status: string; duration_ms?: number; cached?: boolean }> | null; started_at: string | null; finished_at: string | null; created_at: string }
interface Task { id: string; status: string; attempts: number; started_at: string | null; finished_at: string | null; created_at: string }

const t = (s: string | null | undefined) => (s ? new Date(s).getTime() : Number.NaN);
const median = (xs: number[]): number | null => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const dayKey = (iso: string) => iso.slice(0, 10);

function level(value: number | null, thresholds: [number, number, number], higherIsBetter: boolean): Level {
  if (value === null) return null;
  const [a, b, c] = thresholds;
  if (higherIsBetter) return value >= a ? "elite" : value >= b ? "high" : value >= c ? "medium" : "low";
  return value <= a ? "elite" : value <= b ? "high" : value <= c ? "medium" : "low";
}

export async function delivery(appId: string, days = 30) {
  const app = await getApp(appId);
  const window = Math.max(7, Math.min(90, days));
  const since = new Date(Date.now() - window * DAY).toISOString();
  const envs = await listEnvs(app.id);
  const prod = envs.find((e) => e.kind === "production");
  const staging = envs.find((e) => e.kind === "staging");
  const [{ data: depData }, { data: runData }, { data: taskData }] = await Promise.all([
    admin().from("cl_deployments").select("id, environment_id, sha, status, rollback_of, created_at, started_at, finished_at").eq("app_id", app.id).gte("created_at", since).order("created_at"),
    admin().from("cl_ci_runs").select("id, ref, sha, trigger, status, steps, started_at, finished_at, created_at").eq("app_id", app.id).gte("created_at", since).order("created_at"),
    admin().from("cl_tasks").select("id, status, attempts, started_at, finished_at, created_at").eq("app_id", app.id).gte("created_at", since),
  ]);
  const deps = (depData ?? []) as Dep[];
  const runs = (runData ?? []) as Run[];
  const tasks = (taskData ?? []) as Task[];

  // ── DORA (sur la production ; à défaut, le staging) ──
  const target = prod && deps.some((d) => d.environment_id === prod.id) ? prod : staging ?? prod;
  const onTarget = deps.filter((d) => d.environment_id === target?.id);
  const okDeps = onTarget.filter((d) => OK_DEPLOY.has(d.status));
  const doneDeps = onTarget.filter((d) => DONE_DEPLOY.has(d.status));
  const perWeek = okDeps.length / (window / 7);

  const merged = tasks.filter((x) => x.status === "merged");
  const leads: number[] = [];
  for (const task of merged) {
    const ready = t(task.finished_at);
    const dep = okDeps.find((d) => t(d.created_at) >= ready);
    if (dep) leads.push(t(dep.finished_at ?? dep.created_at) - t(task.started_at ?? task.created_at));
  }
  const leadHours = median(leads) === null ? null : median(leads)! / 3_600_000;

  const failures = doneDeps.filter((d) => d.status === "failed" || d.rollback_of);
  const cfr = doneDeps.length ? (failures.length / doneDeps.length) * 100 : null;

  const restores: number[] = [];
  for (const f of onTarget.filter((d) => d.status === "failed")) {
    const next = okDeps.find((d) => t(d.created_at) > t(f.created_at));
    if (next) restores.push(t(next.finished_at ?? next.created_at) - t(f.finished_at ?? f.created_at));
  }
  const mttrMinutes = median(restores) === null ? null : median(restores)! / 60_000;

  const days_ = Array.from({ length: window }, (_, i) => dayKey(new Date(Date.now() - (window - 1 - i) * DAY).toISOString()));
  const deploySeries = days_.map((d) => ({ day: d, count: okDeps.filter((x) => dayKey(x.created_at) === d).length }));

  // ── CI ──
  const finished = runs.filter((r) => r.status === "passed" || r.status === "failed");
  const passed = finished.filter((r) => r.status === "passed").length;
  const ciDurations = finished.map((r) => t(r.finished_at) - t(r.started_at));
  const steps = new Map<string, { name: string; runs: number; failures: number; total_ms: number; timed: number; cached: number }>();
  for (const r of finished) {
    for (const s of r.steps ?? []) {
      const e = steps.get(s.name) ?? { name: s.name, runs: 0, failures: 0, total_ms: 0, timed: 0, cached: 0 };
      if (s.status === "skipped") { steps.set(s.name, e); continue; }
      e.runs++;
      if (s.status === "failed") e.failures++;
      if (s.cached) e.cached++;
      else if (typeof s.duration_ms === "number") { e.total_ms += s.duration_ms; e.timed++; }
      steps.set(s.name, e);
    }
  }
  const bySha = new Map<string, Set<string>>();
  for (const r of finished) if (r.sha) bySha.set(r.sha, (bySha.get(r.sha) ?? new Set()).add(r.status));
  const flaky = [...bySha.values()].filter((s) => s.size > 1).length;
  const ciSeries = days_.map((d) => {
    const list = finished.filter((r) => dayKey(r.created_at) === d);
    return { day: d, passed: list.filter((r) => r.status === "passed").length, failed: list.filter((r) => r.status === "failed").length };
  });

  // ── Le flux : main, staging, production ──
  const repo = appPaths(app.id).repo;
  const head = app.status === "ready" ? await headSha(repo, app.default_branch).catch(() => null) : null;
  const currentIds = envs.map((e) => e.current_deployment_id).filter((x): x is string => !!x);
  const { data: current } = currentIds.length ? await admin().from("cl_deployments").select("id, sha, finished_at").in("id", currentIds) : { data: [] };
  const flow = await Promise.all(envs.filter((e) => e.kind !== "preview").map(async (e) => {
    const dep = ((current ?? []) as Array<{ id: string; sha: string | null; finished_at: string | null }>).find((d) => d.id === e.current_deployment_id);
    let behind: number | null = null;
    let pending: Array<{ sha: string; subject: string }> = [];
    if (head && dep?.sha) {
      const commits = await logRange(repo, dep.sha, head, 50).catch(() => []);
      behind = commits.length;
      pending = commits.slice(0, 8).map((c) => ({ sha: c.sha, subject: c.subject }));
    } else if (head) {
      behind = null;
    }
    return { env: e.name, kind: e.kind, status: e.status, sha: dep?.sha ?? null, since: dep?.finished_at ?? null, behind, pending };
  }));

  return {
    window,
    target: target?.name ?? null,
    dora: {
      frequency: { per_week: Math.round(perWeek * 10) / 10, total: okDeps.length, level: okDeps.length ? level(perWeek, [7, 1, 0.25], true) : null },
      lead_time: { hours: leadHours === null ? null : Math.round(leadHours * 10) / 10, samples: leads.length, level: level(leadHours, [24, 168, 720], false) },
      change_failure: { percent: cfr === null ? null : Math.round(cfr), failures: failures.length, total: doneDeps.length, level: level(cfr, [5, 10, 15], false) },
      restore: { minutes: mttrMinutes === null ? null : Math.round(mttrMinutes), samples: restores.length, level: level(mttrMinutes, [60, 1440, 10080], false) },
    },
    deploys: deploySeries,
    ci: {
      total: finished.length, passed, failed: finished.length - passed,
      success_rate: finished.length ? Math.round((passed / finished.length) * 100) : null,
      median_seconds: median(ciDurations) === null ? null : Math.round(median(ciDurations)! / 1000),
      flaky,
      series: ciSeries,
      steps: [...steps.values()].map((s) => ({ name: s.name, runs: s.runs, failures: s.failures, avg_seconds: s.timed ? Math.round(s.total_ms / s.timed / 100) / 10 : null, cached: s.cached })),
    },
    tasks: {
      merged: merged.length,
      first_pass: merged.length ? Math.round((merged.filter((x) => x.attempts <= 1).length / merged.length) * 100) : null,
      cycle_hours: (() => { const m = median(merged.map((x) => t(x.finished_at) - t(x.started_at ?? x.created_at))); return m === null ? null : Math.round((m / 3_600_000) * 10) / 10; })(),
    },
    flow: { head, envs: flow },
  };
}
