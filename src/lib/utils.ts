import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * L'ÉCHELLE DE TEXTE DE LA MAISON, déclarée à tailwind-merge.
 *
 * (04/12/2026) `tailwind-merge` ne lit pas `tailwind.config.ts`. Il range une
 * classe `text-*` qu'il ne reconnaît pas comme une COULEUR — et `text-12`,
 * `text-11`, `body`… n'étant pas des tailles qu'il connaît, il les prenait
 * pour des couleurs. Conséquence : `cn("bg-primary text-primary-foreground",
 * "text-12")` supprimait la couleur du texte, et un bouton plein se retrouvait
 * à écrire en `--foreground` sur sa propre couleur de fond — du blanc cassé
 * sur du citron, illisible. Les tailles sont donc déclarées ici une fois, et
 * toutes les fusions redeviennent justes.
 */
const FONT_SIZES = [
  "9", "10", "11", "12", "13", "14", "16", "18", "20", "24", "28", "32", "40",
  "large-title", "title-1", "title-2", "title-3", "headline", "body",
  "callout", "subhead", "footnote", "caption-1", "caption-2",
];

const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: FONT_SIZES }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value: number, currency = "EUR") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
}

export function formatCompact(value: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function downloadBlob(content: string, filename: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Export an array of flat objects to a downloadable CSV file. */
export function exportToCsv(rows: Record<string, unknown>[], filename: string) {
  if (rows.length === 0) {
    downloadBlob("", filename, "text/csv");
    return;
  }
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const escape = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => escape(r[h])).join(",")),
  ].join("\n");
  downloadBlob(csv, filename, "text/csv;charset=utf-8");
}

export function exportToJson(data: unknown, filename: string) {
  downloadBlob(JSON.stringify(data, null, 2), filename, "application/json");
}
