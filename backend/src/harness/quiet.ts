// Une erreur qui ne doit pas casser le run, mais qui ne doit pas disparaître.
//
// Le moteur fait beaucoup de choses « au mieux » : un événement de timeline, une
// mémoire, un incident. Leur échec ne doit pas arrêter le travail de l'agent ;
// jusqu'au 24/11/2026 il était aussi totalement silencieux (102 `catch(() => {})`
// dans harness/ et agents/), et une panne de base ou de table manquante ne se
// voyait nulle part. Ces aides gardent le comportement (rien ne remonte au run)
// et laissent une ligne dans le journal du backend, une fois par minute au plus
// pour une même cause.
//
// supabase-js ne rejette pas une requête en échec : l'erreur est dans la valeur
// rendue ({ error }). `dbQuiet` la lit.

const WINDOW_MS = 60_000;
const lastSeen = new Map<string, number>();
const counts = new Map<string, number>();

function report(where: string, err: unknown): void {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : (err as { message?: string } | null)?.message ?? String(err);
  const key = `${where}\u0000${message.slice(0, 120)}`;
  counts.set(where, (counts.get(where) ?? 0) + 1);
  const now = Date.now();
  if ((lastSeen.get(key) ?? 0) > now - WINDOW_MS) return;
  lastSeen.set(key, now);
  if (lastSeen.size > 1000) lastSeen.delete(lastSeen.keys().next().value as string);
  console.warn(`[harness] ${where} : ${message.slice(0, 300)}`);
}

/** Un rejet ignoré, mais journalisé : `.catch(quiet("bridge"))`. */
export function quiet(where: string): (err: unknown) => void {
  return (err) => report(where, err);
}

/** Un rejet remplacé par une valeur, journalisé : `.catch(quietAs("runs", null))`. */
export function quietAs<T>(where: string, value: T): (err: unknown) => T {
  return (err) => {
    report(where, err);
    return value;
  };
}

/** Le résultat d'une requête supabase-js : son `error`, s'il y en a un, est journalisé. */
export function dbQuiet(where: string): (result: unknown) => void {
  return (result) => {
    const error = (result as { error?: unknown } | null)?.error;
    if (error) report(where, error);
  };
}

/** Combien d'erreurs ignorées, par endroit, depuis le démarrage (diagnostic, tests). */
export function quietCounts(): Record<string, number> {
  return Object.fromEntries(counts);
}
