import type { ObjectSpec, SceneSpec } from "../../render/scene3d";
import type { Path } from "./doc";

// La scène 3D vue comme un arbre d'objets : lire, modifier, ajouter, retirer.
// Le JSON est réécrit proprement (indentation de deux espaces) à chaque retouche.

export function readSpec(text: string): SceneSpec | null {
  try {
    const v = JSON.parse(text.replace(/^```(?:json)?\s*|```\s*$/g, ""));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as SceneSpec) : null;
  } catch {
    return null;
  }
}
export const writeSpec = (s: SceneSpec) => `${JSON.stringify(s, null, 2)}\n`;

export function objAt(spec: SceneSpec, path: Path): ObjectSpec | null {
  let list = spec.objects ?? [];
  let o: ObjectSpec | null = null;
  for (const i of path) { o = list[i] ?? null; if (!o) return null; list = o.children ?? []; }
  return o;
}

function listAt(spec: SceneSpec, parent: Path): ObjectSpec[] | null {
  if (!parent.length) return (spec.objects ??= []);
  const p = objAt(spec, parent);
  return p ? (p.children ??= []) : null;
}

/** Une copie modifiée de la scène (la scène d'origine n'est jamais touchée). */
export function change(spec: SceneSpec, fn: (draft: SceneSpec) => void): SceneSpec {
  const draft = structuredClone(spec);
  fn(draft);
  return draft;
}

export function updateObj(spec: SceneSpec, path: Path, fn: (o: ObjectSpec) => void): SceneSpec {
  return change(spec, (d) => { const o = objAt(d, path); if (o) fn(o); });
}

export function removeObj(spec: SceneSpec, path: Path): SceneSpec {
  return change(spec, (d) => { const list = listAt(d, path.slice(0, -1)); list?.splice(path[path.length - 1]!, 1); });
}

export function duplicateObj(spec: SceneSpec, path: Path): { spec: SceneSpec; path: Path } {
  const idx = path[path.length - 1]!;
  const next = change(spec, (d) => {
    const list = listAt(d, path.slice(0, -1));
    const src = list?.[idx];
    if (!list || !src) return;
    const copy = structuredClone(src);
    copy.name = `${src.name ?? src.type} (copie)`;
    const p = copy.position ?? [0, 0, 0];
    copy.position = [round(p[0] + 0.3), p[1], round(p[2] + 0.3)];
    list.splice(idx + 1, 0, copy);
  });
  return { spec: next, path: [...path.slice(0, -1), idx + 1] };
}

export function addObj(spec: SceneSpec, o: ObjectSpec): { spec: SceneSpec; path: Path } {
  const next = change(spec, (d) => { (d.objects ??= []).push(o); });
  return { spec: next, path: [(next.objects?.length ?? 1) - 1] };
}

export const round = (n: number, k = 1000) => Math.round(n * k) / k;

export interface Primitive { type: string; label: string; make: () => ObjectSpec }
export const PRIMITIVES: Primitive[] = [
  { type: "box", label: "Cube", make: () => ({ type: "box", name: "Cube", size: [0.5, 0.5, 0.5], position: [0, 0.25, 0], material: { color: "#d9d4cc", roughness: 0.6 } }) },
  { type: "roundedBox", label: "Pavé arrondi", make: () => ({ type: "roundedBox", name: "Pavé", size: [0.8, 0.4, 0.5], radius: 0.06, position: [0, 0.2, 0], material: { color: "#d9d4cc", roughness: 0.5 } }) },
  { type: "sphere", label: "Sphère", make: () => ({ type: "sphere", name: "Sphère", radius: 0.3, position: [0, 0.3, 0], material: { color: "#d9d4cc", roughness: 0.4 } }) },
  { type: "cylinder", label: "Cylindre", make: () => ({ type: "cylinder", name: "Cylindre", radius: 0.25, height: 0.6, position: [0, 0.3, 0], material: { color: "#d9d4cc", roughness: 0.5 } }) },
  { type: "cone", label: "Cône", make: () => ({ type: "cone", name: "Cône", radius: 0.3, height: 0.6, position: [0, 0.3, 0], material: { color: "#d9d4cc", roughness: 0.5 } }) },
  { type: "torus", label: "Tore", make: () => ({ type: "torus", name: "Tore", radius: 0.3, tube: 0.08, position: [0, 0.38, 0], material: { color: "#d9d4cc", roughness: 0.4 } }) },
  { type: "capsule", label: "Capsule", make: () => ({ type: "capsule", name: "Capsule", radius: 0.15, length: 0.4, position: [0, 0.35, 0], material: { color: "#d9d4cc", roughness: 0.5 } }) },
  { type: "plane", label: "Plan", make: () => ({ type: "plane", name: "Plan", size: [1, 1], rotation: [-90, 0, 0], position: [0, 0.01, 0], material: { color: "#d9d4cc", roughness: 0.8 } }) },
];

export const TYPE_LABEL: Record<string, string> = Object.fromEntries([...PRIMITIVES.map((p) => [p.type, p.label]), ["group", "Groupe"], ["lathe", "Profil tourné"], ["extrude", "Profil extrudé"]]);

/** Les dimensions modifiables de chaque forme, dans l'ordre où on les lit. */
export const DIMENSIONS: Record<string, Array<{ key: string; label: string; index?: number; step: number; min?: number }>> = {
  box: [{ key: "size", index: 0, label: "Largeur", step: 0.01, min: 0.001 }, { key: "size", index: 1, label: "Hauteur", step: 0.01, min: 0.001 }, { key: "size", index: 2, label: "Profondeur", step: 0.01, min: 0.001 }],
  roundedBox: [{ key: "size", index: 0, label: "Largeur", step: 0.01, min: 0.001 }, { key: "size", index: 1, label: "Hauteur", step: 0.01, min: 0.001 }, { key: "size", index: 2, label: "Profondeur", step: 0.01, min: 0.001 }, { key: "radius", label: "Arrondi", step: 0.005, min: 0 }],
  sphere: [{ key: "radius", label: "Rayon", step: 0.01, min: 0.001 }],
  cylinder: [{ key: "radiusTop", label: "Rayon haut", step: 0.01, min: 0 }, { key: "radiusBottom", label: "Rayon bas", step: 0.01, min: 0 }, { key: "height", label: "Hauteur", step: 0.01, min: 0.001 }],
  cone: [{ key: "radius", label: "Rayon", step: 0.01, min: 0.001 }, { key: "height", label: "Hauteur", step: 0.01, min: 0.001 }],
  torus: [{ key: "radius", label: "Rayon", step: 0.01, min: 0.001 }, { key: "tube", label: "Épaisseur", step: 0.005, min: 0.001 }],
  capsule: [{ key: "radius", label: "Rayon", step: 0.01, min: 0.001 }, { key: "length", label: "Longueur", step: 0.01, min: 0 }],
  plane: [{ key: "size", index: 0, label: "Largeur", step: 0.01, min: 0.001 }, { key: "size", index: 1, label: "Longueur", step: 0.01, min: 0.001 }],
  extrude: [{ key: "depth", label: "Épaisseur", step: 0.005, min: 0.001 }, { key: "bevel", label: "Chanfrein", step: 0.002, min: 0 }],
};

/** La valeur d'une dimension, avec les mêmes défauts que le rendu. */
export function dimValue(o: ObjectSpec, d: { key: string; index?: number }): number {
  const rec = o as unknown as Record<string, unknown>;
  if (d.index !== undefined) { const arr = Array.isArray(rec[d.key]) ? (rec[d.key] as number[]) : []; return typeof arr[d.index] === "number" ? arr[d.index]! : 1; }
  const v = rec[d.key];
  if (typeof v === "number") return v;
  if (d.key === "radiusTop" || d.key === "radiusBottom") return typeof o.radius === "number" ? o.radius : 0.5;
  return { radius: o.type === "roundedBox" ? 0.05 : o.type === "capsule" ? 0.3 : 0.5, height: 1, tube: 0.15, length: 1, depth: 0.1, bevel: 0 }[d.key] ?? 1;
}
export function setDim(o: ObjectSpec, d: { key: string; index?: number }, v: number) {
  const rec = o as unknown as Record<string, unknown>;
  if (d.index !== undefined) {
    const n = o.type === "plane" ? 2 : 3;
    const arr = Array.from({ length: n }, (_, i) => (Array.isArray(rec[d.key]) && typeof (rec[d.key] as number[])[i] === "number" ? (rec[d.key] as number[])[i]! : 1));
    arr[d.index] = v;
    rec[d.key] = arr;
  } else rec[d.key] = v;
}

export const LIGHTS: Array<{ key: string; label: string; lights: NonNullable<SceneSpec["lights"]> }> = [
  { key: "studio", label: "Studio doux", lights: [{ type: "hemisphere", color: "#ffffff", groundColor: "#d8d2c8", intensity: 0.8 }, { type: "directional", position: [4, 7, 5], intensity: 1.4, castShadow: true }, { type: "directional", position: [-5, 3, -2], intensity: 0.35, castShadow: false }] },
  { key: "day", label: "Plein jour", lights: [{ type: "hemisphere", color: "#dfefff", groundColor: "#b9ad97", intensity: 0.9 }, { type: "directional", position: [6, 10, 3], intensity: 2.2, color: "#fff6e8", castShadow: true }] },
  { key: "warm", label: "Soir chaud", lights: [{ type: "ambient", intensity: 0.25, color: "#ffe2c4" }, { type: "directional", position: [-6, 3, 4], intensity: 1.8, color: "#ffb36b", castShadow: true }, { type: "point", position: [2, 2, -2], intensity: 3, color: "#ffd6a0" }] },
  { key: "contrast", label: "Contrasté", lights: [{ type: "ambient", intensity: 0.12 }, { type: "spot", position: [3, 6, 3], intensity: 60, castShadow: true }, { type: "directional", position: [-4, 2, -4], intensity: 0.6, color: "#bcd2ff", castShadow: false }] },
];

export function lightsKey(spec: SceneSpec): string | null {
  const cur = JSON.stringify(spec.lights ?? null);
  return LIGHTS.find((l) => JSON.stringify(l.lights) === cur)?.key ?? null;
}
