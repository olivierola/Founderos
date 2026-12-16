// L'hôte du moteur d'agents dans le backend : le Claude Agent SDK
// (docs/harness-claude-sdk).
//
// Chaque run tourne dans un sous-processus Claude Code (engine.ts), qui ne
// parle qu'à la passerelle locale des modèles (llm-gateway.ts) démarrée ici.
// FounderOS s'y branche par un serveur MCP en processus par session
// (toolkit/mcp.ts), des hooks et la passerelle.
//
// Démarré par le backend sauf HARNESS_AGENTS=0. Les sessions sont écrites sur
// disque : un seul réplica, HARNESS_DIR sur un volume qui dure.
//
// Ce qu'il garde sur disque, sous `dataDir` :
//   claude/             CLAUDE_CONFIG_DIR des sous-processus (sessions du SDK).
//                       La source de vérité métier reste Postgres.
//   agents/<agent_id>/  dossier de travail de chaque agent
//   outputs/, ledger/   sorties conservées, registre des appels (outputs.ts, ledger.ts)

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { startLlmGateway, type LlmGateway } from "./llm-gateway.ts";
import type { AgentSession, EngineHost } from "./engine.ts";
import { quiet } from "./quiet.ts";

export interface HarnessOptions {
  /** Racine des données du harnais. */
  dataDir: string;
  /** Journal : avertissements et erreurs du moteur. */
  log?: (level: string, message: string) => void;
}

export interface Harness {
  readonly dataDir: string;
  readonly engine: EngineHost;
  readonly gateway: LlmGateway;
  /** Les sessions ouvertes de ce processus, par identifiant. */
  readonly sessions: Map<string, AgentSession>;
  /** Le dossier de travail d'un agent, créé au besoin. */
  agentDir(agentId: string): Promise<string>;
  close(): Promise<void>;
}

/** Un identifiant sûr comme nom de dossier (pas de séparateur, pas de « .. »). */
export function safeSegment(id: string): string {
  const s = String(id).replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
  if (!s) throw new Error("identifiant vide");
  return s;
}

export async function createHarness(options: HarnessOptions): Promise<Harness> {
  const dataDir = path.resolve(options.dataDir);
  const configDir = path.join(dataDir, "claude");
  await mkdir(configDir, { recursive: true });
  await mkdir(path.join(dataDir, "agents"), { recursive: true });
  const log = (m: string) => options.log?.("warn", m);
  const gateway = await startLlmGateway({ log });
  const sessions = new Map<string, AgentSession>();
  const engine: EngineHost = {
    dataDir, gateway, configDir, log,
    ...(process.env.HARNESS_CLAUDE_PATH ? { executable: process.env.HARNESS_CLAUDE_PATH } : {}),
  };
  return {
    dataDir, engine, gateway, sessions,
    agentDir: async (agentId) => {
      const dir = path.join(dataDir, "agents", safeSegment(agentId));
      await mkdir(dir, { recursive: true });
      return dir;
    },
    close: async () => {
      const open = [...sessions.values()];
      for (const s of open) s.close(true);
      await Promise.all(open.map((s) => s.done.catch(() => {})));
      sessions.clear();
      await gateway.close();
    },
  };
}

// ── L'hôte du processus ──────────────────────────────────────────────────────

let current: Promise<Harness> | null = null;

/** Démarre l'hôte du backend (une fois). */
export function startHarness(options: HarnessOptions): Promise<Harness> {
  current ??= createHarness(options);
  return current;
}

/** L'hôte du backend, ou null s'il n'est pas démarré (mode cloud, interrupteur). */
export function harness(): Promise<Harness> | null {
  return current;
}

/** Ferme l'hôte (arrêt du backend) : les runs en cours seront repris au redémarrage. */
export async function stopHarness(): Promise<void> {
  const h = current;
  current = null;
  if (h) await (await h).close().catch(quiet("harness/host"));
}
