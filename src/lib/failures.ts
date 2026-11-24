// Un échec de run tel qu'on le montre : la cause et l'action, pas le JSON du
// fournisseur. Le moteur écrit déjà ce message pour les nouveaux runs
// (backend/src/harness/failures.ts) ; ceci traduit aussi ceux qui étaient en
// base avant (« tool chat failed: 429 {"error"… »).

import { classifyFailure, type FailureKind } from "../../backend/src/edge/_shared/failure-kinds";

export { classifyFailure, type FailureKind };

export function failureText(raw: string | null | undefined): string {
  if (!raw) return "";
  const f = classifyFailure(raw);
  if (f.kind === "agent" || f.kind === "budget" || f.kind === "guardrail") return raw;
  // Le détail brut reste dans la timeline du run ; ici, la phrase utile.
  return f.message.split(" Détail :")[0];
}

/** Le nom court d'une cause d'échec (internal_agent_runs.failure_kind). */
export const FAILURE_LABEL: Record<FailureKind, string> = {
  provider_quota: "Quota du fournisseur de modèles",
  provider_credits: "Crédit du fournisseur épuisé",
  provider_auth: "Clé du fournisseur refusée",
  provider_model: "Modèle introuvable",
  provider_policy: "Fournisseur non autorisé ici",
  provider_unavailable: "Fournisseur indisponible",
  budget: "Plafond de dépense",
  guardrail: "Garde-fou",
  agent: "Échec de l'agent",
};

/** La cause d'un run en échec : celle que le moteur a posée, sinon déduite du message. */
export function failureKindOf(run: { failure_kind?: string | null; error_message?: string | null }): FailureKind {
  const k = run.failure_kind as FailureKind | null | undefined;
  if (k && k in FAILURE_LABEL) return k;
  return classifyFailure(run.error_message ?? "").kind;
}
