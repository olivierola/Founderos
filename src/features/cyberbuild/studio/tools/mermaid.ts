// Le code Mermaid d'un schéma, lu et retouché : son type, son sens, son thème
// (la directive %%{init}%%), les libellés de ses nœuds, des modèles de départ.

export type DiagramType = "flowchart" | "sequence" | "class" | "state" | "er" | "gantt" | "pie" | "mindmap" | "timeline" | "journey" | "quadrant" | "git" | "other";

const HEADERS: Array<[RegExp, DiagramType]> = [
  [/^(flowchart|graph)\b/, "flowchart"], [/^sequenceDiagram\b/, "sequence"], [/^classDiagram/, "class"], [/^stateDiagram/, "state"], [/^erDiagram\b/, "er"],
  [/^gantt\b/, "gantt"], [/^pie\b/, "pie"], [/^mindmap\b/, "mindmap"], [/^timeline\b/, "timeline"], [/^journey\b/, "journey"], [/^quadrantChart\b/, "quadrant"], [/^gitGraph\b/, "git"],
];

export const TYPE_LABEL: Record<DiagramType, string> = {
  flowchart: "Organigramme", sequence: "Séquence", class: "Classes", state: "États", er: "Modèle de données", gantt: "Planning", pie: "Camembert",
  mindmap: "Carte mentale", timeline: "Frise", journey: "Parcours", quadrant: "Matrice", git: "Branches", other: "Schéma",
};

/** La ligne d'en-tête (après le front matter, les directives et les commentaires). */
function headerLine(code: string): { index: number; text: string } | null {
  const lines = code.split("\n");
  let i = 0;
  if (lines[0]?.trim() === "---") { i = 1; while (i < lines.length && lines[i]!.trim() !== "---") i++; i++; }
  for (; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (!t || t.startsWith("%%")) continue;
    return { index: i, text: t };
  }
  return null;
}

export function diagramType(code: string): DiagramType {
  const h = headerLine(code);
  if (!h) return "other";
  return HEADERS.find(([re]) => re.test(h.text))?.[1] ?? "other";
}

export type Direction = "TB" | "LR" | "BT" | "RL";

export function direction(code: string): Direction | null {
  const t = diagramType(code);
  const h = headerLine(code);
  if (!h) return null;
  if (t === "flowchart") { const m = h.text.match(/^(?:flowchart|graph)\s+(TB|TD|BT|RL|LR)\b/); return m ? (m[1] === "TD" ? "TB" : (m[1] as Direction)) : "TB"; }
  if (t === "state" || t === "class" || t === "er") { const m = code.match(/^\s*direction\s+(TB|BT|RL|LR)\s*$/m); return (m?.[1] as Direction) ?? "TB"; }
  return null;
}

export function setDirection(code: string, dir: Direction): string {
  const t = diagramType(code);
  const h = headerLine(code);
  if (!h) return code;
  const lines = code.split("\n");
  if (t === "flowchart") {
    lines[h.index] = lines[h.index]!.replace(/^(\s*(?:flowchart|graph))(\s+(?:TB|TD|BT|RL|LR)\b)?/, `$1 ${dir}`);
    return lines.join("\n");
  }
  if (t === "state" || t === "class" || t === "er") {
    const i = lines.findIndex((l) => /^\s*direction\s+(TB|BT|RL|LR)\s*$/.test(l));
    if (i >= 0) lines[i] = lines[i]!.replace(/(TB|BT|RL|LR)/, dir);
    else lines.splice(h.index + 1, 0, `  direction ${dir}`);
    return lines.join("\n");
  }
  return code;
}

// ── Le thème : la directive %%{init: …}%% en tête ─────────────────────────

const INIT_RE = /^\s*%%\{\s*init\s*:\s*([\s\S]*?)\}%%\s*\n?/m;

export function initOf(code: string): Record<string, unknown> {
  const m = code.match(INIT_RE);
  if (!m) return {};
  const raw = m[1]!.trim();
  for (const attempt of [raw, raw.replace(/'/g, '"')]) {
    try { const v = JSON.parse(attempt); if (v && typeof v === "object") return v as Record<string, unknown>; } catch { /* suivante */ }
  }
  return {};
}

export function setInit(code: string, init: Record<string, unknown> | null): string {
  const body = code.replace(INIT_RE, "");
  if (!init || !Object.keys(init).length) return body;
  return `%%{init: ${JSON.stringify(init)}}%%\n${body.replace(/^\n+/, "")}`;
}

export type ThemeName = "brand" | "neutral" | "dark" | "forest" | "default";

export function themeInit(name: ThemeName, brand: { colors: string[]; font?: string }, prev: Record<string, unknown>): Record<string, unknown> | null {
  const keep = Object.fromEntries(Object.entries(prev).filter(([k]) => k !== "theme" && k !== "themeVariables"));
  const font = brand.font ? `${brand.font}, Inter, sans-serif` : undefined;
  if (name === "default") return Object.keys(keep).length ? keep : null;
  if (name !== "brand") return { ...keep, theme: name, ...(font ? { themeVariables: { fontFamily: font } } : {}) };
  const [main, second, third] = brand.colors;
  if (!main) return { ...keep, theme: "neutral" };
  const light = mix(main, "#ffffff", 0.86);
  return {
    ...keep, theme: "base",
    themeVariables: {
      primaryColor: light, primaryBorderColor: main, primaryTextColor: "#1f2328", lineColor: mix(main, "#333333", 0.35),
      secondaryColor: mix(second ?? main, "#ffffff", 0.8), tertiaryColor: mix(third ?? second ?? main, "#ffffff", 0.9),
      clusterBkg: mix(main, "#ffffff", 0.94), clusterBorder: mix(main, "#ffffff", 0.5), noteBkgColor: mix(second ?? main, "#ffffff", 0.88), ...(font ? { fontFamily: font } : {}),
    },
  };
}

export function themeName(init: Record<string, unknown>): ThemeName {
  const t = init.theme;
  if (t === "base" && init.themeVariables) return "brand";
  return t === "neutral" || t === "dark" || t === "forest" ? t : "default";
}

export type Curve = "basis" | "linear" | "step";
export function curveOf(init: Record<string, unknown>): Curve {
  const c = (init.flowchart as { curve?: string } | undefined)?.curve;
  return c === "linear" || c === "step" || c === "stepAfter" ? (c === "linear" ? "linear" : "step") : "basis";
}
export function withCurve(init: Record<string, unknown>, curve: Curve): Record<string, unknown> {
  const fc = { ...((init.flowchart as Record<string, unknown>) ?? {}) };
  if (curve === "basis") delete fc.curve; else fc.curve = curve === "step" ? "stepAfter" : "linear";
  const out = { ...init, flowchart: fc };
  if (!Object.keys(fc).length) delete (out as Record<string, unknown>).flowchart;
  return out;
}

function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  const ha = a.length === 4 ? `#${a[1]}${a[1]}${a[2]}${a[2]}${a[3]}${a[3]}` : a;
  return `#${[1, 3, 5].map((i) => Math.round(p(ha, i) * (1 - t) + p(b, i) * t).toString(16).padStart(2, "0")).join("")}`;
}

// ── Les nœuds d'un organigramme ────────────────────────────────────────────

const OPENERS: Array<[string, string]> = [["(((", ")))"], ["([", "])"], ["[[", "]]"], ["[(", ")]"], ["((", "))"], ["{{", "}}"], ["[/", "/]"], ["[\\", "\\]"], ["[", "]"], ["(", ")"], ["{", "}"], [">", "]"]];
const SKIP = /^\s*(%%|classDef|class\s|style\s|linkStyle|click\s|subgraph|end\b|direction\s|flowchart|graph)/;

export interface FlowNode { id: string; label: string; line: number; start: number; end: number }

export function flowNodes(code: string): FlowNode[] {
  if (diagramType(code) !== "flowchart") return [];
  const out = new Map<string, FlowNode>();
  const lines = code.split("\n");
  lines.forEach((line, li) => {
    if (SKIP.test(line)) return;
    const re = /(^|[\s;&>-])([A-Za-z_][\w]*)\s*(\(\(\(|\(\[|\[\[|\[\(|\(\(|\{\{|\[\/|\[\\|\[|\(|\{|>)/g;
    for (let m; (m = re.exec(line)); ) {
      const id = m[2]!, opener = m[3]!;
      if (/^(click|style|class|end|subgraph)$/.test(id)) continue;
      const closer = OPENERS.find(([o]) => o === opener)![1];
      const start = m.index + m[0].length;
      let end: number;
      if (line[start] === '"') { const q = line.indexOf('"', start + 1); end = q < 0 ? -1 : q + 1; }
      else end = line.indexOf(closer, start);
      if (end < 0) continue;
      const raw = line.slice(start, end);
      if (!out.has(id)) out.set(id, { id, label: unquote(raw), line: li, start, end });
      re.lastIndex = end + closer.length;
    }
  });
  return [...out.values()];
}

const unquote = (s: string) => s.trim().replace(/^"([\s\S]*)"$/, "$1").replace(/#quot;/g, '"').replace(/<br\s*\/?>/gi, "\n");
const quote = (s: string) => `"${s.replace(/"/g, "#quot;").replace(/\n/g, "<br/>")}"`;

export function setNodeLabel(code: string, id: string, label: string): string {
  const n = flowNodes(code).find((x) => x.id === id);
  if (!n) return code;
  const lines = code.split("\n");
  const l = lines[n.line]!;
  lines[n.line] = l.slice(0, n.start) + quote(label) + l.slice(n.end);
  return lines.join("\n");
}

/** Une étape ajoutée après un nœud (ou en fin de schéma), reliée par une flèche. */
export function addNodeAfter(code: string, from: string | null, label: string): { code: string; id: string } {
  const ids = new Set(flowNodes(code).map((n) => n.id));
  let k = ids.size + 1, id = `N${k}`;
  while (ids.has(id) || new RegExp(`\\b${id}\\b`).test(code)) id = `N${++k}`;
  const line = from ? `    ${from} --> ${id}[${quote(label)}]` : `    ${id}[${quote(label)}]`;
  return { code: `${code.replace(/\s+$/, "")}\n${line}\n`, id };
}

/** Le nœud Mermaid derrière l'identifiant d'un élément SVG rendu (flowchart-A-12, cbm3-flowchart-A-12…). */
export function nodeFromSvgId(svgId: string | null | undefined): string | null {
  const m = (svgId ?? "").match(/flowchart-(.+)-\d+$/);
  return m ? m[1]! : null;
}

// ── Les modèles de départ ──────────────────────────────────────────────────

export const TEMPLATES: Array<{ type: DiagramType; label: string; code: string }> = [
  { type: "flowchart", label: "Processus", code: `flowchart LR\n    A["Demande"] --> B{"Complète ?"}\n    B -- Oui --> C["Traitement"]\n    B -- Non --> D["Relance"]\n    D --> A\n    C --> E(["Livré"])\n` },
  { type: "flowchart", label: "Architecture", code: `flowchart TB\n    subgraph Front["Interface"]\n        W["Site web"]\n        M["Appli mobile"]\n    end\n    subgraph Back["Services"]\n        API["API"]\n        Q[["File de tâches"]]\n    end\n    DB[("Base de données")]\n    W --> API\n    M --> API\n    API --> Q\n    API --> DB\n` },
  { type: "sequence", label: "Échanges", code: `sequenceDiagram\n    actor U as Client\n    participant S as Site\n    participant P as Paiement\n    U->>S: Valide le panier\n    S->>P: Demande d'autorisation\n    P-->>S: Accord\n    S-->>U: Confirmation\n` },
  { type: "state", label: "États", code: `stateDiagram-v2\n    [*] --> Brouillon\n    Brouillon --> EnRevue: soumettre\n    EnRevue --> Valide: accepter\n    EnRevue --> Brouillon: corriger\n    Valide --> [*]\n` },
  { type: "er", label: "Données", code: `erDiagram\n    CLIENT ||--o{ COMMANDE : passe\n    COMMANDE ||--|{ LIGNE : contient\n    PRODUIT ||--o{ LIGNE : figure\n    CLIENT {\n        string nom\n        string email\n    }\n` },
  { type: "gantt", label: "Planning", code: `gantt\n    title Lancement\n    dateFormat YYYY-MM-DD\n    section Préparation\n    Cadrage :a1, 2026-01-05, 7d\n    Maquettes :a2, after a1, 10d\n    section Réalisation\n    Production :a3, after a2, 15d\n    Recette :a4, after a3, 5d\n` },
  { type: "mindmap", label: "Carte mentale", code: `mindmap\n  root((Projet))\n    Objectifs\n      Notoriété\n      Ventes\n    Cibles\n      Familles\n      Entreprises\n    Canaux\n      Réseaux sociaux\n      Affichage\n` },
  { type: "timeline", label: "Frise", code: `timeline\n    title Histoire de la maison\n    1998 : Ouverture\n    2008 : Deuxième boutique\n    2018 : Atelier bio\n    2026 : Vente en ligne\n` },
  { type: "quadrant", label: "Matrice", code: `quadrantChart\n    title Priorités\n    x-axis Effort faible --> Effort fort\n    y-axis Impact faible --> Impact fort\n    quadrant-1 À planifier\n    quadrant-2 À faire tout de suite\n    quadrant-3 À oublier\n    quadrant-4 À déléguer\n    Newsletter: [0.3, 0.6]\n    Nouveau site: [0.8, 0.85]\n` },
];
