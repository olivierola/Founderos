// Ce que Cyberbuild sait créer : les disciplines, les formats d'œuvre, les
// formats de plan de travail (présets), les rôles des agents et la manière
// d'écrire chaque format. Le front reçoit le même catalogue (GET /catalog).

import type { Brand, Discipline, Format } from "./store.ts";

export interface Preset { label: string; width: number; height: number; unit: "px" | "mm"; format: Format }

export const PRESETS: Record<string, Preset> = {
  logo: { label: "Logo", width: 512, height: 512, unit: "px", format: "svg" },
  icon: { label: "Icône d'application", width: 1024, height: 1024, unit: "px", format: "svg" },
  business_card: { label: "Carte de visite", width: 85, height: 55, unit: "mm", format: "svg" },
  social_square: { label: "Post carré", width: 1080, height: 1080, unit: "px", format: "html" },
  story: { label: "Story", width: 1080, height: 1920, unit: "px", format: "html" },
  linkedin: { label: "Post LinkedIn", width: 1200, height: 627, unit: "px", format: "html" },
  banner: { label: "Bannière web", width: 1920, height: 600, unit: "px", format: "html" },
  email: { label: "E-mailing", width: 600, height: 1400, unit: "px", format: "html" },
  slide: { label: "Diapositive 16:9", width: 1920, height: 1080, unit: "px", format: "html" },
  a4: { label: "A4 portrait", width: 210, height: 297, unit: "mm", format: "svg" },
  a4_landscape: { label: "A4 paysage", width: 297, height: 210, unit: "mm", format: "svg" },
  a3: { label: "A3 portrait", width: 297, height: 420, unit: "mm", format: "svg" },
  a3_landscape: { label: "A3 paysage", width: 420, height: 297, unit: "mm", format: "svg" },
  a2_landscape: { label: "A2 paysage", width: 594, height: 420, unit: "mm", format: "svg" },
  poster_a2: { label: "Affiche A2", width: 420, height: 594, unit: "mm", format: "svg" },
  poster_40x60: { label: "Affiche 40×60", width: 400, height: 600, unit: "mm", format: "svg" },
  flyer_a5: { label: "Flyer A5", width: 148, height: 210, unit: "mm", format: "svg" },
  illustration: { label: "Illustration carrée", width: 2048, height: 2048, unit: "px", format: "svg" },
  diagram: { label: "Schéma", width: 1600, height: 1000, unit: "px", format: "diagram" },
  scene: { label: "Scène 3D", width: 1600, height: 1000, unit: "px", format: "scene3d" },
  photo: { label: "Image générée", width: 1024, height: 1024, unit: "px", format: "image" },
};

export interface DisciplineInfo { label: string; blurb: string; formats: Format[]; presets: string[]; roles: string[]; ideas: string[] }

export const DISCIPLINES: Record<Discipline, DisciplineInfo> = {
  graphic: {
    label: "Design graphique", blurb: "Logos, identités, cartes de visite, icônes, packagings",
    formats: ["svg", "html"], presets: ["logo", "icon", "business_card", "social_square", "a4"], roles: ["director", "designer", "critic"],
    ideas: ["Un logo pour une boulangerie bio de quartier, chaleureux et artisanal", "Une identité visuelle complète pour un cabinet d'avocats : logo, couleurs, carte de visite"],
  },
  technical: {
    label: "Dessin technique", blurb: "Plans cotés, pièces, aménagements, schémas électriques",
    formats: ["svg"], presets: ["a3_landscape", "a4_landscape", "a2_landscape"], roles: ["director", "drafter", "critic"],
    ideas: ["Le plan coté d'une équerre de fixation en acier de 4 mm, avec deux trous oblongs", "Le plan d'aménagement d'un studio de 25 m² avec cuisine, salle d'eau et coin nuit"],
  },
  marketing: {
    label: "Marketing", blurb: "Posts, bannières, e-mailings, campagnes et leurs déclinaisons",
    formats: ["html", "svg", "image"], presets: ["social_square", "story", "linkedin", "banner", "email"], roles: ["director", "marketer", "copywriter", "designer", "critic"],
    ideas: ["Une campagne de lancement pour une application de covoiturage : post carré, story et bannière", "Un e-mailing de soldes d'hiver pour une boutique de prêt-à-porter"],
  },
  poster: {
    label: "Affiches", blurb: "Affiches, flyers, événementiel, impression",
    formats: ["svg", "html"], presets: ["poster_a2", "poster_40x60", "flyer_a5", "a3"], roles: ["director", "designer", "illustrator", "critic"],
    ideas: ["L'affiche d'un festival de jazz en plein air, style rétro années 60", "Un flyer pour l'ouverture d'une salle d'escalade"],
  },
  diagram: {
    label: "Schémas", blurb: "Architecture, processus, organigrammes, cartes mentales, frises",
    formats: ["diagram", "svg"], presets: ["diagram", "slide"], roles: ["director", "designer", "critic"],
    ideas: ["Le schéma d'architecture d'une application web avec API, base, file de messages et CDN", "Le processus de recrutement d'une PME, de l'annonce à l'intégration"],
  },
  "3d": {
    label: "3D", blurb: "Objets, packaging, mobilier, scènes produit",
    formats: ["scene3d"], presets: ["scene"], roles: ["director", "modeler", "critic"],
    ideas: ["Une lampe de bureau articulée, style scandinave, bois clair et métal noir", "Une scène produit : une bouteille de parfum sur un socle en marbre"],
  },
  illustration: {
    label: "Illustrations", blurb: "Vectorielles, éditoriales, personnages, images générées",
    formats: ["svg", "image"], presets: ["illustration", "a4", "banner", "photo"], roles: ["director", "illustrator", "critic"],
    ideas: ["Une illustration éditoriale sur le télétravail, style flat aux couleurs pastel", "Une mascotte pour une application de jardinage : un petit escargot sympathique"],
  },
  mixed: {
    label: "Tout type", blurb: "Le directeur artistique choisit les formats",
    formats: ["svg", "html", "diagram", "scene3d", "image"], presets: Object.keys(PRESETS), roles: ["director", "designer", "illustrator", "critic"],
    ideas: [],
  },
};

export const ROLES = ["director", "designer", "illustrator", "drafter", "marketer", "copywriter", "modeler", "critic"] as const;
export type Role = (typeof ROLES)[number];
/** Les rôles qui reçoivent des travaux (le directeur répartit, le critique juge). */
export const WORK_ROLES = ["designer", "illustrator", "drafter", "marketer", "copywriter", "modeler"] as const;

export const ROLE_LABEL: Record<Role, string> = {
  director: "Direction artistique", designer: "Graphisme", illustrator: "Illustration", drafter: "Dessin technique",
  marketer: "Marketing", copywriter: "Rédaction", modeler: "Modélisation 3D", critic: "Critique",
};

export const ROLE_GUIDE: Record<Role, string> = {
  director: "Tu es le directeur artistique. Tu traduis une demande en direction créative (intention, références, palette, typographies, formats) et en travaux confiés à l'équipe, tu fais critiquer et tu tiens la cohérence de l'ensemble.",
  designer: "Tu es graphiste. Composition sur grille, hiérarchie typographique nette, marges généreuses, contrastes lisibles, couleurs de la charte. Tu livres des fichiers propres : calques nommés, textes en texte, formes simples.",
  illustrator: "Tu es illustrateur. Formes expressives, silhouettes lisibles, lumière cohérente, palette limitée et harmonieuse. En vectoriel tu construis par plans (fond, sujet, détails) ; pour du photoréalisme ou de la matière, tu génères une image.",
  drafter: "Tu es dessinateur technique. Tu respectes les normes du dessin technique (ISO 128 et 129) : vues projetées alignées, traits normalisés, cotation complète et non redondante, cartouche, échelle juste. Pas de décoration.",
  marketer: "Tu es marketeur. Un message par visuel, une promesse claire, un appel à l'action visible, adapté au canal (format, lecture sur mobile, zone de sécurité) et décliné avec cohérence.",
  copywriter: "Tu es rédacteur. Titres courts et concrets, accroches qui parlent du bénéfice, ton de la marque, zéro jargon, orthographe irréprochable.",
  modeler: "Tu es modeleur 3D. Tu construis des objets aux proportions réalistes (unités en mètres), par primitives, profils extrudés et révolutions, avec des matériaux crédibles et un éclairage de studio.",
  critic: "Tu es critique et directeur artistique exigeant.",
};

/** Comment écrire chaque format : la consigne donnée à l'agent. */
export function formatGuide(format: Format, size: { width: number; height: number; unit: "px" | "mm" }, discipline: string): string {
  const W = size.width, H = size.height;
  switch (format) {
    case "svg":
      return [
        `Format SVG : un document complet et autonome, <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}${size.unit}" height="${H}${size.unit}"> … </svg>.`,
        size.unit === "mm" ? "Les coordonnées du viewBox sont en millimètres." : "Les coordonnées du viewBox sont en pixels.",
        "Pas de <script>, pas d'attribut on…, pas d'image externe : une image vient de generate_image et s'insère par <image href=\"cyber-asset:ID\" …/>.",
        "Les textes restent des <text> (éditables), avec une famille de police et son repli générique ; une police Google s'importe dans <style>@import url(…)</style>.",
        "Des groupes <g id=\"…\"> aux noms parlants (fond, titre, logo, visuel, mentions) : on doit pouvoir citer un élément.",
        discipline === "technical" ? [
          "Dessin technique : cadre à 10 mm du bord, cartouche en bas à droite (titre, échelle, unité mm, date, auteur, numéro de plan, matière si pièce).",
          "Traits : contours vus 0,5 mm noirs ; arêtes cachées 0,25 mm en tirets (stroke-dasharray=\"3 1.5\") ; axes 0,18 mm en trait mixte (stroke-dasharray=\"8 2 1 2\") ; hachures de coupe par <pattern> à 45°.",
          "Cotes : lignes d'attache, ligne de cote avec flèches (<marker>), valeur en mm au-dessus de la ligne, police 3,5 mm. Vues alignées (face, dessus, côté) selon la projection européenne.",
          "Calques : un <g> par nature de trait, avec ces id exactement : cadre, contours, caches, axes, hachures, cotes, textes, cartouche (le Studio les affiche et les masque, l'export DXF les reprend).",
          "Cartouche : chaque valeur est un <text> marqué data-field, parmi titre, echelle, unite, date, auteur, numero, matiere, revision (par exemple <text data-field=\"echelle\">1:5</text>) : la personne les modifie depuis le Studio.",
        ].join("\n") : "",
      ].filter(Boolean).join("\n");
    case "html":
      return [
        `Format HTML : un document complet d'une seule page de ${W}×${H} px exactement (html, body { margin:0; width:${W}px; height:${H}px; overflow:hidden }).`,
        "Tout le style dans <style>, pas de JavaScript. Polices Google par <link> permises. Les images viennent de generate_image : <img src=\"cyber-asset:ID\">, ou en CSS url(cyber-asset:ID).",
        "Des classes et des id parlants (titre, accroche, cta, visuel). Le texte reste du texte. Respecte une zone de sécurité de 6 % sur les bords.",
      ].join("\n");
    case "diagram":
      return [
        "Format schéma : du Mermaid valide, sans balise de code autour (flowchart, sequenceDiagram, classDiagram, erDiagram, stateDiagram-v2, gantt, mindmap, timeline, journey, quadrantChart).",
        "Commence par une ligne %%{init: {\"theme\":\"base\",\"themeVariables\":{\"primaryColor\":\"…\",\"primaryTextColor\":\"…\",\"lineColor\":\"…\",\"fontFamily\":\"…\"}}}%% aux couleurs de la charte.",
        "Libellés entre guillemets dès qu'ils ont des caractères spéciaux. Des sous-graphes pour regrouper. Lisible : 25 nœuds au plus par schéma, sinon découpe.",
      ].join("\n");
    case "scene3d":
      return [
        "Format scène 3D : un objet JSON (sans commentaire) que Cyberbuild rend en 3D. Unités en mètres, y vers le haut, rotations en degrés.",
        "{ \"background\": \"#f2efe9\", \"camera\": { \"position\": [3,2,4], \"target\": [0,0.5,0], \"fov\": 40 },",
        "  \"lights\": [ { \"type\": \"ambient\", \"intensity\": 0.4 }, { \"type\": \"directional\", \"position\": [5,8,4], \"intensity\": 1.4, \"castShadow\": true }, { \"type\": \"point\", \"position\": [-3,2,2], \"intensity\": 6, \"color\": \"#ffd9b0\" } ],",
        "  \"ground\": { \"color\": \"#e7e1d8\", \"size\": 12 },",
        "  \"objects\": [ { \"name\": \"pied\", \"type\": \"cylinder\", \"radiusTop\": 0.02, \"radiusBottom\": 0.02, \"height\": 0.4, \"position\": [0,0.2,0], \"rotation\": [0,0,0], \"material\": { \"color\": \"#222\", \"metalness\": 0.8, \"roughness\": 0.35 } } ] }",
        "Types : box (size [x,y,z]), roundedBox (size, radius), sphere (radius), cylinder (radiusTop, radiusBottom, height), cone (radius, height), torus (radius, tube), capsule (radius, length), plane (size [w,h]),",
        "lathe (points [[r,y],…] : une révolution autour de y, pour vases, bouteilles, lampes), extrude (shape [[x,y],…], depth, bevel : un profil extrudé en z), group (children : des objets dont les positions sont relatives au groupe).",
        "material : color, metalness, roughness, opacity, emissive, emissiveIntensity, flatShading. Chaque objet a un \"name\" parlant. Les proportions sont réalistes ; le sol est à y = 0.",
      ].join("\n");
    case "image":
      return "Format image : appelle generate_image avec une consigne visuelle précise (sujet, composition, style, lumière, palette, cadrage), puis write_artifact avec le contenu « cyber-asset:ID » de l'image retenue.";
  }
}

/** La charte, en texte, pour les agents et la critique. */
export function brandText(b: Brand | null | undefined): string {
  if (!b) return "";
  const lines = [
    b.colors?.length ? `Couleurs : ${b.colors.map((c) => `${c.name} ${c.hex}`).join(", ")}` : "",
    b.fonts?.heading || b.fonts?.body ? `Typographies : titres ${b.fonts?.heading ?? "libre"}, texte ${b.fonts?.body ?? "libre"}` : "",
    b.logo_asset_id ? `Logo : cyber-asset:${b.logo_asset_id} (à insérer tel quel, sans le déformer)` : "",
    b.tone ? `Ton : ${b.tone}` : "",
    b.rules ? `Règles : ${b.rules}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

export const presetOf = (key: string | null | undefined): Preset | null => (key && PRESETS[key]) || null;
