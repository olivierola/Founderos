// Un échec de run tel qu'on le montre : la cause et l'action, pas le JSON du
// fournisseur. Le moteur écrit déjà ce message pour les nouveaux runs
// (backend/src/harness/failures.ts) ; ceci traduit aussi ceux qui étaient en
// base avant (« tool chat failed: 429 {"error"… »).

import { classifyFailure } from "../../backend/src/edge/_shared/failure-kinds";

export function failureText(raw: string | null | undefined): string {
  if (!raw) return "";
  const f = classifyFailure(raw);
  if (f.kind === "agent" || f.kind === "budget" || f.kind === "guardrail") return raw;
  // Le détail brut reste dans la timeline du run ; ici, la phrase utile.
  return f.message.split(" Détail :")[0];
}
