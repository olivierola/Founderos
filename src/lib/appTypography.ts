/** Ce qu'on lit du routeur : l'adresse courante, et ses changements. */
interface RouterLike {
  state: { location: { pathname: string } };
  subscribe: (fn: (state: { location: { pathname: string } }) => void) => unknown;
}

/**
 * La typographie de l'application (19/11/2026), reprise de la planche
 * « Asphalt » : Inter (taille optique comprise), deux graisses seulement,
 * 400 pour le texte et 500 pour les titres et les chiffres, des étiquettes de
 * section en petites capitales espacées, des statuts en chasse fixe.
 *
 * Elle vaut de la sélection des organisations jusqu'aux tableaux de service ;
 * le site public et les pages de connexion gardent la leur. D'où un attribut
 * sur <html>, posé selon l'adresse, plutôt qu'un changement de la police par
 * défaut : les règles vivent dans globals.css sous `[data-typo="app"]`.
 *
 * La DA de l'app suit le même chemin (24/11/2026) : la classe `.sd-brand`
 * (violet de marque adouci, gris charbon en sombre, voir globals.css) vaut sur
 * TOUTES les pages de l'application. Elle n'était posée que par les deux
 * coques (tableau de service, organisation) : la sélection des organisations
 * et des projets, la création d'un projet et l'accueil gardaient le noir et le
 * bleu par défaut. Posée selon l'adresse, elle ne clignote plus non plus quand
 * on passe d'une coque à l'autre.
 */
const APP_PATHS = /^\/(orgs|app|companion|setup|sso-setup|welcome|staff|onboarding)(\/|$)/;
/** Les tableaux de bord (Cyberpo et Cyberlogie) : la colorimétrie de Lovable (12/12/2026), eux seuls. */
const DASHBOARD_PATHS = /^\/app\//;

function apply(pathname: string) {
  const root = document.documentElement;
  const app = APP_PATHS.test(pathname);
  if (app) root.dataset.typo = "app";
  else delete root.dataset.typo;
  root.classList.toggle("sd-brand", app);
  root.classList.toggle("da-lovable", DASHBOARD_PATHS.test(pathname));
}

export function bindAppTypography(router: RouterLike): void {
  apply(router.state.location.pathname);
  router.subscribe((state) => apply(state.location.pathname));
}
