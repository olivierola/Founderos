/**
 * The app's two themes. A theme is a BASE — the `.light` / `.dark` token block
 * in globals.css — and nothing more.
 *
 * Until 30/11/2026 there were eighteen, each adding a `data-skin` attribute
 * with its own overrides. They are gone, at the user's word: the product wears
 * the site's colours (the markvexa register — accent #463ce3 since 09/12/2026, lime #c6f432, ink
 * #0a0e1f), in a light and a dark version, and a reader never has to wonder
 * which palette they are looking at.
 *
 * Applied on <html>: Tailwind's `dark:` variants resolve against the nearest
 * `.dark` ANCESTOR, so a light block lower in the tree would get light tokens
 * while still firing every `dark:` utility.
 */
export type ThemeKey = "light" | "dark";

export interface ThemeDef {
  key: ThemeKey;
  label: string;
  base: "light" | "dark";
  /** Swatch shown in the picker. */
  swatch: string;
}

export const THEMES: ThemeDef[] = [
  { key: "light", label: "Clair", base: "light", swatch: "#ffffff" },
  { key: "dark", label: "Sombre", base: "dark", swatch: "#07080d" },
];

/** Kept as a name so the pickers read the same; there is no second group. */
export const BRAND_THEMES: ThemeDef[] = THEMES;

export const themeDef = (key: ThemeKey): ThemeDef => THEMES.find((t) => t.key === key) ?? THEMES[0]!;

/** Anything stored before the cull — a skin name, or "system" — lands on one
    of the two. The eighteen are not coming back, so this is a one-way map. */
export function normaliseTheme(value: string | null | undefined): ThemeKey {
  if (value === "light" || value === "dark") return value;
  const WAS_LIGHT = ["sand", "mist", "lavender", "sage", "jet"];
  if (value && WAS_LIGHT.includes(value)) return "light";
  if (value && value !== "system") return "dark";
  /* (10/12/2026) Sans choix enregistré : le fond sombre de la référence
     Swarm (#07080d), comme le site, à la demande de l'utilisateur. */
  return "dark";
}

/** Light or dark. */
export function resolveBase(key: ThemeKey): "light" | "dark" {
  return themeDef(key).base;
}

/** Paint a theme onto an element — <html> for the app, and nothing else. */
export function paintTheme(el: HTMLElement, key: ThemeKey) {
  const base = resolveBase(key);
  el.classList.remove("light", "dark");
  el.classList.add(base);
  el.style.colorScheme = base;
  /* No skin survives the cull; strip any left on the element by an older
     build or a stored preference. */
  el.removeAttribute("data-skin");
}
