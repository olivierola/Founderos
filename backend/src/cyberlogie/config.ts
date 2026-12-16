// Cyberlogie : où vivent les dépôts, les worktrees, les environnements, et
// comment on les sert. Tout est lu à la demande (les tests changent l'environnement).
//
//   CYBERLOGIE_DIR            racine des données (défaut backend/.data/cyberlogie)
//   CYBERLOGIE_TEMPLATES_DIR  les templates (défaut <dépôt>/cyberlogie/templates)
//   CYBERLOGIE_PROXY_PORT     le routeur des environnements (défaut 8790, 0 : éteint)
//   CYBERLOGIE_DOMAIN         le suffixe des adresses locales (défaut localhost)
//   CYBERLOGIE_PORTS          la plage de ports des applications (défaut 4100-4399)
//   CYBERLOGIE_MAX_AGENTS     les tâches d'agents en même temps (défaut 2)
//   GITEA_URL, GITEA_TOKEN    le Gitea intégré (sinon : dépôts git locaux)
//   GITEA_OWNER               l'organisation Gitea des dépôts (défaut cyber)

import path from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const cfg = {
  dataDir: () => path.resolve(process.env.CYBERLOGIE_DIR || path.join(backendDir, ".data", "cyberlogie")),
  templatesDir: () => path.resolve(process.env.CYBERLOGIE_TEMPLATES_DIR || path.join(backendDir, "..", "cyberlogie", "templates")),
  proxyPort: () => Number(process.env.CYBERLOGIE_PROXY_PORT ?? 8790),
  domain: () => process.env.CYBERLOGIE_DOMAIN || "localhost",
  ports: (): [number, number] => {
    const m = String(process.env.CYBERLOGIE_PORTS ?? "4100-4399").match(/^(\d+)-(\d+)$/);
    return m ? [Number(m[1]), Number(m[2])] : [4100, 4399];
  },
  maxAgents: () => Math.max(1, Number(process.env.CYBERLOGIE_MAX_AGENTS) || 2),
  gitea: () => {
    const url = (process.env.GITEA_URL ?? "").replace(/\/+$/, "");
    const token = process.env.GITEA_TOKEN ?? "";
    return url && token ? { url, token, owner: process.env.GITEA_OWNER || "cyber" } : null;
  },
};

/** Les dossiers d'une application. */
export function appPaths(appId: string) {
  const root = path.join(cfg.dataDir(), "apps", safeId(appId));
  return {
    root,
    repo: path.join(root, "repo"),
    worktrees: path.join(root, "worktrees"),
    envs: path.join(root, "envs"),
    data: path.join(root, "data"),
    backups: path.join(root, "backups"),
    logs: path.join(root, "logs"),
  };
}

export function safeId(id: string): string {
  const s = String(id).replace(/[^A-Za-z0-9_-]+/g, "");
  if (!s || s.length > 80) throw new Error("identifiant invalide");
  return s;
}

/** L'adresse locale d'un environnement : http://<env>--<app>.localhost:8790 */
export function envUrl(appSlug: string, envName: string): string {
  const port = cfg.proxyPort();
  return `http://${envHost(appSlug, envName)}${port === 80 ? "" : `:${port}`}`;
}

export function envHost(appSlug: string, envName: string): string {
  return `${envName}--${appSlug}.${cfg.domain()}`;
}
