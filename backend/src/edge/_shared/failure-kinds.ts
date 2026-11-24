// Pourquoi un run a échoué, dit à la personne qui peut y faire quelque chose.
// Sans dépendance : le moteur (harness/failures.ts) et le front (l'affichage
// des échecs déjà en base) le partagent.

export type FailureKind =
  | "provider_quota"
  | "provider_credits"
  | "provider_auth"
  | "provider_model"
  | "provider_policy"
  | "provider_unavailable"
  | "budget"
  | "guardrail"
  | "agent";

export interface ClassifiedFailure {
  kind: FailureKind;
  /** Ce qu'on affiche : la cause, puis ce qu'il faut faire. */
  message: string;
  /** Combien de temps la connexion refroidit (0 : pas du tout). */
  cooldownMs: number;
}

const MODELS_PAGE = "Organisation › Outils des agents › Modèles";
const MIN = 60_000;

export const isProviderFailure = (kind: string | null | undefined): boolean => !!kind && kind.startsWith("provider_");

/** Le détail brut, court, sans le préfixe technique de l'ancien moteur. */
function detailOf(raw: string): string {
  return raw.replace(/^tool chat failed:\s*/i, "").replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Les millisecondes jusqu'à minuit UTC : les quotas journaliers d'OpenRouter s'y remettent à zéro. */
function untilUtcMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
}

/** Classe un échec d'après son message. Ce qui n'est pas reconnu est un échec de l'agent. */
export function classifyFailure(raw: string, now = Date.now()): ClassifiedFailure {
  const text = String(raw ?? "");
  const detail = detailOf(text);
  const withDetail = (m: string) => (detail && !m.includes(detail) ? `${m} Détail : ${detail}` : m);

  // Déjà traduit par la plateforme (plafond de l'offre, crédits de l'espace).
  if (/Plafond de l'offre atteint|Crédits IA épuisés/i.test(text)) {
    return { kind: "budget", message: text, cooldownMs: 0 };
  }
  if (/guardrail|garde-fou/i.test(text) && !/garde-fou de sortie/i.test(text)) {
    return { kind: "guardrail", message: text, cooldownMs: 0 };
  }
  // Le backend refuse lui-même d'appeler ce fournisseur (LLM_UPSTREAM épinglé).
  if (/n'autorise que|garde-fou de sortie|LlmUpstreamPolicy/i.test(text)) {
    return {
      kind: "provider_policy",
      message: withDetail(`Ce déploiement n'autorise pas ce fournisseur de modèles. Choisissez un modèle de la connexion configurée (${MODELS_PAGE}).`),
      cooldownMs: 10 * MIN,
    };
  }
  if (/\b402\b|payment required|insufficient[_ ](credits|funds|balance|quota)|credits? (are |is )?(exhausted|depleted)|crédits? .*épuisés|out of credits/i.test(text)) {
    return {
      kind: "provider_credits",
      message: withDetail(`Le compte du fournisseur de modèles n'a plus de crédit. Rechargez-le, ou choisissez une autre connexion (${MODELS_PAGE}).`),
      cooldownMs: 30 * MIN,
    };
  }
  if (/free-models-per-day/i.test(text)) {
    return {
      kind: "provider_quota",
      message: withDetail(`Le quota journalier de modèles gratuits est épuisé. Le travail reprendra après sa remise à zéro (minuit UTC) ; pour ne plus en dépendre, passez sur un modèle payant (${MODELS_PAGE}).`),
      cooldownMs: Math.min(untilUtcMidnight(now), 6 * 60 * MIN),
    };
  }
  if (/\b429\b|rate.?limit|too many requests|quota|épuisé pour la période/i.test(text)) {
    return {
      kind: "provider_quota",
      message: withDetail("Le fournisseur de modèles limite les appels pour le moment. Le travail reprendra dans quelques minutes."),
      cooldownMs: 5 * MIN,
    };
  }
  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|invalid[_ ]api[_ ]key|incorrect api key|refuse la clé/i.test(text)) {
    const code = /\b(401|403)\b/.exec(text)?.[1];
    return {
      kind: "provider_auth",
      message: withDetail(`Le fournisseur de modèles refuse la clé${code ? ` (${code})` : ""}. Vérifiez la clé de la connexion (${MODELS_PAGE}).`),
      cooldownMs: 10 * MIN,
    };
  }
  if (/DeploymentNotFound|model[_ ]not[_ ]found|no endpoints found|not a valid model|unknown model|\b404\b/i.test(text)) {
    return {
      kind: "provider_model",
      message: withDetail("Le modèle demandé n'existe pas chez ce fournisseur. Choisissez-en un autre dans les réglages de l'agent (Cerveau › Modèle)."),
      cooldownMs: 0,
    };
  }
  if (/\b(500|502|503|504|529)\b|overloaded|service unavailable|bad gateway|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed|socket hang up|n'a pas répondu/i.test(text)) {
    return {
      kind: "provider_unavailable",
      message: withDetail("Le fournisseur de modèles ne répond pas. Le travail reprendra à la prochaine tentative."),
      cooldownMs: 2 * MIN,
    };
  }
  return { kind: "agent", message: text || "échec de l'exécution", cooldownMs: 0 };
}
