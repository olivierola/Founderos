/* What a visitor typed in the site's opening, carried to the sign-up journey:
   the onboarding prefills « Votre objectif » with it. A local note for this
   browser, not a product datum; without storage the journey simply starts empty. */
const KEY = "cyber.hero.brief";

export function saveHeroBrief(text: string) {
  const t = text.trim().slice(0, 500);
  try {
    if (t) localStorage.setItem(KEY, t);
    else localStorage.removeItem(KEY);
  } catch { /* sans stockage, le parcours démarre vide */ }
}

export function readHeroBrief(): string {
  try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; }
}

export function clearHeroBrief() {
  try { localStorage.removeItem(KEY); } catch { /* rien à nettoyer */ }
}
