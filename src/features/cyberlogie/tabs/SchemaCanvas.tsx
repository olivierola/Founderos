import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState } from "react";
import ReactFlow, {
  Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlowProvider, useNodesState, useReactFlow,
  type Edge, type Node, type NodeProps,
} from "reactflow";
import "reactflow/dist/style.css";
import dagre from "dagre";
import { ArrowsClockwiseIcon, KeyIcon, LinkSimpleIcon, MagnifyingGlassIcon, TableIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";

// Le schéma de la base en canvas : chaque table est une carte, chaque clé
// étrangère un lien de la colonne vers la table visée. On déplace, on zoome ;
// survoler ou choisir une table éclaire ses voisines et leurs liens.

export interface SchemaColumn { name: string; type: string; nullable: boolean }
export interface SchemaTable { name: string; rows: number; columns: SchemaColumn[] }

const W = 264;
const HEAD = 38;
const ROW = 24;
const heightOf = (t: SchemaTable) => HEAD + 8 + t.columns.length * ROW + 8;

interface TableData { table: SchemaTable; links: Record<string, string> }
const Focus = createContext<{ focus: string | null; related: Set<string> }>({ focus: null, related: new Set() });

const TableNode = memo(function TableNode({ data }: NodeProps<TableData>) {
  const { focus, related } = useContext(Focus);
  const t = data.table;
  const dim = !!focus && !related.has(t.name);
  const on = focus === t.name;
  return (
    <div style={{ width: W }} className={cn(
      "overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm transition-[opacity,border-color,box-shadow] duration-200",
      dim ? "opacity-30" : "opacity-100",
      on ? "border-[#4a7cf5]/70 shadow-[0_0_0_3px_rgba(74,124,245,0.18)]" : "border-border",
    )}>
      <div className="flex items-center gap-2 border-b border-border/70 bg-muted/40 px-3" style={{ height: HEAD }}>
        <TableIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-medium">{t.name}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{t.rows.toLocaleString("fr-FR")}</span>
      </div>
      <ul className="py-2">
        {t.columns.map((c) => {
          const link = data.links[c.name];
          return (
            <li key={c.name} className="relative flex items-center gap-2 px-3 text-[11.5px]" style={{ height: ROW }}>
              {c.name === "id" && <Handle type="target" position={Position.Left} id="id" className="!h-2 !w-2 !border-0 !bg-[#4a7cf5]/70 !-left-1" isConnectable={false} />}
              {c.name === "id" ? <KeyIcon className="h-3 w-3 shrink-0 text-[#e0a800]" /> : link ? <LinkSimpleIcon className="h-3 w-3 shrink-0 text-[#4a7cf5]" /> : <span className="w-3 shrink-0" />}
              <span className={cn("min-w-0 truncate font-mono", c.name === "id" && "font-medium")}>{c.name}</span>
              <span className="ml-auto max-w-[45%] shrink-0 truncate font-mono text-[10.5px] text-muted-foreground" title={c.type}>{shortType(c.type)}{c.nullable ? "?" : ""}</span>
              {link && <Handle type="source" position={Position.Right} id={c.name} className="!h-2 !w-2 !border-0 !bg-[#4a7cf5]/70 !-right-1" isConnectable={false} />}
            </li>
          );
        })}
      </ul>
      {!t.columns.some((c) => c.name === "id") && <Handle type="target" position={Position.Left} id="id" style={{ top: HEAD / 2 }} className="!h-2 !w-2 !border-0 !bg-transparent" isConnectable={false} />}
    </div>
  );
});

const nodeTypes = { table: TableNode };

/** Les types de Postgres, en court. */
function shortType(t: string) {
  return t.replace("timestamp without time zone", "timestamp").replace("timestamp with time zone", "timestamptz").replace("character varying", "varchar").replace("double precision", "float8");
}

/** Placement : les tables reliées en hiérarchie (dagre, gauche → droite), les isolées en grille dessous. */
function layout(tables: SchemaTable[], links: Map<string, Record<string, string>>): Node<TableData>[] {
  const linked = new Set<string>();
  for (const [from, cols] of links) for (const to of Object.values(cols)) if (to !== from) { linked.add(from); linked.add(to); }
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 36, ranksep: 110, marginx: 20, marginy: 20 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const t of tables) if (linked.has(t.name)) g.setNode(t.name, { width: W, height: heightOf(t) });
  for (const [from, cols] of links) for (const to of Object.values(cols)) if (to !== from && linked.has(from)) g.setEdge(from, to);
  dagre.layout(g);
  const out: Node<TableData>[] = [];
  let maxY = 0;
  for (const t of tables) {
    if (!linked.has(t.name)) continue;
    const p = g.node(t.name);
    const h = heightOf(t);
    out.push({ id: t.name, type: "table", position: { x: p.x - W / 2, y: p.y - h / 2 }, data: { table: t, links: links.get(t.name) ?? {} } });
    maxY = Math.max(maxY, p.y + h / 2);
  }
  // Les tables sans lien : une grille sous le graphe.
  const loose = tables.filter((t) => !linked.has(t.name));
  const cols = Math.max(3, Math.ceil(Math.sqrt(loose.length * 1.6)));
  let y = linked.size ? maxY + 90 : 20;
  for (let i = 0; i < loose.length; i += cols) {
    const row = loose.slice(i, i + cols);
    row.forEach((t, j) => out.push({ id: t.name, type: "table", position: { x: 20 + j * (W + 36), y }, data: { table: t, links: {} } }));
    y += Math.max(...row.map(heightOf)) + 36;
  }
  return out;
}

export function SchemaCanvas(props: { tables: SchemaTable[]; linkOf: (col: string, tables: string[]) => string | null }) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}

function Canvas({ tables, linkOf }: { tables: SchemaTable[]; linkOf: (col: string, tables: string[]) => string | null }) {
  const flow = useReactFlow();
  const links = useMemo(() => {
    const names = tables.map((t) => t.name);
    const m = new Map<string, Record<string, string>>();
    for (const t of tables) {
      const cols: Record<string, string> = {};
      for (const c of t.columns) { const to = linkOf(c.name, names); if (to) cols[c.name] = to; }
      m.set(t.name, cols);
    }
    return m;
  }, [tables, linkOf]);
  const initial = useMemo(() => layout(tables, links), [tables, links]);
  const [nodes, setNodes, onNodesChange] = useNodesState<TableData>(initial);
  useEffect(() => { setNodes(initial); }, [initial, setNodes]);

  const [hover, setHover] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const focus = hover ?? picked;
  const related = useMemo(() => {
    const s = new Set<string>();
    if (!focus) return s;
    s.add(focus);
    for (const [from, cols] of links) for (const to of Object.values(cols)) {
      if (from === focus) s.add(to);
      if (to === focus) s.add(from);
    }
    return s;
  }, [focus, links]);

  const edges = useMemo<Edge[]>(() => {
    const out: Edge[] = [];
    for (const [from, cols] of links) for (const [col, to] of Object.entries(cols)) {
      if (to === from) continue;
      const lit = !!focus && (from === focus || to === focus);
      const color = lit ? "#4a7cf5" : "hsl(var(--muted-foreground) / 0.45)";
      out.push({
        id: `${from}.${col}`, source: from, sourceHandle: col, target: to, targetHandle: "id", type: "smoothstep",
        animated: lit, style: { stroke: color, strokeWidth: lit ? 1.8 : 1.2, opacity: focus && !lit ? 0.15 : 1 },
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 14, height: 14 },
        zIndex: lit ? 10 : 0,
      });
    }
    return out;
  }, [links, focus]);

  const find = useCallback((name: string) => {
    const n = nodes.find((x) => x.id === name);
    if (!n) return;
    setPicked(name);
    flow.setCenter(n.position.x + W / 2, n.position.y + heightOf(n.data.table) / 2, { zoom: 1, duration: 500 });
  }, [nodes, flow]);

  const matches = q ? tables.filter((t) => t.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : [];
  const fkCount = [...links.values()].reduce((n, c) => n + Object.keys(c).length, 0);

  return (
    <Focus.Provider value={{ focus, related }}>
      <div className="cl-schema relative h-[calc(100vh-250px)] min-h-[520px] overflow-hidden rounded-xl border border-border/70 bg-[hsl(var(--sd-ground))]">
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
          onNodeMouseEnter={(_, n) => setHover(n.id)} onNodeMouseLeave={() => setHover(null)}
          onNodeClick={(_, n) => setPicked((p) => (p === n.id ? null : n.id))} onPaneClick={() => setPicked(null)}
          nodesConnectable={false} edgesFocusable={false} fitView fitViewOptions={{ padding: 0.15 }} minZoom={0.15} maxZoom={1.8}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="hsl(var(--muted-foreground) / 0.25)" />
          <Controls showInteractive={false} position="bottom-left" />
          <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => (related.has(n.id) ? "#4a7cf5" : "hsl(var(--muted-foreground) / 0.35)")} maskColor="hsl(var(--background) / 0.7)" className="!rounded-lg !border !border-border/70 !bg-card" />
        </ReactFlow>

        {/* La barre du canvas */}
        <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
          <div className="relative">
            <MagnifyingGlassIcon className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && matches[0]) { find(matches[0].name); setQ(""); } }}
              placeholder="Aller à une table" className="h-8 w-52 rounded-full border border-border/80 bg-card pl-8 pr-3 text-[12.5px] outline-none focus:border-foreground/30" />
            {matches.length > 0 && (
              <div className="absolute left-0 top-9 w-52 overflow-hidden rounded-xl border border-border/80 bg-popover py-1 shadow-md">
                {matches.map((t) => (
                  <button key={t.name} onClick={() => { find(t.name); setQ(""); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left font-mono text-[12px] hover:bg-accent">
                    <TableIcon className="h-3.5 w-3.5 text-muted-foreground" />{t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button onClick={() => { setNodes(layout(tables, links)); setPicked(null); setTimeout(() => flow.fitView({ padding: 0.15, duration: 400 }), 30); }}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border/80 bg-card px-3 text-[12.5px] text-muted-foreground hover:text-foreground">
            <ArrowsClockwiseIcon className="h-3.5 w-3.5" />Réorganiser
          </button>
        </div>
        <div className="pointer-events-none absolute right-3 top-3 z-10 rounded-full border border-border/70 bg-card px-3 py-1 text-[12px] text-muted-foreground">
          {tables.length} tables · {fkCount} liens{picked ? <> · <span className="font-mono text-foreground">{picked}</span></> : null}
        </div>
      </div>
    </Focus.Provider>
  );
}
