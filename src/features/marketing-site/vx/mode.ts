import { useSyncExternalStore } from "react";

/* Day or night, the reference's toggle in the bar. Kept in localStorage and
   painted on <html> as `vx-night`, so every block of the page (and the
   particle fields, which need to know their ground) reads the same value. */

export type VxMode = "day" | "night";

const KEY = "vx-mode";
const listeners = new Set<() => void>();

function read(): VxMode {
  if (typeof window === "undefined") return "day";
  try {
    /* Night unless the reader chose day: the reference's dark ground is the
       one the user asked for (10/12/2026). */
    return window.localStorage.getItem(KEY) === "day" ? "day" : "night";
  } catch {
    return "night";
  }
}

let mode: VxMode = read();

export function paintVxMode(on = true) {
  const root = document.documentElement;
  root.classList.toggle("vx-night", on && mode === "night");
}

export function setVxMode(next: VxMode) {
  mode = next;
  try {
    window.localStorage.setItem(KEY, next);
  } catch {
    /* private mode: the choice lasts the visit */
  }
  paintVxMode();
  listeners.forEach((l) => l());
}

export function useVxMode(): [VxMode, () => void] {
  const m = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => mode,
    () => "night" as VxMode,
  );
  return [m, () => setVxMode(m === "night" ? "day" : "night")];
}
