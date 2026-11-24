// L'entrée dans l'application (refonte du 24/11/2026). Après la connexion,
// /orgs mène droit au travail : une seule organisation, on passe à ses
// projets ; un seul projet, on entre dedans ; aucun projet, on le crée d'une
// phrase. Les liens qui servent à CHOISIR (logo, fil d'Ariane, sélecteur
// d'organisation) demandent la liste complète avec ?all=1.

export const ORGS_ALL = "/orgs?all=1";
export const projectsAll = (workspaceSlug: string) => `/orgs/${workspaceSlug}/projects?all=1`;

/** La liste a été demandée telle quelle : pas de raccourci. */
export function wantsList(search: string): boolean {
  const p = new URLSearchParams(search);
  return p.has("all") || p.has("empty");
}
