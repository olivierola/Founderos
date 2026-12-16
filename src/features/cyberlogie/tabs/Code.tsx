import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CaretDownIcon, CaretRightIcon, DatabaseIcon, FileCodeIcon, FileCssIcon, FileHtmlIcon, FileIcon, FileImageIcon, FileJsIcon, FileJsxIcon, FileLockIcon,
  FileMdIcon, FilePyIcon, FileRsIcon, FileSqlIcon, FileSvgIcon, FileTextIcon, FileTsIcon, FileTsxIcon, FolderIcon, FolderOpenIcon, GearSixIcon,
  KeyIcon, LockSimpleIcon, PackageIcon, ShieldCheckIcon, TestTubeIcon, type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import { PageHeader, PageShell } from "@/components/PageHeader";
import { cn } from "@/lib/utils";
import { cl, ago, shortSha } from "../api";
import type { TabProps } from "../CyberlogiePage";
import { Panel } from "../ui";

interface Entry { path: string; type: "blob" | "tree"; size: number | null }
// La coloration du code : Shiki, chargé à la demande, thème clair ou sombre
// selon l'application. Les très gros fichiers restent en texte brut.
const LANG: Record<string, string> = {
  ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript", json: "json", jsonc: "jsonc",
  css: "css", scss: "scss", html: "html", md: "markdown", mdx: "mdx", yaml: "yaml", yml: "yaml", sql: "sql", sh: "bash", toml: "toml",
  py: "python", go: "go", rs: "rust", svg: "xml", xml: "xml", prisma: "prisma", graphql: "graphql", env: "dotenv",
};
function langOf(path: string): string | null {
  const name = path.split("/").pop() ?? "";
  if (name === "Dockerfile") return "dockerfile";
  if (name.startsWith(".env")) return "dotenv";
  if (name === ".gitignore" || name === ".dockerignore") return null;
  return LANG[name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

// Une icône et une couleur par sorte de fichier, comme dans un éditeur.
const ICON_BY_EXT: Record<string, [PhosphorIcon, string]> = {
  ts: [FileTsIcon, "#3178c6"], tsx: [FileTsxIcon, "#4b9fe0"], js: [FileJsIcon, "#e8c547"], mjs: [FileJsIcon, "#e8c547"], cjs: [FileJsIcon, "#e8c547"],
  jsx: [FileJsxIcon, "#e8c547"], json: [FileCodeIcon, "#cbb648"], css: [FileCssIcon, "#a86cf0"], scss: [FileCssIcon, "#cd6799"], html: [FileHtmlIcon, "#e3653c"],
  md: [FileMdIcon, "#6b9bf0"], mdx: [FileMdIcon, "#f0a35c"], sql: [FileSqlIcon, "#e38c00"], py: [FilePyIcon, "#4b8bbe"], rs: [FileRsIcon, "#dea584"],
  svg: [FileSvgIcon, "#f0a35c"], png: [FileImageIcon, "#a074c4"], jpg: [FileImageIcon, "#a074c4"], jpeg: [FileImageIcon, "#a074c4"], webp: [FileImageIcon, "#a074c4"],
  ico: [FileImageIcon, "#a074c4"], gif: [FileImageIcon, "#a074c4"], yaml: [GearSixIcon, "#cb4b4b"], yml: [GearSixIcon, "#cb4b4b"], toml: [GearSixIcon, "#9c9c9c"],
  sh: [FileCodeIcon, "#4eaa25"], txt: [FileTextIcon, "#9c9c9c"],
};
export function fileIcon(path: string): [PhosphorIcon, string] {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  if (name === "dockerfile" || name.endsWith(".dockerfile")) return [PackageIcon, "#2496ed"];
  if (name.startsWith(".env")) return [KeyIcon, "#e8c547"];
  if (name === "package-lock.json" || name.endsWith(".lock") || name === "pnpm-lock.yaml") return [FileLockIcon, "#8a8a8a"];
  if (name === "package.json") return [PackageIcon, "#cb3837"];
  if (/\.(test|spec)\.[jt]sx?$/.test(name)) return [TestTubeIcon, "#22a06b"];
  if (/^(next|vite|vitest|playwright|drizzle|postcss|tailwind|eslint|tsconfig)[.\w-]*\.(ts|js|mjs|cjs|json)$/.test(name) || name.startsWith(".git") || name.startsWith(".docker") || name === ".prettierrc") return [GearSixIcon, "#8a8a8a"];
  if (name === "agents.md" || name === "readme.md" || name === "changelog.md") return [FileMdIcon, "#6b9bf0"];
  return ICON_BY_EXT[name.split(".").pop() ?? ""] ?? [FileIcon, "#8a8a8a"];
}
const FOLDER_COLOR: Record<string, string> = { src: "#4b9fe0", app: "#7c8cf0", components: "#e8c547", core: "#cb4b4b", features: "#22a06b", tests: "#22a06b", public: "#3fb6c6", drizzle: "#e38c00", deploy: "#2496ed", scripts: "#9c9c9c", ".gitea": "#609926", messages: "#a074c4", api: "#e3653c" };
function folderIcon(name: string, open: boolean, locked: boolean): [PhosphorIcon, string] {
  if (name === "drizzle" || name === "migrations") return [DatabaseIcon, FOLDER_COLOR.drizzle!];
  if (name === "admin") return [ShieldCheckIcon, "#cb4b4b"];
  return [open ? FolderOpenIcon : FolderIcon, FOLDER_COLOR[name] ?? (locked ? "#8a8a8a" : "#7d93b2")];
}

interface Tok { content: string; color?: string; fontStyle?: number }

function useIsDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setDark(el.classList.contains("dark")));
    obs.observe(el, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

function useHighlight(code: string | undefined, path: string | null): Tok[][] | null {
  const dark = useIsDark();
  const [tokens, setTokens] = useState<Tok[][] | null>(null);
  useEffect(() => {
    setTokens(null);
    const lang = path ? langOf(path) : null;
    if (!code || !lang || code.length > 300_000) return;
    let gone = false;
    void import("shiki").then(({ codeToTokens }) =>
      codeToTokens(code, { lang: lang as never, theme: dark ? "github-dark-default" : "github-light-default" }),
    ).then((r) => { if (!gone) setTokens(r.tokens as Tok[][]); }).catch(() => {});
    return () => { gone = true; };
  }, [code, path, dark]);
  return tokens;
}

const LOCKED = [/^src\/core\//, /^drizzle\/meta\//, /^cyber\.yaml$/, /^Dockerfile$/, /^deploy\//, /^\.gitea\//];

export function CodeTab({ app }: TabProps) {
  const [ref, setRef] = useState(app.default_branch);
  const commits = useQuery({ queryKey: ["cl", "commits", app.id, ref], enabled: app.status === "ready", queryFn: () => cl<{ commits: Array<{ sha: string; author: string; date: string; subject: string }> }>("GET", `/apps/${app.id}/commits?ref=${encodeURIComponent(ref)}`).then((r) => r.commits) });
  return (
    <PageShell>
      <PageHeader title="Code" description={<>Le dépôt de l'application, branche <span className="font-mono">{ref}</span>. Le cadenas marque le noyau verrouillé du template.{app.git_web_url && <> · <a className="underline" href={app.git_web_url} target="_blank" rel="noreferrer">Ouvrir dans Gitea</a></>}</>} />
      <CodeBrowser app={app} gitRef={ref} className="h-[62vh]" />
      <Panel title="Historique" className="mt-4">
        {(commits.data ?? []).map((c) => (
          <button key={c.sha} onClick={() => setRef(c.sha)} className="flex w-full items-center gap-3 border-b border-border/50 py-1.5 text-left text-[12.5px] last:border-0 hover:text-foreground">
            <span className="font-mono text-[11.5px] text-muted-foreground">{shortSha(c.sha)}</span>
            <span className="min-w-0 flex-1 truncate">{c.subject}</span>
            <span className="text-muted-foreground">{c.author}</span>
            <span className="w-24 text-right text-muted-foreground">{ago(c.date)}</span>
          </button>
        ))}
        {ref !== app.default_branch && <button className="mt-2 text-[12.5px] underline" onClick={() => setRef(app.default_branch)}>Revenir à {app.default_branch}</button>}
      </Panel>
    </PageShell>
  );
}

/** L'arborescence et le fichier ouvert, d'une révision (Code et Studio). */
export function CodeBrowser({ app, gitRef, className }: { app: TabProps["app"]; gitRef?: string; className?: string }) {
  const ref = gitRef ?? app.default_branch;
  const [file, setFile] = useState<string | null>("AGENTS.md");
  const [open, setOpen] = useState<Set<string>>(new Set(["src", "src/features", "src/app"]));
  const tree = useQuery({ queryKey: ["cl", "tree", app.id, ref], enabled: app.status === "ready", queryFn: () => cl<{ entries: Entry[] }>("GET", `/apps/${app.id}/tree?ref=${encodeURIComponent(ref)}`).then((r) => r.entries) });
  const content = useQuery({ queryKey: ["cl", "file", app.id, ref, file], enabled: !!file && app.status === "ready", queryFn: () => cl<{ content: string }>("GET", `/apps/${app.id}/file?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(file!)}`).then((r) => r.content) });

  const children = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of tree.data ?? []) {
      const parent = e.path.includes("/") ? e.path.slice(0, e.path.lastIndexOf("/")) : "";
      m.set(parent, [...(m.get(parent) ?? []), e]);
    }
    for (const list of m.values()) list.sort((a, b) => (a.type === b.type ? a.path.localeCompare(b.path) : a.type === "tree" ? -1 : 1));
    return m;
  }, [tree.data]);

  const render = (dir: string, depth: number): React.ReactNode => (children.get(dir) ?? []).map((e) => {
    const name = e.path.split("/").pop();
    const locked = LOCKED.some((r) => r.test(e.path + (e.type === "tree" ? "/" : "")));
    if (e.type === "tree") {
      const isOpen = open.has(e.path);
      return (
        <div key={e.path}>
          <button onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(e.path)) n.delete(e.path); else n.add(e.path); return n; })} className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[12.5px] hover:bg-accent" style={{ paddingLeft: depth * 12 + 4 }}>
            {isOpen ? <CaretDownIcon className="h-3 w-3 shrink-0 text-muted-foreground" /> : <CaretRightIcon className="h-3 w-3 shrink-0 text-muted-foreground" />}
            {(() => { const [I, color] = folderIcon(name ?? "", isOpen, locked); return <I weight="fill" className="h-3.5 w-3.5 shrink-0" style={{ color }} />; })()}
            <span className="truncate">{name}</span>{locked && <LockSimpleIcon className="ml-1 h-3 w-3 shrink-0 text-muted-foreground" />}
          </button>
          {isOpen && render(e.path, depth + 1)}
        </div>
      );
    }
    return (
      <button key={e.path} onClick={() => setFile(e.path)} className={cn("flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-[12.5px] hover:bg-accent", file === e.path && "bg-accent font-medium")} style={{ paddingLeft: depth * 12 + 18 }}>
        {(() => { const [I, color] = fileIcon(e.path); return <I weight="duotone" className="h-3.5 w-3.5 shrink-0" style={{ color }} />; })()}<span className="truncate">{name}</span>{locked && <LockSimpleIcon className="ml-auto h-3 w-3 shrink-0 text-muted-foreground" />}
      </button>
    );
  });

  const lines = (content.data ?? "").split("\n");
  const colored = useHighlight(content.data, file);
  return (
    <div className={cn("grid min-h-0 overflow-hidden rounded-xl border border-border/70 bg-card lg:grid-cols-[250px_1fr]", className)}>
      <div className="min-h-0 overflow-y-auto border-r border-border/60 p-2 scrollbar-hide">{render("", 0)}</div>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border/60 px-4 font-mono text-[12px]">
          {file && (() => { const [I, color] = fileIcon(file); return <I weight="duotone" className="h-4 w-4 shrink-0" style={{ color }} />; })()}
          <span className="truncate">{file}</span>
          {file && LOCKED.some((r) => r.test(file)) && <LockSimpleIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
          <span className="ml-auto shrink-0 text-muted-foreground">{content.data ? `${lines.length} lignes` : ""}</span>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto py-2 font-mono text-[12px] leading-relaxed scrollbar-hide">
          {lines.map((l, i) => (
            <div key={i} className="flex hover:bg-accent/30">
              <span className="w-12 shrink-0 select-none pr-4 text-right text-muted-foreground/50">{i + 1}</span>
              <span className="whitespace-pre">
                {colored?.[i]
                  ? colored[i]!.map((t, j) => <span key={j} style={{ color: t.color, fontStyle: t.fontStyle && t.fontStyle & 1 ? "italic" : undefined }}>{t.content}</span>)
                  : l}
              </span>
            </div>
          ))}
        </pre>
      </div>
    </div>
  );
}
