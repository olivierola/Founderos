// Pourquoi un run a échoué, dit à la personne qui peut y faire quelque chose.
//
// L'ancien moteur traduisait les refus du fournisseur de modèles (quota, crédit,
// clé, déploiement introuvable) ; le retrait d'internal-agent-run les avait
// perdus, et l'accueil affichait « tool chat failed: 429 {"error"… » brut.
//
// Trois usages :
//   - le message du run (error_message, conversation, salle) : la cause et
//     l'action, le détail brut en fin de ligne ;
//   - `internal_agent_runs.failure_kind` (0320) : le disjoncteur des missions
//     (pj_agent_autorun_queue) ne compte que les échecs de l'agent. Un quota
//     épuisé n'est pas la faute de la mission, il ne doit pas la mettre en pause ;
//   - le refroidissement d'une connexion : après un quota, un crédit épuisé ou
//     une clé refusée, les runs sans personne derrière (missions, salles,
//     workflows, collègues) ne repartent pas avant le délai. Ils échouaient
//     sinon un par un, chacun après ses tentatives, sur la même cause.

import type { AgentRow } from "../agents/context.ts";

import {
  classifyFailure, isProviderFailure, type ClassifiedFailure, type FailureKind,
} from "../edge/_shared/failure-kinds.ts";

export { classifyFailure, isProviderFailure, type ClassifiedFailure, type FailureKind };

// ── Le refroidissement des connexions ────────────────────────────────────────

/** La connexion d'un agent, telle qu'agent-profile.ts la choisit, sans la charger. */
export function connectionKeyOf(agent: Pick<AgentRow, "hosted_provider_id" | "hosted_endpoint_url" | "hosted_model"> & { workspace_id?: string }): string {
  if (agent.hosted_provider_id) return `connector:${agent.hosted_provider_id}`;
  if (agent.hosted_endpoint_url && agent.hosted_model) return `server:${agent.hosted_endpoint_url}`;
  return "platform";
}

const MIN = 60_000;

interface Cooldown { until: number; kind: FailureKind; message: string }
const cooldowns = new Map<string, Cooldown>();

/** Note l'échec d'une connexion : elle refroidit le temps que sa cause l'exige. */
export function noteFailure(key: string, failure: ClassifiedFailure, now = Date.now()): void {
  if (!isProviderFailure(failure.kind) || failure.cooldownMs <= 0) return;
  const until = now + failure.cooldownMs;
  const prev = cooldowns.get(key);
  if (!prev || prev.until < until) cooldowns.set(key, { until, kind: failure.kind, message: failure.message });
}

/** Un run réussi sur la connexion : elle est de nouveau saine. */
export function noteSuccess(key: string): void {
  cooldowns.delete(key);
}

/** Le refroidissement en cours d'une connexion, ou null. */
export function cooldownOf(key: string, now = Date.now()): Cooldown | null {
  const c = cooldowns.get(key);
  if (!c) return null;
  if (c.until <= now) {
    cooldowns.delete(key);
    return null;
  }
  return c;
}

/** Le message d'un run qui ne part pas parce que sa connexion refroidit. */
export function cooldownMessage(c: Cooldown, now = Date.now()): string {
  const minutes = Math.max(1, Math.round((c.until - now) / MIN));
  const when = minutes >= 90 ? `dans ${Math.round(minutes / 60)} h environ` : `dans ${minutes} min environ`;
  return `Pas lancé : ${c.message.split(" Détail :")[0]} Nouvel essai possible ${when}.`;
}

/** Pour les tests. */
export function resetCooldowns(): void {
  cooldowns.clear();
}
