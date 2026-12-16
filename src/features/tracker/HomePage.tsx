import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowsClockwiseIcon, ArrowsOutSimpleIcon, CaretDownIcon, CheckIcon,
  FileTextIcon, GlobeSimpleIcon, HouseIcon, LinkSimpleIcon,
  PlusIcon, SlidersIcon, DotsThreeVerticalIcon,
  SquaresFourIcon, StackIcon, SuitcaseSimpleIcon,
  TrashIcon, WarningIcon, XIcon, ArrowSquareOutIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { useAssistant } from "@/lib/assistant-context";
import { supabase } from "@/lib/supabase";
import { useCurrentContext } from "@/hooks/useCurrentContext";
import { SwarmField, useDocumentTone } from "@/components/swarm/SwarmField";
import { HomeCockpit } from "@/features/service-dashboards/HomeCockpit";
import {
  InboxSidePanel, SIDE_PANEL_CLASS, inboxKey, useCollaboratorInbox, useInboxActions,
} from "@/features/service-dashboards/CollaboratorInbox";
import { RoomLauncher } from "@/features/service-dashboards/RoomLauncher";
import { useDashboardAgents } from "@/features/service-dashboards/ServiceDashboardTabs";
import { ProjectLogo } from "./LogoPicker";
import { StickyBoard } from "./StickyBoard";
import { IssueKey, PriorityIcon, StateIcon, formatDate, formatRelative } from "./pickers";
import { CountBadge, EmptyState, IconButton, Modal, PageHeader, SectionTitle, TextField } from "./ui";
import { TRACKER_ACTION_LABEL } from "./IssueMissions";
import {
  decideApproval, fetchAttentionQueue, type AttentionItem,
  HOME_WIDGETS, createQuickLink, deleteQuickLink, fetchHomeWidgets, fetchMyWork,
  fetchProjects, fetchQuickLinks, fetchRecentEntries, saveHomeWidgets,
  type HomeWidget, type MyWorkRow, type RecentEntry,
} from "./model";

/**
 * L'accueil du suivi de travail.
 *
 * Il répond à UNE question — « qu'est-ce que je fais maintenant » — et pas à
 * « quel est l'état du service », qui est le rôle des Analytics.
 *
 * Sa composition est PERSONNELLE (migration 0226) : chacun garde les blocs qui
 * lui servent. C'est le contraire des liens rapides, qui appartiennent à
 * l'équipe. Confondre les deux donnerait soit des liens que chacun doit
 * recréer, soit un accueil que le dernier qui l'a réorganisé impose à tous.
 *
 * Le rythme vertical est large — 4 rem entre les sections. Sur une page qu'on
 * ouvre pour se réorienter, l'air est ce qui permet de balayer ; une grille
 * dense obligerait à lire pour trouver.
 */
export function TrackerHomePage({
  dashboardId, workspaceId, onOpenProject, onOpenIssue,
}: {
  dashboardId: string;
  workspaceId: string | null;
  onOpenProject: (id: string) => void;
  onOpenIssue: (projectId: string, issueId: string) => void;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [managing, setManaging] = useState(false);

  const { data: widgets } = useQuery({
    queryKey: ["pj_home_widgets", dashboardId],
    queryFn: () => fetchHomeWidgets(dashboardId),
  });

  const shown = widgets ?? [];
  const has = (w: HomeWidget) => shown.includes(w);

  // Le panneau de droite : un item de « Vous attend » ou d'« En attente de
  // vous », ouvert en entier sans quitter l'accueil.
  const inbox = useCollaboratorInbox(dashboardId).data ?? [];
  const inboxActions = useInboxActions(dashboardId);
  const [openInbox, setOpenInbox] = useState<string | null>(null);
  const [openAttention, setOpenAttention] = useState<AttentionItem | null>(null);
  const openedInbox = openInbox ? inbox.find((i) => inboxKey(i) === openInbox) ?? null : null;
  const closePanel = () => { setOpenInbox(null); setOpenAttention(null); inboxActions.setViewing(null); };

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "Escape") closePanel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="relative flex h-full min-h-0">
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHeader
        className="border-b-0 px-3"
        icon={<HouseIcon className="h-4 w-4" />}
        title="Accueil"
        actions={
          <Button
            size="sm" variant="outline" className="h-8 gap-1.5 text-12"
            onClick={() => setManaging(true)}
          >
            <SlidersIcon className="h-4 w-4" /> Gérer les widgets
          </Button>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-10">
        <div className="w-full">
          <Greeting name={user?.email?.split("@")[0] ?? null} />

          {/* HORS des widgets, et au-dessus d'eux : ce n'est pas une préférence
              d'affichage mais une alerte. Un bloc qu'on peut masquer finit
              masqué, et ce qu'il signale — un agent arrêté faute de réponse —
              ne se voit alors plus nulle part. Il n'apparaît que s'il y a
              quelque chose à faire. */}
          <AttentionQueue
            dashboardId={dashboardId}
            openRef={openAttention?.ref_id ?? null}
            onOpen={(item) => { inboxActions.setViewing(null); setOpenInbox(null); setOpenAttention(item); }}
          />

          {/* Le cockpit du service : ce qui attend, qui travaille, ce qui est en alerte, ce qui a changé. */}
          <HomeCockpit
            dashboardId={dashboardId}
            openKey={openInbox}
            onOpenIssue={onOpenIssue}
            onOpenInbox={(item) => { inboxActions.setViewing(null); setOpenAttention(null); setOpenInbox(inboxKey(item)); }}
          />

          <div className="mt-2 flex flex-col">
            {has("ai") && <div className="py-4"><AskTeam dashboardId={dashboardId} workspaceId={workspaceId} /></div>}
            {has("quicklinks") && (
              <div className="py-4">
                <QuickLinks dashboardId={dashboardId} workspaceId={workspaceId} />
              </div>
            )}
            {has("recents") && (
              <div className="py-4">
                <Recents
                  dashboardId={dashboardId}
                  onOpenProject={onOpenProject}
                  onOpenIssue={onOpenIssue}
                />
              </div>
            )}
            {has("my_work") && (
              <div className="py-4">
                <MyWork dashboardId={dashboardId} onOpenIssue={onOpenIssue} />
              </div>
            )}
            {has("stickies") && workspaceId && (
              <div className="py-4">
                <section>
                  <HomeSectionTitle hint="visibles de vous seul">Vos notes</HomeSectionTitle>
                  <StickyBoard dashboardId={dashboardId} workspaceId={workspaceId} />
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>

      {openAttention && !openedInbox ? (
        <AttentionPanel
          dashboardId={dashboardId}
          item={openAttention}
          onClose={closePanel}
          onOpenIssue={onOpenIssue}
        />
      ) : (
        <InboxSidePanel actions={inboxActions} item={openedInbox} onClose={closePanel} />
      )}

      {managing && workspaceId && user && (
        <ManageWidgetsDialog
          current={shown}
          onClose={() => setManaging(false)}
          onSave={async (next) => {
            await saveHomeWidgets({ workspaceId, dashboardId, userId: user.id, widgets: next });
            qc.invalidateQueries({ queryKey: ["pj_home_widgets", dashboardId] });
          }}
        />
      )}
    </div>
  );
}

/**
 * L'en-tête d'un bloc de l'accueil.
 *
 * Il est en gris TERTIAIRE et non en noir : sur une page faite de cinq blocs
 * empilés, des titres pleinement contrastés se disputent l'attention avec leur
 * propre contenu. Ici le titre sert de repère, pas de message.
 */
function HomeSectionTitle({
  children, hint, action, className,
}: { children: React.ReactNode; hint?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-4 flex items-center justify-between gap-2", className)}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-14 font-semibold text-tertiary">{children}</span>
        {hint && <span className="text-11 text-placeholder">{hint}</span>}
      </div>
      {action}
    </div>
  );
}

/**
 * La salutation, centrée et en gros corps.
 *
 * Elle donne l'heure ET le jour parce que l'accueil sert de point de reprise :
 * savoir qu'on est vendredi 20 h change ce qu'on décide de commencer. Le
 * pictogramme suit le moment de la journée — c'est un repère périphérique,
 * on le lit sans le regarder.
 */
/**
 * Ce qui attend une décision humaine, dans tout le service.
 *
 * Le seul endroit où l'on voit d'un coup d'œil que la machine est arrêtée faute
 * de nous. Chaque ligne se traite sur place quand c'est possible — autoriser ou
 * refuser — et s'ouvre sinon : un item mis en pause demande qu'on relise son
 * brief, ce qui ne se fait pas depuis une liste.
 */
function AttentionQueue({
  dashboardId, openRef, onOpen,
}: {
  dashboardId: string;
  openRef: string | null;
  onOpen: (item: AttentionItem) => void;
}) {
  const { data } = useQuery({
    queryKey: ["pj_attention_queue", dashboardId],
    queryFn: () => fetchAttentionQueue(dashboardId),
    // Une demande naît pendant un run : relue chaque minute tant que la page
    // est ouverte, ce qui suffit, la cloche prévient plus vite pour qui n'y
    // est pas.
    refetchInterval: 60_000,
  });

  // Les autorisations sont dans « Vous attend » (la boîte À valider), où elles
  // se tranchent depuis la carte : ici, seulement les missions en pause, pour
  // ne pas montrer deux fois la même demande sous deux compteurs.
  const items = (data ?? []).filter((i) => i.kind !== "approval");
  if (!items.length) return null;

  return (
    <section className="pb-6">
      <HomeSectionTitle className="mb-2.5" hint={`${items.length} à reprendre`}>Missions en pause</HomeSectionTitle>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-2">
        {items.map((item) => (
          <li key={`${item.kind}-${item.ref_id}`}>
            <button
              type="button"
              onClick={() => onOpen(item)}
              className={cn(
                "flex h-full w-full flex-col rounded-md border bg-card p-3 text-left transition-colors hover:border-foreground/20",
                openRef === item.ref_id ? "border-primary/60" : "border-border/70",
              )}
            >
              <div className="flex w-full items-center gap-2">
                <AttentionBadge kind={item.kind} />
                <span className="ml-auto shrink-0 text-11 text-muted-foreground">{formatRelative(item.since)}</span>
              </div>
              <p className="mt-2 line-clamp-2 text-13 font-medium leading-snug">{attentionTitle(item)}</p>
              <p className="mt-1 line-clamp-2 text-12 text-muted-foreground">{attentionSub(item)}</p>
              <span className="mt-auto pt-3 font-mono text-11 text-muted-foreground">{item.issue_ref}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function attentionTitle(item: AttentionItem) {
  const who = item.agent_name ?? "Un agent";
  return item.kind === "approval"
    ? `${who} veut ${TRACKER_ACTION_LABEL[item.detail ?? ""] ?? item.detail ?? "agir"}`
    : `${who} est en pause après trois échecs`;
}

function attentionSub(item: AttentionItem) {
  const extra = item.kind === "approval" ? item.reason : item.detail;
  return extra ? `${item.issue_name} · ${extra}` : item.issue_name;
}

function AttentionBadge({ kind }: { kind: AttentionItem["kind"] }) {
  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-11 font-medium",
      kind === "approval" ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-red-500/10 text-red-700 dark:text-red-400",
    )}>
      <WarningIcon weight="fill" className="h-3 w-3" /> {kind === "approval" ? "Autorisation" : "En pause"}
    </span>
  );
}

/**
 * Un item d'« En attente de vous » en entier : la dernière erreur ou le motif
 * se lisent sans troncature. Une autorisation se traite ici ; un item en pause
 * demande qu'on relise son brief, ce qui se fait sur sa fiche.
 */
function AttentionPanel({
  dashboardId, item, onClose, onOpenIssue,
}: {
  dashboardId: string;
  item: AttentionItem;
  onClose: () => void;
  onOpenIssue: (projectId: string, issueId: string) => void;
}) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const extra = item.kind === "approval" ? item.reason : item.detail;

  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    try {
      await decideApproval(item.ref_id, decision);
      qc.invalidateQueries({ queryKey: ["pj_attention_queue", dashboardId] });
      qc.invalidateQueries({ queryKey: ["pj_issue_approvals", item.issue_id] });
      onClose();
    } finally {
      setBusy(false);
    }
  };
  const openIssue = () => onOpenIssue(item.pj_project_id, item.issue_id);

  return (
    <aside className={SIDE_PANEL_CLASS}>
      <div className="flex h-header shrink-0 items-center gap-2 border-b border-border px-4">
        <AttentionBadge kind={item.kind} />
        <span className="text-11 text-muted-foreground">{formatRelative(item.since)}</span>
        <button
          type="button" onClick={onClose} title="Fermer (Échap)"
          className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <XIcon className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <h3 className="text-15 font-medium leading-snug">{attentionTitle(item)}</h3>
        <button type="button" onClick={openIssue} className="mt-2 inline-flex items-center gap-1.5 text-left text-12 text-muted-foreground hover:text-foreground hover:underline">
          <span className="font-mono">{item.issue_ref}</span> {item.issue_name} <ArrowSquareOutIcon className="h-3 w-3 shrink-0" />
        </button>
        {extra && (
          <div className="mt-4">
            <p className="mb-1.5 text-11 font-medium uppercase tracking-wide text-muted-foreground">
              {item.kind === "approval" ? "Motif" : "Dernière erreur"}
            </p>
            <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/60 p-2.5 text-[11.5px] leading-relaxed">{extra}</pre>
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-border px-4 py-3">
        {item.kind === "approval" ? (
          <>
            <Button size="sm" className="h-8 text-12" disabled={busy} onClick={() => void decide("approve")}>
              <CheckIcon className="mr-1 h-3.5 w-3.5" /> {busy ? "…" : "Autoriser"}
            </Button>
            <Button size="sm" variant="ghost" className="h-8 text-12" disabled={busy} onClick={() => void decide("reject")}>
              <XIcon className="mr-1 h-3.5 w-3.5" /> Refuser
            </Button>
          </>
        ) : (
          <Button size="sm" className="h-8 text-12" onClick={openIssue}>Revoir le brief</Button>
        )}
      </div>
    </aside>
  );
}

function Greeting({ name }: { name: string | null }) {
  const now = new Date();
  const hour = now.getHours();
  const tone = useDocumentTone();

  // Trois moments seulement, coupés à midi et 18 h, comme dans Plane : un
  // « bonne nuit » à 3 h du matin s'adresse à quelqu'un qui travaille, et lui
  // souhaiter de dormir tombe à côté.
  const label = hour < 12 ? "Bonjour" : hour < 18 ? "Bon après-midi" : "Bonsoir";

  const weekDay = now.toLocaleDateString("fr-FR", { weekday: "long" });
  const date = now.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const time = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", hour12: false });

  // Le bandeau du registre Swarm (10/12/2026) : les particules du site
  // passent dans la moitié droite, le salut se lit à gauche.
  return (
    <div className="relative mb-6 mt-3 min-h-[170px] overflow-hidden rounded-[22px] border border-border bg-card px-7 pb-7 pt-9">
      <SwarmField
        tone={tone}
        density={0.0042}
        maxCount={3500}
        style={{ maskImage: "linear-gradient(to left, black 25%, transparent 70%)", WebkitMaskImage: "linear-gradient(to left, black 25%, transparent 70%)" }}
      />
      <div className="relative">
        <p className="font-mono text-12 text-muted-foreground">
          <span className="capitalize">{weekDay}</span>, {date} · {time}
        </p>
        <h2 className="mt-3 text-[40px] font-medium leading-[1.02] tracking-[-0.035em]">
          {label}
          {name ? "," : ""}
          {name && <span className="sd-swarm-text ml-2">{name}</span>}
        </h2>
      </div>
    </div>
  );
}

/**
 * Le composeur d'accueil : on écrit, et la conversation existe.
 *
 * C'est le MÊME moteur que l'ancienne page d'accueil du tableau, extrait dans
 * `RoomLauncher` plutôt que recopié : écrire crée une room, y ajoute les
 * agents mentionnés, envoie le message, puis ouvre la room.
 *
 * Ce bloc envoyait auparavant vers le panneau de l'assistant, avec son
 * sélecteur de périmètre et son choix « demander / agir ». La différence n'est
 * pas cosmétique : l'assistant répond dans un fil latéral qui n'appartient à
 * personne, alors qu'une room est un objet du service — elle a des
 * participants, elle garde son historique, les agents y travaillent avec leurs
 * outils, et on peut y revenir. Pour une page d'accueil d'équipe, c'est le bon
 * réceptacle ; l'assistant reste à un clic, pour ce qui n'a pas vocation à
 * laisser de trace.
 */
function AskTeam({
  dashboardId, workspaceId,
}: { dashboardId: string; workspaceId: string | null }) {
  const assistant = useAssistant();
  const { projectId } = useCurrentContext();
  const { data: agents } = useDashboardAgents(dashboardId);
  const { data: dashboards } = useQuery({
    queryKey: ["service_dashboards_name", dashboardId],
    queryFn: async () => {
      const { data } = await supabase
        .from("service_dashboards").select("name").eq("id", dashboardId).maybeSingle();
      return (data as { name?: string } | null)?.name ?? "Service";
    },
  });

  // Sans espace ni projet courant, la création de room n'a pas de quoi
  // s'ancrer. On se tait plutôt que d'offrir un champ qui échouera à l'envoi.
  if (!workspaceId || !projectId) return null;

  return (
    <section>
      <HomeSectionTitle
        className="mb-2"
        action={
          assistant.available ? (
            <IconButton title="Ouvrir l'assistant" onClick={() => assistant.setOpen(true)}>
              <ArrowsOutSimpleIcon className="h-4 w-4" />
            </IconButton>
          ) : undefined
        }
      >
        Demander à votre équipe
      </HomeSectionTitle>

      <RoomLauncher
        dashboardId={dashboardId}
        dashboardName={dashboards ?? "Service"}
        workspaceId={workspaceId}
        projectId={projectId}
        agents={agents ?? []}
        placeholder="Décrivez ce qu'il y a à faire, ou mentionnez un agent avec @…"
        hint="Mentionnez un agent avec @ pour qu'il rejoigne la conversation. Une nouvelle discussion est créée."
      />
    </section>
  );
}

/**
 * La tuile d'icône des cartes et des lignes : 32 px, coin court, fond sourd.
 * Elle donne un point d'ancrage constant à gauche, ce qui laisse les titres
 * s'aligner même quand leurs icônes n'ont pas la même largeur.
 */
function IconTile({ children }: { children: React.ReactNode }) {
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded bg-muted text-tertiary">
      {children}
    </span>
  );
}

function QuickLinks({
  dashboardId, workspaceId,
}: { dashboardId: string; workspaceId: string | null }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);

  const { data: links } = useQuery({
    queryKey: ["pj_quick_links", dashboardId],
    queryFn: () => fetchQuickLinks(dashboardId),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["pj_quick_links", dashboardId] });

  return (
    <section>
      <HomeSectionTitle
        hint="partagés par l'équipe"
        action={
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="my-auto flex shrink-0 items-center gap-1 text-13 font-medium text-primary"
          >
            <PlusIcon className="h-4 w-4" /> Ajouter un lien
          </button>
        }
      >
        Liens rapides
      </HomeSectionTitle>

      {!links?.length ? (
        <p className="rounded-lg border border-dashed border-border/70 px-3 py-5 text-center text-12 text-tertiary">
          Les adresses que l&apos;équipe rouvre tous les jours : doc, tableau d&apos;astreinte, changelog.
        </p>
      ) : (
        // Des cartes de largeur FIXE qui reviennent à la ligne, et non une
        // grille : une grille étirerait deux liens sur toute la largeur de la
        // page, ce qui les ferait passer pour des sections entières.
        <div className="flex flex-wrap gap-2">
          {links.map((l) => (
            <div
              key={l.id}
              className="group relative flex h-[56px] w-[230px] items-center gap-4 rounded-md border-[0.5px] border-border bg-card px-4 transition-colors hover:border-border"
            >
              <a href={l.url} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-4">
                <IconTile><GlobeSimpleIcon className="h-4 w-4" /></IconTile>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-13 font-medium">{l.title}</span>
                  <span className="block truncate text-11 font-medium text-placeholder">
                    {formatRelative(l.created_at)}
                  </span>
                </span>
              </a>
              {/* Un menu et non une corbeille nue : copier l'adresse est le
                  geste le plus fréquent sur un lien, et il n'avait aucune
                  place quand le seul bouton visible supprimait. */}
              <div className="absolute right-1 top-1/2 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 data-[state=open]:opacity-100">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                      <DotsThreeVerticalIcon className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => navigator.clipboard?.writeText(l.url)}>
                      Copier l&apos;adresse
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => window.open(l.url, "_blank", "noreferrer")}>
                      Ouvrir dans un onglet
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-red-600"
                      onClick={async () => { await deleteQuickLink(l.id); refresh(); }}
                    >
                      Supprimer
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          ))}
        </div>
      )}

      {adding && workspaceId && (
        <QuickLinkDialog
          workspaceId={workspaceId} dashboardId={dashboardId} userId={user?.id ?? null}
          onClose={() => setAdding(false)} onSaved={refresh}
        />
      )}
    </section>
  );
}

/** L'hôte d'une URL, ou l'URL brute si elle est invalide — l'affichage ne doit
 *  pas casser sur une saisie douteuse. */
function safeHost(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

function QuickLinkDialog({
  workspaceId, dashboardId, userId, onClose, onSaved,
}: {
  workspaceId: string; dashboardId: string; userId: string | null;
  onClose: () => void; onSaved: () => void;
}) {
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    try {
      new URL(url.trim());
    } catch {
      setError("URL invalide.");
      return;
    }
    await createQuickLink({
      workspaceId, dashboardId,
      title: title.trim() || safeHost(url.trim()),
      url: url.trim(), createdBy: userId,
    });
    onSaved();
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={"Nouveau lien rapide"}
      size="md"
      footer={<>
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
            <Button onClick={submit} disabled={!url.trim()}>Ajouter</Button>
        </>}
    >
        <TextField autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        <TextField value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nom (facultatif)" />
        {error && <p className="text-12 text-red-600">{error}</p>}
        </Modal>
  );
}

const RECENT_ICONS = {
  project: SuitcaseSimpleIcon,
  issue: SquaresFourIcon,
  cycle: ArrowsClockwiseIcon,
  module: StackIcon,
  page: FileTextIcon,
  initiative: LinkSimpleIcon,
} as const;

const RECENT_FILTERS: { key: string; label: string }[] = [
  { key: "all", label: "Tout" },
  { key: "issue", label: "Tâches" },
  { key: "project", label: "Projets" },
  { key: "page", label: "Pages" },
];

function Recents({
  dashboardId, onOpenProject, onOpenIssue,
}: {
  dashboardId: string;
  onOpenProject: (id: string) => void;
  onOpenIssue: (projectId: string, issueId: string) => void;
}) {
  const [filter, setFilter] = useState("all");

  const { data: entries } = useQuery({
    queryKey: ["pj_recent_entries", dashboardId],
    queryFn: () => fetchRecentEntries(dashboardId, 20),
  });

  const rows = (entries ?? []).filter((v) => filter === "all" || v.entity_type === filter);

  return (
    <section>
      <HomeSectionTitle
        action={
          <Popover>
            <PopoverTrigger asChild>
              <button className="flex shrink-0 items-center gap-1 rounded border border-border px-2 py-1 text-13 font-medium text-secondary hover:bg-muted hover:text-foreground">
                {RECENT_FILTERS.find((f) => f.key === filter)?.label}
                <CaretDownIcon className="my-auto h-3 w-3 text-tertiary" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-40 p-1" align="end">
              {RECENT_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-12",
                    filter === f.key ? "bg-muted font-medium" : "hover:bg-muted",
                  )}
                >
                  {filter === f.key ? <CheckIcon className="h-3 w-3" /> : <span className="w-3" />}
                  {f.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        }
      >
        Récents
      </HomeSectionTitle>

      {!rows.length ? (
        <EmptyState
          icon={<ArrowsClockwiseIcon className="h-5 w-5" />}
          title="Rien encore"
          hint="Ce que vous ouvrirez apparaîtra ici, du plus récent au plus ancien."
          compact
          className="border-dashed"
        />
      ) : (
        <ul className="space-y-0.5">
          {rows.map((v) => (
            <RecentRow
              key={`${v.entity_type}-${v.entity_id}`}
              entry={v}
              onOpen={() => {
                if (v.entity_type === "project") onOpenProject(v.entity_id);
                // Un work item se rouvre dans SON projet : c'est le seul
                // endroit où sa fiche a un board derrière elle.
                else if (v.entity_type === "issue" && v.project_id) {
                  onOpenIssue(v.project_id, v.entity_id);
                } else if (v.project_id) onOpenProject(v.project_id);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * Une ligne de récent.
 *
 * Elle porte la même signalétique qu'ailleurs — icône du type, référence
 * PROJET-numéro, état, priorité — parce qu'un récent n'est pas une catégorie
 * d'objet à part : c'est le même work item, vu par la porte de derrière. Lui
 * inventer une présentation propre obligerait à réapprendre à le lire.
 */
function RecentRow({ entry, onOpen }: { entry: RecentEntry; onOpen: () => void }) {
  const Icon = RECENT_ICONS[entry.entity_type];
  const isProject = entry.entity_type === "project";

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-3 text-left transition-colors hover:bg-muted/50"
      >
        <IconTile>
          {isProject && entry.logo_props
            ? <ProjectLogo logo={entry.logo_props} fallback={entry.identifier ?? "?"} size={16} />
            : <Icon className="h-4 w-4" />}
        </IconTile>

        {entry.identifier && (
          <span className="shrink-0 whitespace-nowrap text-13 font-medium text-placeholder">
            {entry.identifier}
            {entry.sequence_id != null && `-${entry.sequence_id}`}
          </span>
        )}

        {/* Le titre ne prend PAS toute la place : le temps le suit
            immédiatement, comme une légende. Repoussé à droite, il se lirait
            comme une colonne à comparer d'une ligne à l'autre, alors qu'il ne
            sert qu'à situer l'item qu'on est en train de lire. */}
        <span className="min-w-0 truncate text-13 font-medium">{entry.title}</span>

        <span className="shrink-0 text-11 font-medium text-placeholder">
          {formatRelative(entry.visited_at)}
        </span>

        <span className="flex-1" />

        {/* L'état et la priorité ferment la ligne, à droite : ce sont les deux
            colonnes qu'on balaie verticalement pour repérer ce qui bloque. */}
        <span className="flex shrink-0 items-center gap-4">
          {entry.state_group && (
            <StateIcon group={entry.state_group} color={entry.state_color ?? undefined} />
          )}
          {entry.priority && entry.priority !== "none" && (
            <PriorityIcon priority={entry.priority} />
          )}
        </span>
      </button>
    </li>
  );
}

function MyWork({
  dashboardId, onOpenIssue,
}: { dashboardId: string; onOpenIssue: (projectId: string, issueId: string) => void }) {
  const { data: rows } = useQuery({
    queryKey: ["pj_my_work", dashboardId],
    queryFn: () => fetchMyWork(dashboardId),
  });

  const today = new Date().toISOString().slice(0, 10);
  const open = (rows ?? []).filter((r) => r.state_group !== "completed" && r.state_group !== "cancelled");
  const late = open.filter((r) => r.target_date && r.target_date.slice(0, 10) < today);

  return (
    <section>
      <HomeSectionTitle action={<CountBadge n={open.length} />}>
        Votre travail
        {late.length > 0 && (
          <span className="ml-2 inline-flex items-center gap-1 inline-flex h-5 items-center rounded-full bg-amber-500/15 px-2 text-11 font-medium leading-none font-medium text-amber-600">
            <WarningIcon className="h-3 w-3" /> {late.length} en retard
          </span>
        )}
      </HomeSectionTitle>

      {!open.length ? (
        <EmptyState
          icon={<CheckIcon className="h-5 w-5" />}
          title="Rien ne vous est assigné"
          hint="Les tâches dont vous êtes responsable apparaîtront ici, les retards en premier."
          compact
          className="border-dashed"
        />
      ) : (
        <ul className="space-y-0.5">
          {open.slice(0, 8).map((r) => (
            <MyWorkRowView key={r.issue_id} row={r} today={today} onOpen={onOpenIssue} />
          ))}
        </ul>
      )}
    </section>
  );
}

function MyWorkRowView({
  row, today, onOpen,
}: {
  row: MyWorkRow; today: string;
  onOpen: (projectId: string, issueId: string) => void;
}) {
  const late = row.target_date && !row.completed_at && row.target_date.slice(0, 10) < today;
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(row.pj_project_id, row.issue_id)}
        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted/50"
      >
        {row.state_group && <StateIcon group={row.state_group} color={row.state_color ?? undefined} />}
        <IssueKey identifier={row.identifier} sequenceId={row.sequence_id} />
        <span className="min-w-0 flex-1 truncate text-13 font-medium">{row.name}</span>
        <span className="shrink-0 text-11 text-muted-foreground">{row.project_name}</span>
        <PriorityIcon priority={row.priority} />
        {row.target_date && (
          <span className={cn("shrink-0 text-11", late ? "text-red-600" : "text-muted-foreground")}>
            {formatDate(row.target_date)}
          </span>
        )}
      </button>
    </li>
  );
}

function ManageWidgetsDialog({
  current, onClose, onSave,
}: {
  current: HomeWidget[];
  onClose: () => void;
  onSave: (widgets: HomeWidget[]) => Promise<void>;
}) {
  const [picked, setPicked] = useState<HomeWidget[]>(current);

  // L'ordre de `picked` porte l'ordre d'affichage : cocher ajoute EN FIN de
  // liste, ce qui laisse le bloc qu'on vient d'activer là où on l'attend — en
  // bas — plutôt qu'inséré au milieu de l'accueil.
  const toggle = (w: HomeWidget) =>
    setPicked((prev) => (prev.includes(w) ? prev.filter((x) => x !== w) : [...prev, w]));

  return (
    <Modal
      open
      onClose={onClose}
      title={"Widgets de l&apos;accueil"}
      size="md"
      footer={<>
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button onClick={async () => { await onSave(picked); onClose(); }}>Enregistrer</Button>
        </>}
    >
        <p className="text-11 text-muted-foreground">
          Cette composition n&apos;appartient qu&apos;à vous : elle ne change rien pour le reste de l&apos;équipe.
        </p>
        <div className="space-y-1">
          {HOME_WIDGETS.map((w) => {
            const on = picked.includes(w.key);
            return (
              <button
                key={w.key}
                type="button"
                onClick={() => toggle(w.key)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors",
                  on ? "border-primary/50 bg-primary/5" : "border-border hover:bg-muted",
                )}
              >
                <span className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                  on ? "border-primary bg-primary text-primary-foreground" : "border-border",
                )}>
                  {on && <CheckIcon className="h-3 w-3" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-13">{w.label}</span>
                  <span className="block text-11 text-muted-foreground">{w.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
    </Modal>
  );
}
