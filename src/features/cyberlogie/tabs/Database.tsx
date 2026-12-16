import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CaretLeftIcon, CaretRightIcon, ClockCounterClockwiseIcon, DownloadSimpleIcon, MagnifyingGlassIcon, PlayIcon, TableIcon } from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ago, cl, downloadBackup, useEnvs } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { SchemaCanvas } from "./SchemaCanvas";
import { Empty, EnvSelect, Panel, pickEnv, Segmented, Status, useAction, useConfirm } from "../ui";

// La base de données d'un environnement, lue par l'application elle-même
// (jeton d'administration propre à l'environnement) : les tables et leurs
// lignes, le schéma et ses liens, une console SQL en lecture seule, les
// migrations, les sauvegardes.

interface Column { name: string; type: string; nullable: boolean }
interface Table { name: string; rows: number; columns: Column[] }
interface Rows { rows: Array<Record<string, unknown>>; fields: string[]; truncated?: boolean }
type View = "tables" | "schema" | "sql" | "migrations" | "backups";
const PAGE = 50;

const cellText = (v: unknown) => (v === null || v === undefined ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v));

function toCsv(data: Rows): string {
  const fields = data.fields.length ? data.fields : Object.keys(data.rows[0] ?? {});
  const esc = (v: unknown) => { const s = v === null || v === undefined ? "" : cellText(v); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [fields.join(","), ...data.rows.map((r) => fields.map((f) => esc(r[f])).join(","))].join("\n");
}
function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name; a.click();
  URL.revokeObjectURL(a.href);
}

/** Une colonne qui pointe vers une autre table (user_id → user, organizationId → organization). */
function linkOf(col: string, tables: string[]): string | null {
  const m = col.match(/^(.+?)(_id|Id)$/);
  if (!m) return null;
  const base = m[1]!.replace(/_/g, "").toLowerCase();
  return tables.find((t) => t.replace(/_/g, "").toLowerCase() === base || t.replace(/_/g, "").toLowerCase() === `${base}s`) ?? null;
}

export function DatabaseTab({ app }: TabProps) {
  const { data: envs } = useEnvs(app.id);
  const [envId, setEnvId] = useState<string | null>(null);
  const env = pickEnv(envs, envId, ["staging", "production", "preview"]);
  const up = env?.status === "running";
  const [view, setView] = useState<View>("tables");
  const tables = useQuery({ queryKey: ["cl", "db", env?.id, "tables"], enabled: !!env && up, queryFn: () => cl<{ tables: Table[] }>("POST", `/environments/${env!.id}/db`, { op: "tables" }).then((r) => r.tables) });
  const totalRows = (tables.data ?? []).reduce((n, t) => n + t.rows, 0);

  return (
    <PageShell>
      <PageHeader
        title="Base de données"
        description="Lue par l'application elle-même : en lecture seule, sur l'environnement choisi."
        actions={<EnvSelect envs={envs} value={env?.id} onChange={(id) => setEnvId(id)} />}
      />
      {!env ? null : !up && view !== "backups" ? (
        <Empty action={<Button size="sm" variant="outline" onClick={() => setView("backups")}>Voir les sauvegardes</Button>}>{env.name} ne tourne pas : démarrez-le pour lire sa base.</Empty>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Segmented value={view} onChange={setView} options={[{ value: "tables", label: "Tables" }, { value: "schema", label: "Schéma" }, { value: "sql", label: "SQL" }, { value: "migrations", label: "Migrations" }, { value: "backups", label: "Sauvegardes" }]} />
            {tables.data && <span className="text-[12.5px] text-muted-foreground">{tables.data.length} tables · {totalRows.toLocaleString("fr-FR")} lignes</span>}
            {tables.error && <span className="text-[12.5px] text-red-700 dark:text-red-400">{(tables.error as Error).message}</span>}
          </div>
          {view === "tables" && <TablesView envId={env.id} tables={tables.data ?? []} />}
          {view === "schema" && <SchemaView tables={tables.data ?? []} />}
          {view === "sql" && <SqlView appId={app.id} envId={env.id} tables={tables.data ?? []} />}
          {view === "migrations" && <MigrationsView envId={env.id} />}
          {view === "backups" && <BackupsView envId={env.id} envName={env.name} />}
        </>
      )}
    </PageShell>
  );
}

function TablesView({ envId, tables }: { envId: string; tables: Table[] }) {
  const [table, setTable] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => { if (!table && tables.length) setTable((tables.find((t) => t.name === "user") ?? tables[0]!).name); }, [tables, table]);
  useEffect(() => setPage(0), [table]);
  const current = tables.find((t) => t.name === table);
  const rows = useQuery({
    queryKey: ["cl", "db", envId, "rows", table, page],
    enabled: !!table,
    queryFn: () => cl<Rows>("POST", `/environments/${envId}/db`, { op: "rows", table, limit: PAGE, offset: page * PAGE }),
  });
  const list = tables.filter((t) => t.name.toLowerCase().includes(q.toLowerCase()));
  const pages = current ? Math.max(1, Math.ceil(current.rows / PAGE)) : 1;
  return (
    <div className="grid min-h-[60vh] overflow-hidden rounded-xl border border-border/70 bg-card lg:grid-cols-[240px_1fr]">
      <div className="flex min-h-0 flex-col border-r border-border/60">
        <div className="relative border-b border-border/60 p-2">
          <MagnifyingGlassIcon className="absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer" className="h-8 w-full rounded-lg bg-muted/50 pl-7 pr-2 text-[12.5px] outline-none" />
        </div>
        <div className="max-h-[64vh] overflow-y-auto p-1.5 scrollbar-hide">
          {list.map((t) => (
            <button key={t.name} onClick={() => setTable(t.name)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px]", table === t.name ? "bg-accent font-medium" : "hover:bg-accent/50")}>
              <TableIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /><span className="flex-1 truncate font-mono">{t.name}</span><span className="tabular-nums text-muted-foreground">{t.rows.toLocaleString("fr-FR")}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-col">
        <div className="flex h-11 items-center gap-2 border-b border-border/60 px-4">
          <span className="font-mono text-[13px] font-medium">{table}</span>
          {current && <span className="text-[12px] text-muted-foreground">{current.columns.length} colonnes · {current.rows.toLocaleString("fr-FR")} lignes</span>}
          <div className="ml-auto flex items-center gap-1">
            {rows.data && <Button size="sm" variant="ghost" onClick={() => download(`${table}-page${page + 1}.csv`, toCsv(rows.data!))}><DownloadSimpleIcon className="h-3.5 w-3.5" />CSV</Button>}
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Page précédente"><CaretLeftIcon className="h-4 w-4" /></Button>
            <span className="text-[12px] tabular-nums text-muted-foreground">{page + 1} / {pages}</span>
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Page suivante"><CaretRightIcon className="h-4 w-4" /></Button>
          </div>
        </div>
        <Grid data={rows.data} columns={current?.columns} loading={rows.isLoading} error={rows.error as Error | null} />
      </div>
    </div>
  );
}

function Grid({ data, columns, loading, error, className }: { data?: Rows; columns?: Column[]; loading?: boolean; error?: Error | null; className?: string }) {
  if (error) return <p className="p-4 text-[12.5px] text-red-700 dark:text-red-400">{error.message}</p>;
  if (!data) return <p className="p-4 text-[12.5px] text-muted-foreground">{loading ? "Chargement…" : ""}</p>;
  const fields = data.fields.length ? data.fields : Object.keys(data.rows[0] ?? {});
  if (!data.rows.length) return <p className="p-6 text-center text-[12.5px] text-muted-foreground">Aucune ligne.</p>;
  return (
    <div className={cn("max-h-[60vh] min-h-0 flex-1 overflow-auto scrollbar-hide", className)}>
      <table className="w-full text-[12px]">
        <thead className="sticky top-0 z-10 bg-card text-left">
          <tr>
            {fields.map((f) => {
              const col = columns?.find((c) => c.name === f);
              return (
                <th key={f} className="whitespace-nowrap border-b border-border/60 px-3 py-1.5 font-medium">
                  <span className="font-mono">{f}</span>{col && <span className="ml-1.5 font-mono text-[10.5px] font-normal text-muted-foreground">{col.type}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i} className="border-b border-border/40 hover:bg-accent/30">
              {fields.map((f) => {
                const v = r[f];
                return <td key={f} className={cn("max-w-[280px] truncate px-3 py-1.5 font-mono", v === null && "text-muted-foreground/60", typeof v === "boolean" && (v ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"))} title={cellText(v)}>{cellText(v)}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {data.truncated && <p className="px-3 py-1.5 text-[11.5px] text-muted-foreground">Résultat tronqué à 500 lignes.</p>}
    </div>
  );
}

function SchemaView({ tables }: { tables: Table[] }) {
  if (!tables.length) return <Empty>Aucune table.</Empty>;
  return <SchemaCanvas tables={tables} linkOf={linkOf} />;
}

function SqlView({ appId, envId, tables }: { appId: string; envId: string; tables: Table[] }) {
  const storeKey = `cyberlogie:sql:${appId}`;
  const [sql, setSql] = useState(() => (JSON.parse(localStorage.getItem(storeKey) ?? "[]") as string[])[0] ?? 'select * from "user" order by "createdAt" desc limit 20');
  const [history, setHistory] = useState<string[]>(() => JSON.parse(localStorage.getItem(storeKey) ?? "[]") as string[]);
  const [result, setResult] = useState<(Rows & { ms: number }) | null>(null);
  const { act, busy } = useAction();
  async function run() {
    const q = sql.trim();
    if (!q) return;
    const started = performance.now();
    const r = await act("q", () => cl<Rows>("POST", `/environments/${envId}/db`, { op: "query", sql: q }));
    if (!r) return;
    setResult({ ...r, ms: Math.round(performance.now() - started) });
    const next = [q, ...history.filter((h) => h !== q)].slice(0, 15);
    setHistory(next);
    localStorage.setItem(storeKey, JSON.stringify(next));
  }
  const snippets = [
    ...tables.slice(0, 3).map((t) => `select count(*) from "${t.name}"`),
    "select table_name, pg_size_pretty(pg_total_relation_size(quote_ident(table_name))) from information_schema.tables where table_schema = 'public'",
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_260px]">
      <div className="min-w-0 space-y-3">
        <div className="overflow-hidden rounded-xl border border-border/70 bg-zinc-950">
          <textarea value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} rows={7}
            onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void run(); } }}
            className="block w-full resize-y bg-transparent p-4 font-mono text-[12.5px] leading-relaxed text-zinc-100 outline-none" />
          <div className="flex items-center gap-3 border-t border-white/10 px-3 py-2 text-[11.5px] text-zinc-400">
            <span>Lecture seule · une instruction · Ctrl+Entrée</span>
            <Button size="sm" className="ml-auto" disabled={busy === "q"} onClick={() => void run()}><PlayIcon weight="fill" className="h-3.5 w-3.5" />Exécuter</Button>
          </div>
        </div>
        {result && (
          <Panel flush title={<span>{result.rows.length} ligne{result.rows.length > 1 ? "s" : ""} <span className="font-normal text-muted-foreground">· {result.ms} ms</span></span>}
            actions={result.rows.length > 0 && <Button size="sm" variant="ghost" onClick={() => download("requete.csv", toCsv(result))}><DownloadSimpleIcon className="h-3.5 w-3.5" />CSV</Button>}>
            <Grid data={result} />
          </Panel>
        )}
      </div>
      <div className="space-y-4">
        <Panel title="Pour commencer" flush>
          <ul className="py-1">
            {snippets.map((s) => <li key={s}><button onClick={() => setSql(s)} className="w-full truncate px-4 py-1.5 text-left font-mono text-[11.5px] text-muted-foreground hover:bg-accent/50 hover:text-foreground">{s}</button></li>)}
          </ul>
        </Panel>
        <Panel title={<span className="inline-flex items-center gap-1.5"><ClockCounterClockwiseIcon className="h-3.5 w-3.5" />Historique</span>} flush>
          <ul className="max-h-[300px] overflow-y-auto py-1 scrollbar-hide">
            {history.map((h) => <li key={h}><button onClick={() => setSql(h)} className="w-full truncate px-4 py-1.5 text-left font-mono text-[11.5px] text-muted-foreground hover:bg-accent/50 hover:text-foreground">{h}</button></li>)}
            {!history.length && <li className="px-4 py-2 text-[12px] text-muted-foreground">Vide.</li>}
          </ul>
        </Panel>
      </div>
    </div>
  );
}

function MigrationsView({ envId }: { envId: string }) {
  const { data, error } = useQuery({ queryKey: ["cl", "db", envId, "migrations"], queryFn: () => cl<{ migrations: Array<{ tag: string; when?: number; applied: boolean }> }>("POST", `/environments/${envId}/db`, { op: "migrations" }).then((r) => r.migrations) });
  if (error) return <Empty>{(error as Error).message}</Empty>;
  if (!data) return null;
  if (!data.length) return <Empty>Aucune migration.</Empty>;
  return (
    <Panel flush title={<span>Migrations <span className="font-normal text-muted-foreground">{data.filter((m) => m.applied).length} appliquées sur {data.length}</span></span>}>
      <ol className="relative py-2">
        {data.map((m, i) => (
          <li key={m.tag} className="relative flex items-center gap-3 px-4 py-2">
            {i < data.length - 1 && <span className="absolute left-[21px] top-6 h-full w-px bg-border" />}
            <span className={cn("relative z-[1] h-3 w-3 shrink-0 rounded-full border-2", m.applied ? "border-[#0aac23] bg-[#0aac23]" : "border-amber-500 bg-background")} />
            <span className="flex-1 font-mono text-[12.5px]">{m.tag}</span>
            {m.when && <span className="text-[12px] text-muted-foreground">{ago(new Date(m.when).toISOString())}</span>}
            <Status value={m.applied ? "passed" : "pending"} label={m.applied ? "appliquée" : "en attente"} />
          </li>
        ))}
      </ol>
    </Panel>
  );
}

function BackupsView({ envId, envName }: { envId: string; envName: string }) {
  const { act, busy } = useAction();
  const [dialog, ask] = useConfirm();
  const { data } = useQuery({ queryKey: ["cl", "backups", envId], queryFn: () => cl<{ backups: Array<{ file: string; size: number }> }>("GET", `/environments/${envId}/backups`).then((r) => r.backups) });
  const when = (f: string) => { const m = f.match(/^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/); return m ? new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null; };
  return (
    <Panel flush title={`Sauvegardes de ${envName}`} actions={<Button size="sm" disabled={busy === "b"} onClick={() => act("b", () => cl("POST", `/environments/${envId}/backups`, {}), "Sauvegarde faite")}>{busy === "b" ? "Sauvegarde…" : "Sauvegarder maintenant"}</Button>}>
      {dialog}
      {!data?.length ? <p className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">Aucune sauvegarde. Une sauvegarde est faite d'office avant toute migration destructive en production.</p> : (
        <ul className="divide-y divide-border/60">
          {data.map((b) => {
            const d = when(b.file);
            return (
              <li key={b.file} className="flex items-center gap-3 px-4 py-2.5 text-[12.5px]">
                <span className="min-w-0 flex-1">{d ? d.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" }) : b.file}<span className="ml-2 text-muted-foreground">{d ? ago(d.toISOString()) : ""}</span></span>
                <span className="tabular-nums text-muted-foreground">{b.size > 1_048_576 ? `${(b.size / 1_048_576).toFixed(1)} Mo` : `${Math.max(1, Math.round(b.size / 1024))} Ko`}</span>
                <Button size="sm" variant="ghost" onClick={() => void downloadBackup(envId, b.file)}><DownloadSimpleIcon className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="outline" disabled={!!busy} onClick={async () => {
                  if (await ask({ title: "Restaurer cette sauvegarde ?", body: `La base actuelle de ${envName} est mise de côté (pas supprimée), puis l'environnement redémarre sur celle-ci.`, confirm: "Restaurer", danger: true })) void act("r", () => cl("POST", `/environments/${envId}/restore`, { file: b.file }), "Restaurée");
                }}>Restaurer</Button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
