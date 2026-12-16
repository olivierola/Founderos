/**
 * Le studio : la page qui crée un workflow, un outil ou un set d'outils (26/11/2026).
 *
 * Deux façons de s'y prendre, deux onglets :
 *
 *   « Avec l'IA »  on écrit ce qu'on veut en une phrase, et un agent le
 *                  construit. Dessous, des modèles tout prêts — c'est de loin
 *                  le chemin le plus court quand on sait dire ce qu'on veut.
 *   « Composer »   on l'assemble soi-même, bloc à bloc, avec l'agent dans une
 *                  colonne à gauche : il répond pendant qu'on construit,
 *                  plutôt que de construire à notre place.
 *
 * Le fond de la page est commun aux trois ateliers ; ce qui s'y écrit vient de
 * kits.ts. L'assemblage, lui, est propre à chacun : un déclencheur pour un
 * workflow, des opérations pour un outil, des ressources pour un set.
 */
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  SparkleIcon, SquaresFourIcon, ArrowUpIcon,
  PlusIcon, ArrowRightIcon, LightningIcon, CircleNotchIcon,
  FlowArrowIcon, WrenchIcon, StackIcon, FileCodeIcon, BookOpenIcon, PencilSimpleIcon,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { useAssistant } from "@/lib/assistant-context";
import { useToast } from "@/components/ToastProvider";
import { createWorkflow } from "@/features/workflows/model";
import { TRIGGER_MODES } from "@/features/workflows/TriggerSettings";
import { createPool } from "@/features/resource-pools/model";
import { STUDIO_KITS, type StudioKind, type StudioKit, type StudioTemplate } from "./kits";

export type StudioMode = "ia" | "compose";

interface StudioProps {
  kind: StudioKind;
  dashboardId: string;
  workspaceId: string | null;
  projectId: string | null;
  /** L'adresse du tableau : …/service/:id */
  base: string;
  mode: StudioMode;
  onMode: (m: StudioMode) => void;
}

export function CreationStudio(props: StudioProps) {
  const kit = STUDIO_KITS[props.kind];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ModeTabs mode={props.mode} onMode={props.onMode} kit={kit} />
      {props.mode === "ia" ? <AiView {...props} /> : <ComposeView {...props} />}
    </div>
  );
}

/** Les deux chemins, en tête de page. */
function ModeTabs({ mode, onMode, kit }: { mode: StudioMode; onMode: (m: StudioMode) => void; kit: StudioKit }) {
  const tabs = [
    { id: "ia" as const, label: "Avec l'IA", icon: SparkleIcon, hint: `Décrivez ${kit.the}, un agent ${kit.it} construit` },
    { id: "compose" as const, label: "Composer", icon: SquaresFourIcon, hint: `Assemblez-${kit.it} vous-même, l'agent vous assiste` },
  ];
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border px-5 pt-3 md:px-6">
      {tabs.map((t) => (
        <button
          key={t.id} type="button" onClick={() => onMode(t.id)} title={t.hint}
          className={cn(
            "-mb-px flex items-center gap-1.5 border-b-2 px-3 pb-2.5 text-[14px] transition-colors",
            mode === t.id
              ? "border-primary font-medium text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <t.icon weight={mode === t.id ? "duotone" : "regular"} className="h-4 w-4" />
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ── Avec l'IA ────────────────────────────────────────────────────────────────

function AiView({ kind, dashboardId, workspaceId, projectId, base, onMode }: StudioProps) {
  const kit = STUDIO_KITS[kind];
  const [text, setText] = useState("");
  const [category, setCategory] = useState(kit.categories[0]);
  const create = useCreate({ kind, dashboardId, workspaceId, projectId, base });

  const shown = useMemo(
    () => (category === kit.categories[0] ? kit.templates : kit.templates.filter((t) => t.category === category)),
    [category, kit],
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[920px] px-6 pb-20 pt-14">
        <h1 className="studio-display text-center text-[38px] leading-[1.12]">{kit.title}</h1>
        <p className="mx-auto mt-3 max-w-[62ch] text-center text-[15.5px] leading-relaxed text-muted-foreground">
          {kit.subtitle}
        </p>

        <Composer
          value={text} onChange={setText} placeholder={kit.placeholder}
          busy={create.busy}
          onSubmit={() => void create.fromPrompt(text)}
        />

        <div className="mt-7 flex items-center gap-4">
          <span className="h-px flex-1 bg-border" />
          <span className="text-[13px] text-muted-foreground">ou</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <div className="mt-6 flex justify-center">
          <Button variant="outline" className="rounded-lg px-4" onClick={() => onMode("compose")}>
            <PlusIcon className="mr-1.5 h-4 w-4" /> {kit.scratch}
          </Button>
        </div>

        <section className="mt-14">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="mr-2 text-[17px] font-medium tracking-tight">Commencer avec un modèle</h2>
            {kit.categories.map((c) => (
              <button
                key={c} type="button" onClick={() => setCategory(c)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[13px] transition-colors",
                  c === category ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="mt-5 grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr))]">
            {shown.map((t) => (
              <TemplateCard key={t.key} template={t} busy={create.busy} onPick={() => void create.fromTemplate(t)} />
            ))}
          </div>
          {!shown.length && (
            <p className="mt-6 text-[13px] text-muted-foreground">Aucun modèle dans ce rayon pour l'instant.</p>
          )}
        </section>
      </div>
    </div>
  );
}

/** Le champ de description : un contour dégradé, et sous le texte le routage
 *  du modèle puis le bouton d'envoi. */
function Composer({ value, onChange, placeholder, busy, onSubmit, compact }: {
  value: string; onChange: (v: string) => void; placeholder: string;
  busy?: boolean; onSubmit: () => void; compact?: boolean;
}) {
  return (
    <div className={cn("studio-ring mt-8 shadow-sm", compact && "mt-4")}>
      <div className="p-3.5">
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={compact ? 2 : 3}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(); }
          }}
          className={cn(
            "w-full resize-none bg-transparent text-[15px] leading-relaxed text-foreground outline-none placeholder:text-[hsl(var(--text-placeholder))]",
            compact && "text-[14px]",
          )}
        />
        {/* La planche de référence aligne ici un trombone, un « @ » et un micro :
            ils ne feraient rien chez nous, et un bouton qui ne fait rien est
            pire qu'un bouton absent. Restent le routage — qui est bien
            automatique — et l'envoi. */}
        <div className="mt-3 flex items-center gap-1">
          <span
            title="Le modèle est choisi automatiquement selon la demande (routes par palier)."
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-muted-foreground"
          >
            <SparkleIcon className="h-4 w-4" /> Modèle automatique
          </span>
          <span className="flex-1" />
          <span className="mr-1 hidden text-[12px] text-muted-foreground sm:inline">Ctrl + Entrée</span>
          <button
            type="button"
            onClick={onSubmit}
            disabled={busy || !value.trim()}
            aria-label="Envoyer"
            className="ml-1 flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity disabled:bg-muted disabled:text-muted-foreground"
          >
            {busy ? <CircleNotchIcon className="h-4 w-4 animate-spin" /> : <ArrowUpIcon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}

function TemplateCard({ template, busy, onPick }: { template: StudioTemplate; busy: boolean; onPick: () => void }) {
  return (
    <button
      type="button" onClick={onPick} disabled={busy}
      className="group flex h-full flex-col rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent/40 disabled:opacity-60"
    >
      <span className="text-[15px] font-medium text-foreground">{template.name}</span>
      <span className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">{template.text}</span>
      <span className="mt-4 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
        {template.category}
        <span className="flex-1" />
        <ArrowRightIcon className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" />
      </span>
    </button>
  );
}

// ── Composer soi-même ────────────────────────────────────────────────────────

function ComposeView(props: StudioProps) {
  const kit = STUDIO_KITS[props.kind];
  const create = useCreate(props);
  const [name, setName] = useState("");
  // Un set appartient au service, ou à tout le projet : le choix se fait à la
  // création, parce qu'il décide des ressources qu'on peut y mettre.
  const [scope, setScope] = useState<"service" | "project">("service");

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)]">
      <AgentColumn kit={kit} busy={create.busy} onAsk={(t) => void create.fromPrompt(t)} />
      <div className="studio-canvas relative hidden min-h-0 lg:block">
        <div className="absolute inset-0 overflow-y-auto p-8">
          <div className="mx-auto max-w-[520px]">
            <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <label className="text-[12px] font-medium uppercase tracking-wide text-muted-foreground">
                Nom {kit.of}
              </label>
              <Input
                value={name} onChange={(e) => setName(e.target.value)}
                placeholder={kit.fresh}
                className="mt-1.5"
              />
              {props.kind === "pool" && (
                <div className="mt-4">
                  <span className="text-[12px] font-medium uppercase tracking-wide text-muted-foreground">Portée</span>
                  <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
                    {([
                      { id: "service" as const, label: "Ce service", hint: "Seuls ses agents le reçoivent." },
                      { id: "project" as const, label: "Tout le projet", hint: "Ressources partagées uniquement." },
                    ]).map((o) => (
                      <button
                        key={o.id} type="button" onClick={() => setScope(o.id)}
                        className={cn(
                          "rounded-lg border p-2.5 text-left transition-colors",
                          scope === o.id ? "border-primary/60 bg-primary/5" : "border-border hover:bg-accent/50",
                        )}
                      >
                        <span className="block text-[13.5px] font-medium">{o.label}</span>
                        <span className="block text-[12px] leading-snug text-muted-foreground">{o.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-6">
              {props.kind === "workflow" && (
                <TriggerStep busy={create.busy} onPick={(mode) => void create.blank(name, { triggerMode: mode })} />
              )}
              {props.kind === "tool" && (
                <PiecesStep
                  title="Première opération"
                  hint="Choisissez par où commencer : l'outil s'écrit opération par opération."
                  busy={create.busy}
                  pieces={[
                    { id: "openapi", label: "Importer une spécification OpenAPI", icon: FileCodeIcon },
                    { id: "template", label: "Partir d'un modèle du catalogue", icon: BookOpenIcon },
                    { id: "manual", label: "Écrire les opérations à la main", icon: PencilSimpleIcon },
                  ]}
                  onPick={(id) => void create.blank(name, { how: id })}
                />
              )}
              {props.kind === "pool" && (
                <PiecesStep
                  title="Ce que le set contient"
                  hint="Créez le set, puis glissez-y les ressources famille par famille."
                  busy={create.busy}
                  pieces={[
                    { id: "empty", label: "Un set vide, à remplir ensuite", icon: StackIcon },
                    { id: "apps", label: "Partir des applications connectées", icon: WrenchIcon },
                    { id: "agents", label: "Partir des agents et de leurs routines", icon: FlowArrowIcon },
                  ]}
                  onPick={(id) => void create.blank(name, { how: id, scope })}
                />
              )}
            </div>
          </div>
        </div>
      </div>
      {/* Sous `lg`, le canevas n'a plus de place : l'assemblage se fait en pleine
          largeur dans la colonne de gauche, sans la trame. */}
      <div className="border-t border-border p-6 lg:hidden">
        <Button className="w-full" disabled={create.busy} onClick={() => void create.blank(name, { scope })}>
          Créer {kit.the}
        </Button>
      </div>
    </div>
  );
}

/** La colonne de l'agent : il attend pendant qu'on assemble, et prend la main
 *  si on lui demande. */
function AgentColumn({ kit, busy, onAsk }: {
  kit: (typeof STUDIO_KITS)[StudioKind]; busy: boolean; onAsk: (text: string) => void;
}) {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const first = firstName(user?.user_metadata?.full_name as string | undefined, user?.email);

  return (
    <div className="flex min-h-0 flex-col border-border lg:border-r">
      <div className="flex shrink-0 items-center gap-2 px-5 pb-2 pt-4">
        <SparkleIcon weight="duotone" className="h-4 w-4 text-primary" />
        <span className="text-[14px] font-medium">Constructeur intelligent</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
        <h2 className="studio-display mt-8 text-[26px] leading-tight">Bonjour {first},</h2>
        <p className="mt-1.5 text-[14.5px] text-muted-foreground">{kit.builderLead}</p>

        <Composer
          compact
          value={text} onChange={setText}
          placeholder="Comment puis-je vous aider ?"
          busy={busy}
          onSubmit={() => { if (text.trim()) onAsk(text); }}
        />

        <p className="mt-6 text-[12.5px] font-medium uppercase tracking-wide text-muted-foreground">
          Suggestions
        </p>
        <ul className="mt-2 space-y-0.5">
          {kit.suggestions.map((s) => (
            <li key={s}>
              <button
                type="button" onClick={() => onAsk(s)} disabled={busy}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13.5px] text-foreground transition-colors hover:bg-accent disabled:opacity-60"
              >
                <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate">{s}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Le premier bloc d'un workflow : son déclencheur. Le choisir crée le
 *  workflow et ouvre l'éditeur sur ce déclencheur. */
function TriggerStep({ busy, onPick }: { busy: boolean; onPick: (mode: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/12 px-2 py-0.5 text-[12px] font-medium text-emerald-700 dark:text-emerald-400">
        <LightningIcon weight="fill" className="h-3.5 w-3.5" /> Déclencheur
      </span>
      {!open ? (
        <>
          <button
            type="button" onClick={() => setOpen(true)} disabled={busy}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border py-3 text-[15px] font-medium transition-colors hover:border-primary/50 hover:bg-accent/50 disabled:opacity-60"
          >
            <PlusIcon className="h-4 w-4" /> Sélectionnez un déclencheur
          </button>
          <p className="mt-2 text-center text-[13px] text-muted-foreground">
            Choisissez l'étape et elle apparaîtra ici.
          </p>
        </>
      ) : (
        <ul className="mt-3 space-y-1">
          {TRIGGER_MODES.map((m) => (
            <li key={m.id}>
              <button
                type="button" onClick={() => onPick(m.id)} disabled={busy}
                className="flex w-full items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 text-left transition-colors hover:border-primary/50 hover:bg-accent/50 disabled:opacity-60"
              >
                <m.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium">{m.label}</span>
                  <span className="block text-[12.5px] text-muted-foreground">{m.hint}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Le même premier pas, pour un outil ou un set : par où commencer. */
function PiecesStep({ title, hint, pieces, busy, onPick }: {
  title: string; hint: string; busy: boolean;
  pieces: Array<{ id: string; label: string; icon: typeof StackIcon }>;
  onPick: (id: string) => void;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <span className="text-[14px] font-medium">{title}</span>
      <p className="mt-1 text-[13px] text-muted-foreground">{hint}</p>
      <ul className="mt-3 space-y-1">
        {pieces.map((p) => (
          <li key={p.id}>
            <button
              type="button" onClick={() => onPick(p.id)} disabled={busy}
              className="flex w-full items-center gap-2.5 rounded-lg border border-border px-3 py-2.5 text-left text-[14px] transition-colors hover:border-primary/50 hover:bg-accent/50 disabled:opacity-60"
            >
              <p.icon className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0 truncate">{p.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Créer pour de vrai ───────────────────────────────────────────────────────

/**
 * Ce que « créer » veut dire dans chaque atelier. Rien n'est simulé : un
 * workflow part en base avec son déclencheur, un set aussi, un outil ouvre sa
 * fiche. La phrase écrite, elle, part à l'assistant qui la transforme — il a
 * les outils pour écrire dans le workflow ou le set qu'on vient de créer.
 */
function useCreate({ kind, dashboardId, workspaceId, projectId, base }: Omit<StudioProps, "mode" | "onMode">) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const assistant = useAssistant();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const kit = STUDIO_KITS[kind];

  /** Un nom lisible tiré de la phrase : sa première ligne, coupée court. */
  const nameFrom = (text: string) => {
    const line = text.trim().split("\n")[0].replace(/\s+/g, " ");
    return line.length > 64 ? `${line.slice(0, 61)}…` : line || kit.fresh;
  };

  async function make(name: string, description: string, extra: Record<string, string>): Promise<string | null> {
    if (kind === "workflow") {
      if (!workspaceId || !projectId) { toast.error("Espace introuvable", "Rechargez la page."); return null; }
      const id = await createWorkflow({
        workspaceId, projectId, dashboardId,
        name, description,
        // Un déclencheur programmé ou un webhook enchaîne des actions sans
        // juger : c'est une automatisation. Le reste part en procédure.
        kind: extra.triggerMode === "schedule" || extra.triggerMode === "webhook" ? "automation" : "procedure",
      });
      if (id) {
        await qc.invalidateQueries({ queryKey: ["workflows", dashboardId] });
        navigate(`${base}/workflows/${id}`);
      }
      return id;
    }
    if (kind === "pool") {
      if (!workspaceId || !projectId) { toast.error("Espace introuvable", "Rechargez la page."); return null; }
      const id = await createPool({
        workspaceId, projectId,
        serviceDashboardId: extra.scope === "project" ? null : dashboardId,
        name, description, createdBy: user?.id ?? null,
      });
      await qc.invalidateQueries({ queryKey: ["resource_pools", projectId] });
      navigate(`${base}/pools/${id}`);
      return id;
    }
    // Un outil n'est pas une ligne qu'on insère à l'aveugle : il a un
    // transport, une authentification et des opérations. On ouvre sa fiche de
    // création, déjà ouverte sur le bon chemin.
    navigate(`${base}/connectors/internal?creer=${extra.how ?? "manual"}`);
    return null;
  }

  return {
    busy,
    /** La phrase écrite : on crée, puis l'assistant prend la suite. */
    async fromPrompt(text: string) {
      const t = text.trim();
      if (!t || busy) return;
      setBusy(true);
      try {
        const id = await make(nameFrom(t), t, {});
        assistant.ask({ prompt: promptFor(kind, t, id), autoSend: true, newChat: true });
      } catch (e) {
        toast.error("Création impossible", e instanceof Error ? e.message : undefined);
      } finally {
        setBusy(false);
      }
    },
    /** Un modèle du catalogue : même chemin, phrase déjà écrite. */
    async fromTemplate(t: StudioTemplate) {
      if (busy) return;
      setBusy(true);
      try {
        const id = await make(t.name, t.text, {});
        assistant.ask({ prompt: promptFor(kind, t.prompt, id), autoSend: true, newChat: true });
      } catch (e) {
        toast.error("Création impossible", e instanceof Error ? e.message : undefined);
      } finally {
        setBusy(false);
      }
    },
    /** L'assemblage à la main : on crée, et on laisse la personne construire. */
    async blank(name: string, extra: Record<string, string>) {
      if (busy) return;
      setBusy(true);
      try {
        await make(name.trim() || kit.fresh, "", extra);
      } catch (e) {
        toast.error("Création impossible", e instanceof Error ? e.message : undefined);
      } finally {
        setBusy(false);
      }
    },
  };
}

/** La consigne envoyée à l'assistant, avec l'objet qu'il doit remplir. */
function promptFor(kind: StudioKind, what: string, id: string | null): string {
  if (kind === "workflow") {
    return `Construis le workflow que je viens de créer${id ? ` (id ${id})` : ""} : ${what}\n` +
      "Pose le déclencheur, puis les étapes, et dis-moi en une phrase ce qu'il reste à compléter.";
  }
  if (kind === "pool") {
    return `Remplis le set d'outils que je viens de créer${id ? ` (id ${id})` : ""} : ${what}\n` +
      "N'y mets que le nécessaire, et liste ce que tu as écarté.";
  }
  return `Rédige un brouillon d'outil customisé (API) avec manage_connectors (action draft) : ${what}\n` +
    "Pars d'un modèle s'il en existe un, sinon écris les opérations d'après la documentation officielle de l'API, lecture d'abord. " +
    "Ne me demande aucun secret : termine par ce qu'il me reste à compléter dans la fiche.";
}

/** « Bonjour Marc, » : le prénom seul, à défaut la partie gauche du courriel. */
function firstName(fullName?: string, email?: string | null): string {
  const n = (fullName ?? "").trim().split(/\s+/)[0];
  if (n) return n;
  const local = (email ?? "").split("@")[0];
  return local ? local.split(/[._-]/)[0] : "vous";
}
