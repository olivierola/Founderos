// Le service Cyberlogie dans le backend : le routeur des environnements, la
// reprise de ce qui tournait, la file des agents. CYBERLOGIE=0 pour s'en passer.
import { recoverTasks } from "./agents.ts";
import { cfg } from "./config.ts";
import { restoreDomainRoutes } from "./domains.ts";
import { resumeEnvironments } from "./envs.ts";
import { pruneDepsStores } from "./install.ts";
import { startHealthMonitor, stopHealthMonitor } from "./observe.ts";
import { stopAll, sweepOrphans } from "./processes.ts";
import { startProxy, stopProxy } from "./proxy.ts";

let started = false;
let proxyPort: number | null = null;

export async function startCyberlogie() {
  if (started || process.env.CYBERLOGIE === "0") return;
  started = true;
  proxyPort = await startProxy();
  if (proxyPort) console.log(`[cyberlogie] routeur des environnements : http://*.${cfg.domain()}:${proxyPort}`);
  await restoreDomainRoutes().catch((e) => console.warn("[cyberlogie] domaines :", e instanceof Error ? e.message : e));
  await sweepOrphans().then((n) => { if (n) console.log(`[cyberlogie] ${n} serveur(s) orphelin(s) d'une exécution précédente arrêté(s)`); }, () => {});
  // Les tâches d'abord (rien que la base) ; les environnements démarrent ensuite, plus lentement.
  await recoverTasks().catch((e) => console.warn("[cyberlogie] reprise des tâches :", e instanceof Error ? e.message : e));
  await resumeEnvironments().catch((e) => console.warn("[cyberlogie] reprise des environnements :", e instanceof Error ? e.message : e));
  startHealthMonitor();
  void pruneDepsStores().then((n) => { if (n) console.log(`[cyberlogie] ${n} dépôt(s) de dépendances inutilisé(s) retiré(s)`); }, () => {});
}

export async function stopCyberlogie() {
  if (!started) return;
  started = false;
  stopHealthMonitor();
  await stopAll();
  await stopProxy();
}

export const agentLoadInfo = () => ({ running: started, proxy_listening: proxyPort });
