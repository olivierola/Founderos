/**
 * Les couleurs d'accent de l'application (30/11/2026).
 *
 * La DA tient en trois teintes — le bleu vif du héros, l'encre et le citron —
 * mais une liste de dix objets a besoin de plus que trois pour qu'on distingue
 * ses lignes du coin de l'œil. D'où cette palette : les trois de marque
 * d'abord, puis quatre teintes franches qui tiennent à côté d'elles sans les
 * imiter. Aucune n'est pastel : un aplat de 20 px doit se lire, pas se deviner.
 *
 * Deux règles tiennent tout :
 *   · une couleur est TOUJOURS un aplat plein, jamais un voile flou ;
 *   · le glyphe posé dessus se calcule (`readableOn`), il ne se devine pas —
 *     du blanc sur le citron serait illisible.
 */

/** Les accents, dans l'ordre où on veut les voir se succéder dans une liste. */
export const ACCENTS = [
  "#3a2bff", // le violet de la gamme Swarm (10/12/2026)
  "#0b0c13", // l'encre
  "#ff2e63", // le rose de la gamme
  "#ff9a1f", // l'orange de la gamme
  "#0f766e", // sarcelle
  "#b45309", // ambre brûlé
  "#be123c", // grenat
  "#0369a1", // bleu profond
] as const;

/** Luminance perçue (sRGB → Y), pour choisir ce qu'on pose sur la couleur. */
function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const n = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const v = parseInt(n, 16);
  const [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Le blanc ou l'encre, selon ce qui se lit sur `hex`. */
export function readableOn(hex: string): string {
  return luminance(hex) > 0.45 ? "#0a0e1f" : "#ffffff";
}

/** La même chaîne donne toujours la même couleur, d'une session à l'autre. */
export function accentFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return ACCENTS[h % ACCENTS.length];
}

/** Les initiales d'un nom, pour la pastille qui le précède. */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/[\s_-]+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
