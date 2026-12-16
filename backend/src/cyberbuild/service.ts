// Le service Cyberbuild dans le backend : la reprise des travaux coupés et la
// file des agents créatifs. CYBERBUILD=0 pour s'en passer.
import { closeRenderer } from "../suite/render.ts";
import { recoverJobs, stopJobs } from "./jobs.ts";

let started = false;

export async function startCyberbuild() {
  if (started || process.env.CYBERBUILD === "0") return;
  started = true;
  await recoverJobs().catch((e) => console.warn("[cyberbuild] reprise des travaux :", e instanceof Error ? e.message : e));
}

export async function stopCyberbuild() {
  if (!started) return;
  started = false;
  stopJobs();
  await closeRenderer().catch(() => {});
}
