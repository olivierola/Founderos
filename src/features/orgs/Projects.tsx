import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ORGS_ALL, wantsList } from "./landing";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightIcon, CircleNotchIcon as Loader2, DotsThreeIcon, FolderIcon, KanbanIcon,
  PencilSimpleIcon, PlusIcon, RobotIcon, TrashIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { SwarmField } from "@/components/swarm/SwarmField";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { PromptDialog } from "@/components/PromptDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { formatRelative } from "@/features/tracker/pickers";
import { useProjects, createProject, renameProject, deleteProject } from "@/hooks/useWorkspace";
import { SectionLabel, SelectionTopBar } from "./chrome";
import { accentFor, initialsOf, readableOn } from "@/lib/accent";

interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  health_score: number;
  created_at: string;
}

export function ProjectsPage() {
  const { workspaceSlug } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // « Nouveau projet » mène à la création d'une phrase ; ?empty=1 (lien
  // « projet vide » de cette page) garde la création à la main.
  const [createOpen, setCreateOpen] = useState(() => new URLSearchParams(window.location.search).get("empty") === "1");
  const newProject = () => navigate(`/orgs/${workspaceSlug}/new`);
  const [renameTarget, setRenameTarget] = useState<ProjectRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProjectRow | null>(null);

  const { data: ws, isLoading: wsLoading } = useQuery({
    queryKey: ["workspace-by-slug", workspaceSlug],
    enabled: !!workspaceSlug,
    queryFn: async () => {
      const { data } = await supabase.from("workspaces").select("id, name, slug, plan").eq("slug", workspaceSlug!).maybeSingle();
      return data;
    },
  });

  const { data: projects, isLoading: projLoading } = useProjects(ws?.id ?? null);
  // Un seul projet : on y entre ; aucun : on le crée d'une phrase (landing.ts).
  useEffect(() => {
    if (!ws || projLoading || !projects || wantsList(window.location.search)) return;
    if (projects.length === 1) navigate(`/app/${ws.slug}/${(projects[0] as ProjectRow).slug}`, { replace: true });
    else if (projects.length === 0) navigate(`/orgs/${ws.slug}/new`, { replace: true });
  }, [ws, projects, projLoading, navigate]);

  const projectIds = useMemo(() => (projects ?? []).map((p: ProjectRow) => p.id), [projects]);
  const { data: counts } = useQuery({
    queryKey: ["project-counts-v3", [...projectIds].sort()],
    enabled: projectIds.length > 0,
    queryFn: async () => {
      const out: Record<string, { missions: number; agents: number }> = {};
      await Promise.all(
        projectIds.map(async (id) => {
          // Les missions plutôt que les dépôts GitHub : ce qu'un projet accomplit,
          // pas un détail technique.
          const [{ count: missions }, { count: agents }, { count: publicAgents }] = await Promise.all([
            supabase.from("pj_projects").select("id", { count: "exact", head: true }).eq("project_id", id).is("archived_at", null),
            supabase.from("internal_agents").select("id", { count: "exact", head: true }).eq("project_id", id).eq("is_archived", false),
            supabase.from("rag_agents").select("id", { count: "exact", head: true }).eq("project_id", id),
          ]);
          out[id] = { missions: missions ?? 0, agents: (agents ?? 0) + (publicAgents ?? 0) };
        }),
      );
      return out;
    },
  });

  function refresh() {
    if (ws) queryClient.invalidateQueries({ queryKey: ["projects", ws.id] });
    queryClient.invalidateQueries({ queryKey: ["project-counts-v2"] });
  }

  const list = (projects ?? []) as ProjectRow[];
  // Les trois chiffres de la bande. `counts` est deja charge par projet ; il
  // ne manquait que la somme.
  const totals = useMemo(() => {
    const vals = Object.values(counts ?? {});
    return {
      projects: list.length,
      agents: vals.reduce((n, c) => n + c.agents, 0),
      missions: vals.reduce((n, c) => n + c.missions, 0),
      ready: !!counts,
    };
  }, [counts, list.length]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SelectionTopBar
        crumbs={
          <>
            <button onClick={() => navigate(ORGS_ALL)} className="text-muted-foreground transition-colors hover:text-foreground">Organisations</button>
            <span className="text-muted-foreground/60">/</span>
            <span className="truncate font-medium">{ws?.name ?? workspaceSlug}</span>
          </>
        }
      />

      <main className="mx-auto w-full max-w-[1280px] px-6 pb-16 pt-8">
        {/* ── La bande de l'organisation ──
            L'encre des panneaux Swarm, le nom, et les trois chiffres qu'on vient
            chercher en arrivant. Une page qui ne disait que « Choisissez un
            projet » laissait l'ecran vide aux deux tiers. */}
        <section className="relative overflow-hidden rounded-[26px] border border-white/[0.06] bg-[#0b0c13] px-7 py-8 text-[#f1f2f6] sm:px-9 sm:py-10 [&>:not(canvas)]:relative">
          <SwarmField
            tone="dark"
            density={0.0038}
            maxCount={2600}
            free={1}
            style={{ maskImage: "linear-gradient(to right, transparent 25%, black 75%)", WebkitMaskImage: "linear-gradient(to right, transparent 25%, black 75%)" }}
          />
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="flex min-w-0 items-center gap-4">
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/15 text-[17px] font-semibold">
                {initialsOf(ws?.name ?? workspaceSlug ?? "?")}
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-white/70">Organisation</p>
                <h1 className="mt-1 truncate text-[32px] font-semibold leading-tight tracking-[-0.03em]">
                  {ws?.name ?? workspaceSlug}
                </h1>
              </div>
            </div>
            <Button
              className="h-10 shrink-0 rounded-full bg-[#f1f2f6] px-5 font-semibold text-[#0b0c13] hover:bg-white"
              onClick={newProject}
              disabled={!ws}
            >
              <PlusIcon weight="bold" className="h-4 w-4" /> Nouveau projet
            </Button>
          </div>

          <dl className="mt-9 grid gap-px overflow-hidden rounded-2xl bg-white/15 sm:grid-cols-3">
            {[
              { k: "Projets", v: totals.projects },
              { k: "Agents", v: totals.agents },
              { k: "Missions", v: totals.missions },
            ].map((f) => (
              <div key={f.k} className="bg-[#0b0c13] px-5 py-4">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-white/55">{f.k}</dt>
                <dd className="mt-1.5 text-[26px] font-semibold leading-none tabular-nums tracking-[-0.03em]">
                  {f.k === "Projets" || totals.ready ? f.v : "–"}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <div className="mt-10">
          {wsLoading || projLoading ? (
            <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Chargement…
            </div>
          ) : list.length === 0 ? (
            <div className="flex flex-col items-center rounded-3xl border border-dashed border-border px-6 py-16 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <FolderIcon weight="duotone" className="h-6 w-6" />
              </span>
              <h2 className="mt-5 text-[20px] font-medium tracking-tight">Aucun projet pour l'instant</h2>
              <p className="mt-1.5 max-w-md text-[14px] text-muted-foreground">Créez un projet pour y installer vos agents et vos services.</p>
              <Button className="mt-6 rounded-full" onClick={newProject} disabled={!ws}>
                <PlusIcon className="h-4 w-4" /> Nouveau projet
              </Button>
            </div>
          ) : (
            <>
              <SectionLabel count={list.length}>Projets</SectionLabel>
              <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr))]">
                {list.map((p) => {
                  const c = counts?.[p.id];
                  const open = () => navigate(`/app/${ws!.slug}/${p.slug}`);
                  return (
                    <div
                      key={p.id}
                      role="button"
                      tabIndex={0}
                      // La racine du projet choisit la page d'arrivée (PlaneLanding).
                      onClick={open}
                      onKeyDown={(e) => e.key === "Enter" && open()}
                      className="group relative flex cursor-pointer flex-col rounded-2xl border border-border/70 bg-card p-6 outline-none transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-[0_1px_2px_rgba(10,14,31,0.04),0_24px_40px_-28px_rgba(10,14,31,0.4)] focus-visible:border-primary"
                    >
                      <div className="flex items-start gap-3.5">
                        {/* La couleur du projet, calculee sur son identifiant :
                            la meme ici, sur sa machine et sur ses sets. */}
                        <span
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] text-[13px] font-bold"
                          style={{ background: accentFor(p.id), color: readableOn(accentFor(p.id)) }}
                        >
                          {initialsOf(p.name)}
                        </span>
                        <div className="min-w-0 flex-1 pt-0.5">
                          <div className="truncate text-[16px] font-semibold tracking-[-0.02em]">{p.name}</div>
                          <div className="truncate text-[12px] text-muted-foreground">Créé {formatRelative(p.created_at)}</div>
                        </div>
                        <div onClick={(e) => e.stopPropagation()}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100"
                                aria-label="Actions"
                              >
                                <DotsThreeIcon weight="bold" className="h-4 w-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => setRenameTarget(p)}>
                                <PencilSimpleIcon className="h-4 w-4" /> Renommer
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem destructive onClick={() => setDeleteTarget(p)}>
                                <TrashIcon className="h-4 w-4" /> Supprimer
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>

                      {/* Les deux chiffres sur une feuille encadree plutot que
                          dans deux rectangles gris qui flottaient. */}
                      <dl className="mt-6 grid grid-cols-2 divide-x divide-border rounded-xl border border-border">
                        {[
                          { icon: RobotIcon, k: "Agents", v: c?.agents },
                          { icon: KanbanIcon, k: "Missions", v: c?.missions },
                        ].map((f) => (
                          <div key={f.k} className="px-3.5 py-3">
                            <dt className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
                              <f.icon weight="bold" className="h-3.5 w-3.5" /> {f.k}
                            </dt>
                            <dd className="mt-1 text-[20px] font-semibold leading-none tabular-nums tracking-[-0.02em]">
                              {f.v ?? "–"}
                            </dd>
                          </div>
                        ))}
                      </dl>

                      <div className="mt-5 flex items-center text-[13px] font-medium text-primary">
                        Ouvrir <ArrowRightIcon weight="bold" className="ml-1.5 h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                      </div>
                    </div>
                  );
                })}

                <button
                  onClick={newProject}
                  disabled={!ws}
                  className="group flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/[0.04] hover:text-foreground"
                >
                  <span className="grid h-11 w-11 place-items-center rounded-[14px] bg-muted text-muted-foreground transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                    <PlusIcon weight="bold" className="h-4 w-4" />
                  </span>
                  <span className="text-[14px] font-semibold tracking-[-0.01em]">Nouveau projet</span>
                  <span className="max-w-[24ch] text-center text-[12px] text-muted-foreground">
                    Ses agents, ses missions et ses outils, a part.
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </main>

      <PromptDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Nouveau projet"
        label="Nom du projet"
        placeholder="Mon produit"
        confirmText="Créer"
        onSubmit={async (name) => {
          if (!ws) return;
          const p = await createProject(ws.id, name);
          refresh();
          navigate(`/app/${ws.slug}/${p.slug}`);
        }}
      />

      <PromptDialog
        open={!!renameTarget}
        onOpenChange={(o) => !o && setRenameTarget(null)}
        title="Renommer le projet"
        label="Nouveau nom"
        initialValue={renameTarget?.name ?? ""}
        confirmText="Renommer"
        onSubmit={async (name) => {
          if (!renameTarget) return;
          await renameProject(renameTarget.id, name);
          refresh();
        }}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title="Supprimer le projet"
        description={`« ${deleteTarget?.name} » sera supprimé définitivement, avec ses agents et ses données.`}
        typeToConfirm={deleteTarget?.slug}
        confirmText="Supprimer le projet"
        onConfirm={async () => {
          if (!deleteTarget) return;
          await deleteProject(deleteTarget.id);
          refresh();
        }}
      />
    </div>
  );
}
