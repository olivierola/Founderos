import { useEffect, useState } from "react";
import { ArrowClockwiseIcon, CheckCircleIcon, CircleNotchIcon, PaperPlaneTiltIcon, SparkleIcon, TrashIcon, WarningIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { cb, useCbAction, type Comment, type Critique, type Job } from "../../api";
import type { PickInfo } from "../../render/ArtifactView";
import { Score } from "../JobCard";
import { AddSection, AmbianceSection, CameraSection, ObjectSection, OutlinerSection, SceneUnreadable } from "./SceneTools";
import { CodeSection, LayoutSection, NodesSection, TemplatesSection, ThemeSection } from "./DiagramTools";
import { DeclineSection, ZonesSection } from "./MarketingTools";
import { quickAsks, STUDIO_LABEL } from "./studios";
import { LayersSection, MeasureSection, StrokesSection, TitleBlockSection } from "./TechnicalTools";
import { GrowText, Hint, Section, smallBtn, Toggle } from "./ui";
import type { StudioCtl } from "./useStudio";
import { ColorsSection, GuidesSection, SelectionSection, SmallSizesSection, TextsSection, TypeSection } from "./VisualTools";

// Le panneau de droite du Studio : les outils du métier de l'œuvre, la revue
// (contrôles mesurés et critique), les remarques épinglées.

export type PanelTab = "tools" | "review" | "notes";

export function ToolPanel({ ctl, tab, onTab, critique, reviewJob, comments, draftPin, onCancelPin, onPosted, activePin, onActivePin }: {
  ctl: StudioCtl; tab: PanelTab; onTab: (t: PanelTab) => void; critique: Critique | null; reviewJob: Job | null;
  comments: Comment[]; draftPin: PickInfo | null; onCancelPin: () => void; onPosted: () => void; activePin: string | null; onActivePin: (id: string | null) => void;
}) {
  const open = comments.filter((c) => !c.resolved).length;
  const issues = ctl.checks.issues;
  const majors = issues?.filter((i) => i.level === "major").length ?? 0;
  return (
    <aside data-cb-scope className="flex w-[320px] shrink-0 flex-col border-l border-border/60 bg-background">
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border/60 px-2">
        {([["tools", "Outils"], ["review", "Revue"], ["notes", "Remarques"]] as const).map(([t, label]) => (
          <button key={t} onClick={() => onTab(t)} aria-pressed={tab === t}
            className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] transition-colors", tab === t ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {label}
            {t === "review" && critique && <Score value={critique.score} />}
            {t === "review" && !critique && majors > 0 && <span className="rounded-full bg-amber-500/15 px-1.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-400">{majors}</span>}
            {t === "notes" && open > 0 && <span className="rounded-full bg-[#6d5bd0]/15 px-1.5 text-[10.5px] font-medium text-[#6d5bd0]">{open}</span>}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-hide">
        {tab === "tools" && <ToolsTab ctl={ctl} />}
        {tab === "review" && <ReviewTab ctl={ctl} critique={critique} reviewJob={reviewJob} />}
        {tab === "notes" && <NotesTab ctl={ctl} comments={comments} draft={draftPin} onCancelDraft={onCancelPin} onPosted={onPosted} active={activePin} onActive={onActivePin} />}
      </div>
    </aside>
  );
}

function ToolsTab({ ctl }: { ctl: StudioCtl }) {
  const k = ctl.kind;
  return (
    <div>
      <div className="px-3.5 pb-1 pt-3 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">{STUDIO_LABEL[k]}</div>
      {(k === "visual" || k === "print" || k === "marketing" || k === "technical") && !ctl.draft.text && <div className="px-3.5 py-2"><Hint>L'œuvre est encore vide : les outils s'ouvrent dès sa première version.</Hint></div>}
      {(k === "visual" || k === "print" || k === "marketing") && ctl.draft.text && (
        <>
          <SelectionSection ctl={ctl} />
          {k === "marketing" && <ZonesSection ctl={ctl} />}
          <TextsSection ctl={ctl} counts={k === "marketing"} />
          <ColorsSection ctl={ctl} />
          <TypeSection ctl={ctl} />
          {k === "print" && <PrintSection ctl={ctl} />}
          <GuidesSection ctl={ctl} />
          <SmallSizesSection ctl={ctl} />
          <DeclineSection ctl={ctl} />
        </>
      )}
      {k === "technical" && ctl.draft.text && (
        <>
          <SelectionSection ctl={ctl} />
          <LayersSection ctl={ctl} />
          <TitleBlockSection ctl={ctl} />
          <StrokesSection ctl={ctl} />
          <MeasureSection ctl={ctl} />
          <GuidesSection ctl={ctl} />
        </>
      )}
      {k === "diagram" && (
        <>
          <NodesSection ctl={ctl} />
          <LayoutSection ctl={ctl} />
          <ThemeSection ctl={ctl} />
          <CodeSection ctl={ctl} />
          <TemplatesSection ctl={ctl} />
        </>
      )}
      {k === "scene" && (
        <>
          <SceneUnreadable ctl={ctl} />
          <ObjectSection ctl={ctl} />
          <OutlinerSection ctl={ctl} />
          <AddSection ctl={ctl} />
          <CameraSection ctl={ctl} />
          <AmbianceSection ctl={ctl} />
        </>
      )}
      {k === "image" && (
        <>
          <Section id="image" title="Image"><Hint>Une image générée ne se retouche pas élément par élément : demandez une variante à l'équipe, ou déclinez-la dans d'autres formats.</Hint></Section>
          <DeclineSection ctl={ctl} />
        </>
      )}
      <AskSection ctl={ctl} />
    </div>
  );
}

function PrintSection({ ctl }: { ctl: StudioCtl }) {
  const s = ctl.artifact;
  return (
    <Section id="print" title="Impression">
      <p className="text-[12.5px]">{s.width} × {s.height} mm, sans fond perdu.</p>
      <Toggle checked={ctl.view.safe} onChange={(v) => ctl.setView({ safe: v })} label="Zone de sécurité 5 mm" />
      <Toggle checked={ctl.view.gray} onChange={(v) => ctl.setView({ gray: v })} label="Niveaux de gris" hint="La hiérarchie doit tenir sans la couleur, et en photocopie" />
      <Toggle checked={ctl.view.far} onChange={(v) => ctl.setView({ far: v })} label="Vue à distance" hint="Ce qu'on en lit à quelques mètres" />
      <Toggle checked={ctl.view.situation} onChange={(v) => ctl.setView({ situation: v })} label="Voir au mur, à l'échelle" />
      <Hint>L'export PDF garde le format exact ; si l'imprimeur demande du fond perdu, prolongez les fonds jusqu'aux bords.</Hint>
    </Section>
  );
}

/** Demander à l'équipe : des demandes types propres au métier, ou une consigne libre, sur cette œuvre. */
function AskSection({ ctl }: { ctl: StudioCtl }) {
  const asks = quickAsks(ctl.kind, ctl.artifact);
  const [text, setText] = useState("");
  const { act, busy } = useCbAction();
  const send = async (title: string, prompt: string, role: string) => {
    if (ctl.draft.dirty && !(await ctl.draft.save("Avant une demande à l'équipe"))) return;
    const r = await act("ask", () => cb("POST", `/projects/${ctl.project.id}/jobs`, {
      title: `${title} · ${ctl.artifact.name}`, role, artifact_id: ctl.artifact.id,
      prompt: `${prompt}\nŒuvre « ${ctl.artifact.name} » (${ctl.artifact.id}) : pars de sa dernière version (read_artifact) et écris la suivante.`,
    }), "Demande confiée à l'équipe");
    if (r) setText("");
  };
  const role = asks[0]?.role ?? "designer";
  return (
    <Section id="ask" title="Demander à l'équipe">
      {asks.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {asks.map((a) => <button key={a.label} disabled={!!busy} onClick={() => void send(a.label, a.prompt, a.role)} title={a.prompt} className={cn(smallBtn, "h-auto py-1 text-left")}><SparkleIcon className="h-3.5 w-3.5 shrink-0" />{a.label}</button>)}
        </div>
      )}
      <GrowText value={text} onChange={setText} rows={2} placeholder="Ou décrivez ce qu'il faut changer" />
      <button disabled={!text.trim() || !!busy} onClick={() => void send(text.trim().slice(0, 60), text.trim(), role)} className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-foreground text-[12.5px] font-medium text-background disabled:opacity-30">
        <PaperPlaneTiltIcon className="h-4 w-4" />Confier à l'équipe
      </button>
      {ctl.draft.dirty && <Hint>Vos retouches sont enregistrées avant l'envoi : l'équipe part de ce que vous voyez.</Hint>}
    </Section>
  );
}

// ── La revue ───────────────────────────────────────────────────────────────

function ReviewTab({ ctl, critique, reviewJob }: { ctl: StudioCtl; critique: Critique | null; reviewJob: Job | null }) {
  const { checks } = ctl;
  const { act, busy } = useCbAction();
  return (
    <div>
      {!checks.skipped && (
        <Section id="checks" title="Contrôles mesurés" aside={
          <button onClick={checks.run} disabled={checks.loading} className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground disabled:opacity-50">
            {checks.loading ? <CircleNotchIcon className="h-3.5 w-3.5 animate-spin" /> : <ArrowClockwiseIcon className="h-3.5 w-3.5" />}Vérifier
          </button>}>
          {checks.error && <p className="text-[12px] text-red-700 dark:text-red-400">{checks.error}</p>}
          {!checks.issues && !checks.error && <Hint>Le rendu de l'œuvre est mesuré : textes qui débordent, contrastes, tailles de texte, images manquantes.</Hint>}
          {checks.issues && !checks.issues.length && <p className="flex items-center gap-1.5 text-[12.5px] text-emerald-700 dark:text-emerald-400"><CheckCircleIcon className="h-4 w-4" />Rien à signaler sur {ctl.draft.dirty ? "le brouillon" : "cette version"}.</p>}
          {checks.issues?.map((it, i) => (
            <div key={i} onMouseEnter={() => checks.setHover(i)} onMouseLeave={() => checks.setHover(null)}
              className={cn("flex gap-2 rounded-md p-1.5 text-[12.5px] leading-snug transition-colors", checks.hover === i && "bg-accent")}>
              <WarningIcon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", it.level === "major" ? "text-amber-600" : "text-muted-foreground")} />
              <span>{it.text.charAt(0).toUpperCase() + it.text.slice(1)}</span>
            </div>
          ))}
          {checks.issues && checks.issues.length > 0 && <Hint>Survolez un point pour le voir sur l'œuvre. Les contrôles suivent vos retouches.</Hint>}
        </Section>
      )}
      <Section id="critique" title={critique ? `Critique de ${critique.agent_name}` : "Critique"} aside={critique ? <Score value={critique.score} /> : undefined}>
        {critique ? (
          <>
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">{critique.summary}</p>
            {critique.comments.map((c, i) => (
              <div key={i} className="text-[12.5px] leading-relaxed">
                <span className={cn("mr-1.5 font-mono text-[10.5px] uppercase", c.severity === "blocker" ? "text-red-700 dark:text-red-400" : c.severity === "major" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                  {c.severity === "blocker" ? "bloquant" : c.severity === "major" ? "important" : "mineur"}
                </span>
                {c.comment}{c.where ? <span className="text-muted-foreground"> ({c.where})</span> : null}
              </div>
            ))}
            {reviewJob && critique.verdict === "changes" && (
              <button disabled={!!busy} onClick={() => void act("revise", () => cb("POST", `/jobs/${reviewJob.id}/revise`, { note: `Applique la critique : ${critique.comments.map((c) => c.comment).join(" ; ")}`.slice(0, 1800) }), "Reprise demandée")}
                className="inline-flex h-8 w-full items-center justify-center rounded-md bg-foreground text-[12.5px] font-medium text-background disabled:opacity-30">Faire appliquer la critique</button>
            )}
          </>
        ) : <Hint>Pas encore de critique pour cette œuvre.</Hint>}
        {reviewJob && <button disabled={!!busy} onClick={() => void act("critique", () => cb("POST", `/jobs/${reviewJob.id}/critique`, {}), "Critique relancée")} className={cn(smallBtn, "h-8 w-full justify-center")}>{critique ? "Relancer la critique" : "Demander une critique"}</button>}
      </Section>
    </div>
  );
}

// ── Les remarques épinglées ────────────────────────────────────────────────

function NotesTab({ ctl, comments, draft, onCancelDraft, onPosted, active, onActive }: {
  ctl: StudioCtl; comments: Comment[]; draft: PickInfo | null; onCancelDraft: () => void; onPosted: () => void; active: string | null; onActive: (id: string | null) => void;
}) {
  const [text, setText] = useState("");
  const { act, busy } = useCbAction();
  const open = comments.filter((c) => !c.resolved);
  const artifact = ctl.artifact;
  useEffect(() => { setText(""); }, [draft]);
  async function post() {
    if (!draft || !text.trim()) return;
    const r = await act("post", () => cb("POST", `/artifacts/${artifact.id}/comments`, { text, x: draft.x, y: draft.y, target: draft.target, version: artifact.version }));
    if (r) onPosted();
  }
  return (
    <div className="flex min-h-full flex-col">
      <div className="flex-1 space-y-2 p-3">
        {draft && (
          <div className="rounded-lg border border-[#6d5bd0]/40 p-2.5">
            <div className="mb-1.5 truncate text-[11.5px] text-muted-foreground">{draft.target ?? `<${draft.tag}>`}{draft.text ? ` « ${draft.text} »` : ""}</div>
            <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Ce qu'il faut changer ici"
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void post(); }}
              className="w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-[13px] outline-none focus:border-foreground/30" />
            <div className="mt-1.5 flex justify-end gap-1.5">
              <button onClick={onCancelDraft} className="rounded-full px-2.5 py-1 text-[12px] text-muted-foreground hover:text-foreground">Annuler</button>
              <button onClick={() => void post()} disabled={!text.trim() || !!busy} className="rounded-full bg-foreground px-3 py-1 text-[12px] font-medium text-background disabled:opacity-40">Poser</button>
            </div>
          </div>
        )}
        {comments.map((c, i) => (
          <div key={c.id} onMouseEnter={() => onActive(c.id)} onMouseLeave={() => onActive(null)}
            className={cn("group rounded-lg border p-2.5 text-[13px] transition-colors", active === c.id ? "border-[#6d5bd0]/50" : "border-border", c.resolved && "opacity-55")}>
            <div className="flex items-start gap-2">
              <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold text-white", c.resolved ? "bg-muted-foreground/70" : "bg-[#6d5bd0]")}>{i + 1}</span>
              <p className="min-w-0 flex-1 whitespace-pre-wrap leading-snug">{c.text}</p>
            </div>
            <div className="mt-1.5 flex items-center gap-2 pl-7 text-[11.5px] text-muted-foreground">
              <span>v{c.version}</span>
              <button onClick={() => void act("res", () => cb("PATCH", `/comments/${c.id}`, { resolved: !c.resolved }))} className="hover:text-foreground">{c.resolved ? "Rouvrir" : "Résolue"}</button>
              <button onClick={() => void act("del", () => cb("DELETE", `/comments/${c.id}`))} aria-label="Supprimer" className="ml-auto opacity-0 hover:text-red-700 group-hover:opacity-100"><TrashIcon className="h-3.5 w-3.5" /></button>
            </div>
          </div>
        ))}
        {!comments.length && !draft && <Hint>{artifact.format === "scene3d" || artifact.format === "image" ? "Les remarques épinglées se posent sur les visuels et les schémas ; pour cette œuvre, écrivez à l'équipe dans la discussion." : "Cliquez sur l'œuvre pour épingler une remarque, puis envoyez-les à l'équipe en une fois."}</Hint>}
      </div>
      {open.length > 0 && (
        <div className="sticky bottom-0 shrink-0 border-t border-border/60 bg-background p-3">
          <button disabled={!!busy} onClick={() => void act("send", () => cb("POST", `/artifacts/${artifact.id}/comments/send`, {}), "Remarques envoyées à l'équipe")}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-foreground text-[13px] font-medium text-background disabled:opacity-40">
            <PaperPlaneTiltIcon className="h-4 w-4" />Envoyer {open.length} remarque{open.length > 1 ? "s" : ""} à l'équipe
          </button>
        </div>
      )}
    </div>
  );
}
