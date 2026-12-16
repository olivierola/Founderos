import type { Artifact, Project, Role } from "../../api";

// Un studio par métier : l'œuvre ouverte choisit ses outils.

export type StudioKind = "visual" | "print" | "marketing" | "technical" | "diagram" | "scene" | "image";

const MARKETING = new Set(["social_square", "story", "linkedin", "banner", "email", "slide"]);
const SMALL_MARKS = new Set(["logo", "icon"]);

/**
 * Le métier d'une œuvre. La discipline du projet ne suffit pas (un projet « graphisme » peut contenir
 * un plan coté) : on regarde aussi qui l'a faite (le rôle du travail) et ce qu'elle contient.
 */
export function studioOf(a: Pick<Artifact, "format" | "discipline" | "unit" | "preset">, project?: Pick<Project, "discipline"> | null, hints: { roles?: string[]; content?: string | null } = {}): StudioKind {
  if (a.format === "diagram") return "diagram";
  if (a.format === "scene3d") return "scene";
  if (a.format === "image") return "image";
  const disc = a.discipline || project?.discipline;
  const roles = hints.roles ?? [];
  const technical = disc === "technical" || roles.includes("drafter") || (a.format === "svg" && /id=["'](?:cotes|cartouche)["']|data-field=["'](?:echelle|titre)["']/.test(hints.content ?? ""));
  if (technical && a.format === "svg") return "technical";
  if ((a.preset && MARKETING.has(a.preset)) || ((disc === "marketing" || roles.includes("marketer") || roles.includes("copywriter")) && a.unit !== "mm")) return "marketing";
  if (a.unit === "mm") return "print";
  return "visual";
}

export const isMark = (a: Pick<Artifact, "preset" | "name">) => (!!a.preset && SMALL_MARKS.has(a.preset)) || /\b(logo|logotype|icône|icone|icon|pictogramme|favicon|monogramme)\b/i.test(a.name ?? "");

export const STUDIO_LABEL: Record<StudioKind, string> = {
  visual: "Studio graphique", print: "Studio impression", marketing: "Studio campagne", technical: "Studio dessin technique",
  diagram: "Studio schémas", scene: "Studio 3D", image: "Image",
};

export interface ViewOpts {
  guides: boolean; grid: boolean; gridStep: number; thirds: boolean; center: boolean; margins: boolean; margin: number; safe: boolean;
  gray: boolean; far: boolean; situation: boolean; measure: boolean; rulers: boolean; autoRotate: boolean;
  /** L'échelle du dessin saisie à la main (sinon lue dans le cartouche). */
  ratio: number | null;
}

export function defaultView(kind: StudioKind, unit: "px" | "mm"): ViewOpts {
  return {
    guides: kind === "technical", grid: kind === "technical", gridStep: unit === "mm" ? 10 : 40, thirds: kind === "visual" || kind === "marketing", center: true,
    margins: kind !== "technical", margin: unit === "mm" ? 5 : 60, safe: kind === "marketing" || kind === "print",
    gray: false, far: false, situation: false, measure: false, rulers: kind === "technical", autoRotate: false, ratio: null,
  };
}

/** Les demandes rapides à l'équipe, propres à chaque métier. */
export interface QuickAsk { label: string; role: Role; prompt: string }

export function quickAsks(kind: StudioKind, a: Pick<Artifact, "preset" | "name">): QuickAsk[] {
  switch (kind) {
    case "visual":
      return isMark(a) ? [
        { label: "Lisible en tout petit", role: "designer", prompt: "Simplifie la marque pour qu'elle reste nette et reconnaissable à 16 et 32 px : moins de détails fins, traits plus épais, contre-formes ouvertes. Garde son idée." },
        { label: "Équilibrer les espacements", role: "designer", prompt: "Rééquilibre les proportions et les espacements optiques (approches, marges internes, alignements) sans changer l'idée de la marque." },
        { label: "Version monochrome propre", role: "designer", prompt: "Rends la marque lisible en une seule couleur : toute l'information doit tenir sans dégradé ni nuance, sur fond clair comme sur fond foncé." },
      ] : [
        { label: "Épurer", role: "designer", prompt: "Épure la composition : retire ce qui n'aide pas le message, donne plus d'air, garde une seule idée forte." },
        { label: "Hiérarchie plus nette", role: "designer", prompt: "Rends la hiérarchie évidente au premier regard : un élément dominant, un second niveau, le reste discret (tailles, graisses, contrastes)." },
        { label: "Plus de caractère", role: "designer", prompt: "Donne plus de caractère à la pièce (typographie, composition, détail graphique) sans sortir de la charte." },
      ];
    case "print":
      return [
        { label: "Prête pour l'impression", role: "designer", prompt: "Prépare l'œuvre pour l'impression : textes et éléments importants à plus de 5 mm des bords, fonds qui vont jusqu'au bord, pas de texte sous 6 pt, couleurs franches qui s'impriment bien." },
        { label: "Lisible à 3 mètres", role: "designer", prompt: "L'affiche doit se lire à 3 mètres : titre bien plus grand, information clé en deux secondes, moins de texte, contrastes francs." },
        { label: "Épurer", role: "designer", prompt: "Épure la composition : retire ce qui n'aide pas le message, donne plus d'air, garde une seule idée forte." },
      ];
    case "marketing":
      return [
        { label: "Raccourcir les textes", role: "copywriter", prompt: "Raccourcis tous les textes d'au moins un tiers en gardant le sens et le ton : accroche courte, une seule idée, un appel à l'action clair." },
        { label: "Appel à l'action plus fort", role: "marketer", prompt: "Renforce l'appel à l'action : un verbe concret, bien visible, un seul, placé là où l'œil arrive en dernier." },
        { label: "Arrêter le défilement", role: "designer", prompt: "Rends le visuel plus frappant au défilement : un contraste fort, un point focal, moins d'éléments, un texte lisible en une seconde sur téléphone." },
      ];
    case "technical":
      return [
        { label: "Compléter la cotation", role: "drafter", prompt: "Complète la cotation : toutes les dimensions utiles à la fabrication, chaînes de cotes cohérentes, aucune cote en double, cotes dans le calque « cotes »." },
        { label: "Normaliser les traits", role: "drafter", prompt: "Normalise les traits selon l'usage : contours visibles 0,5 mm, cachés interrompus 0,25 mm, axes mixtes fins 0,18 mm, cotes 0,18 mm, chacun dans son calque." },
        { label: "Compléter le cartouche", role: "drafter", prompt: "Complète le cartouche (titre, échelle, unité, date, auteur, numéro, matière, indice) avec les champs data-field, sans toucher au dessin." },
      ];
    case "diagram":
      return [
        { label: "Clarifier", role: "designer", prompt: "Clarifie le schéma : moins de croisements, libellés courts et parallèles, regroupe ce qui va ensemble, un sens de lecture évident." },
        { label: "Regrouper par ensembles", role: "designer", prompt: "Regroupe les éléments en sous-ensembles nommés (subgraph) qui reflètent la structure réelle, sans perdre de liens." },
        { label: "Ajouter une légende", role: "designer", prompt: "Ajoute une légende discrète qui explique les formes, les couleurs et les types de flèches employés." },
      ];
    case "scene":
      return [
        { label: "Mise en scène produit", role: "modeler", prompt: "Mets l'objet en scène comme une photo produit : socle ou fond simple, cadrage serré au 3/4, ombres douces, une couleur d'accent de la charte." },
        { label: "Plus de détails", role: "modeler", prompt: "Ajoute les détails qui rendent l'objet crédible (chanfreins, jointures, petites pièces, matériaux distincts) sans alourdir la scène." },
        { label: "Améliorer la lumière", role: "modeler", prompt: "Retravaille l'éclairage : une lumière principale qui sculpte les volumes, un contre-jour léger, des ombres lisibles, aucune zone brûlée." },
      ];
    default:
      return [];
  }
}

/** Les zones sûres des formats sociaux, en pixels de l'œuvre. */
export interface SafeZone { x: number; y: number; w: number; h: number; label: string }

export function safeZones(preset: string | null, w: number, h: number): SafeZone[] {
  switch (preset) {
    case "story": return [{ x: 0, y: 0, w, h: 250, label: "Profil et barre de progression" }, { x: 0, y: h - 340, w, h: 340, label: "Réponse et liens" }];
    case "banner": return [{ x: 0, y: 0, w: (w - 1200) / 2, h, label: "Rognée sur mobile" }, { x: w - (w - 1200) / 2, y: 0, w: (w - 1200) / 2, h, label: "" }];
    case "email": return [{ x: 0, y: 520, w, h: 2, label: "Ligne de flottaison (aperçu de la messagerie)" }];
    case "slide": return [{ x: 0, y: 0, w, h: 54, label: "" }, { x: 0, y: h - 54, w, h: 54, label: "" }, { x: 0, y: 0, w: 96, h, label: "" }, { x: w - 96, y: 0, w: 96, h, label: "Hors zone sûre de projection" }];
    case "social_square": return [{ x: 0, y: h - 120, w, h: 120, label: "Recouvert par les boutons sur certains fils" }];
    default: return [];
  }
}

/** Les formats proposés pour décliner une œuvre. */
export const DECLINE_GROUPS: Array<{ label: string; presets: string[] }> = [
  { label: "Réseaux", presets: ["social_square", "story", "linkedin"] },
  { label: "Web", presets: ["banner", "email", "slide"] },
  { label: "Impression", presets: ["flyer_a5", "a4", "poster_40x60", "poster_a2", "business_card"] },
];
