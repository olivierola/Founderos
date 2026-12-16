import { cn } from "@/lib/utils";

// La grammaire de navigation des tableaux de service (ServiceDashboardShell :
// PanelItem, PanelSection), partagée avec l'AI Workforce pour que les deux
// coques parlent la même langue. Posée sur le fond, sans cadre :
//   · une ligne fait 14,5 px, s'arrondit en `rounded-xl`, et s'éclaire au
//     survol d'un gris de barre ;
//   · la ligne ACTIVE porte une plaque — grise en sombre comme sur la
//     référence, un lavis bleu en clair — et son icône hérite de la couleur
//     de la ligne au lieu d'imposer la sienne ;
//   · une section se titre en casse normale, en gris, sans majuscules
//     espacées ni filet : c'est l'air au-dessus qui la sépare.

/** La largeur de la barre latérale principale — dépliée, repliée : celles de
 *  la barre d'un tableau de service. La zone gauche de la barre du haut s'y
 *  aligne. */
export const PRIMARY_WIDTH = { expanded: 264, collapsed: 60 } as const;

export const navItem = (active: boolean, extra?: string) =>
  cn(
    // 30/11/2026 : la ligne respire un peu plus et s'arrondit davantage ; au
    // survol elle se remplit franchement plutôt qu'à moitié, parce qu'une
    // ligne de navigation doit répondre, pas murmurer.
    "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[14.5px] font-medium transition-colors",
    // `nav-on` / `nav-off` sont definies dans globals.css : la plaque grise en
    // sombre, le lavis bleu en clair. Une classe Tailwind ne peut pas changer
    // selon le theme sans dupliquer chaque variante.
    active ? "nav-on" : "nav-off text-sidebar-foreground",
    extra,
  );

/** L'icône d'une ligne. Le trait est ÉPAISSI (`bold` au repos, `fill` active) :
 *  à 20 px, un trait `regular` disparaît à côté d'un libellé en 500.
 *
 *  Active, elle prend `text-current` : elle HÉRITE de la couleur que `.nav-on`
 *  donne à la ligne. Peinte en `text-primary`, elle sortait en citron sur la
 *  plaque grise du mode sombre. */
export const navIcon = (active: boolean) =>
  cn("h-5 w-5 shrink-0", active ? "text-current" : "text-muted-foreground");

/** Le poids à passer au composant d'icône, en regard de `navIcon`. */
export const navIconWeight = (active: boolean): "fill" | "bold" => (active ? "fill" : "bold");

/** Une ligne de second niveau (conversation, sous-page). */
export const navSubItem = (active: boolean) =>
  cn(
    "flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-[13.5px] transition-colors",
    active ? "nav-on font-medium" : "nav-off text-sidebar-foreground",
  );

/** Le titre d'une section de la barre. `first` : sans l'air du haut. */
export const navSection = (first = false) =>
  cn(
    // Un titre de section se lit comme une étiquette, pas comme une ligne de
    // plus : en capitales espacées, et plus clair que le reste.
    "px-3 pb-2 text-[12px] font-semibold uppercase tracking-[0.07em] text-muted-foreground/75",
    first ? "pt-1" : "pt-6",
  );

/** Un bouton-icône posé sur le fond (barre du haut, barre repliée). */
export const groundIconButton =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35";
