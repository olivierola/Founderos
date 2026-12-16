import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, CheckCircleIcon, PlusIcon, WarningIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { checkMermaid } from "../../render/ArtifactView";
import {
  addNodeAfter, curveOf, diagramType, direction, flowNodes, initOf, setDirection, setInit, setNodeLabel, TEMPLATES, themeInit, themeName, TYPE_LABEL, withCurve,
  type Curve, type Direction, type ThemeName,
} from "./mermaid";
import { Hint, Row, Section, Segmented, smallBtn } from "./ui";
import type { StudioCtl } from "./useStudio";

// Les outils des schémas : le code Mermaid vérifié en direct, le sens de
// lecture, le thème, les étapes (cliquables sur le schéma), les modèles.

export function CodeSection({ ctl }: { ctl: StudioCtl }) {
  const code = ctl.draft.text;
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => { void checkMermaid(code).then((e) => alive && setError(e)); }, 300);
    return () => { alive = false; window.clearTimeout(t); };
  }, [code]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 460)}px`;
  }, [code]);
  return (
    <Section id="code" title="Code" aside={error ? <WarningIcon className="h-4 w-4 text-red-600" /> : <CheckCircleIcon className="h-4 w-4 text-emerald-600" />}>
      <textarea ref={ref} value={code} wrap="off" spellCheck={false}
        onChange={(e) => ctl.draft.set(e.target.value, "code du schéma", "code")}
        onKeyDown={(e) => {
          if (e.key !== "Tab") return;
          e.preventDefault();
          const el = e.currentTarget, s = el.selectionStart, end = el.selectionEnd;
          ctl.draft.set(`${code.slice(0, s)}    ${code.slice(end)}`, "code du schéma", "code");
          requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 4; });
        }}
        className="block w-full resize-none overflow-x-auto rounded-md border border-border bg-background px-2.5 py-2 font-mono text-[11.5px] leading-[1.55] outline-none scrollbar-hide focus:border-foreground/30" />
      {error ? <p className="line-clamp-4 whitespace-pre-wrap font-mono text-[11px] text-red-700 dark:text-red-400">{error}</p> : <Hint>L'aperçu suit la frappe ; la dernière version lisible reste affichée en cas d'erreur.</Hint>}
    </Section>
  );
}

export function LayoutSection({ ctl }: { ctl: StudioCtl }) {
  const code = ctl.draft.text;
  const type = diagramType(code);
  const dir = direction(code);
  const init = useMemo(() => initOf(code), [code]);
  return (
    <Section id="layout" title="Mise en page" aside={<span className="text-[11.5px] text-muted-foreground">{TYPE_LABEL[type]}</span>}>
      {dir ? (
        <Row label="Sens">
          <Segmented<Direction> value={dir} onChange={(d) => ctl.draft.set(setDirection(code, d), `sens ${d}`)} options={[
            { value: "TB", label: <ArrowDownIcon className="h-3.5 w-3.5" />, hint: "De haut en bas" }, { value: "LR", label: <ArrowRightIcon className="h-3.5 w-3.5" />, hint: "De gauche à droite" },
            { value: "BT", label: <ArrowUpIcon className="h-3.5 w-3.5" />, hint: "De bas en haut" }, { value: "RL", label: <ArrowLeftIcon className="h-3.5 w-3.5" />, hint: "De droite à gauche" },
          ]} />
        </Row>
      ) : <Hint>Ce type de schéma choisit seul sa disposition.</Hint>}
      {type === "flowchart" && (
        <Row label="Liens">
          <Segmented<Curve> value={curveOf(init)} onChange={(c) => ctl.draft.set(setInit(code, withCurve(init, c)), `liens ${c === "basis" ? "courbes" : c === "linear" ? "droits" : "en équerre"}`)} options={[
            { value: "basis", label: "Courbes" }, { value: "linear", label: "Droits" }, { value: "step", label: "Équerre" },
          ]} />
        </Row>
      )}
    </Section>
  );
}

const THEMES: Array<{ value: ThemeName; label: string }> = [{ value: "brand", label: "Charte" }, { value: "neutral", label: "Neutre" }, { value: "dark", label: "Sombre" }, { value: "forest", label: "Nature" }, { value: "default", label: "Mermaid" }];

export function ThemeSection({ ctl }: { ctl: StudioCtl }) {
  const code = ctl.draft.text;
  const init = useMemo(() => initOf(code), [code]);
  const current = themeName(init);
  const brand = { colors: ctl.brand.map((c) => c.hex), font: ctl.project.brand?.fonts?.body ?? ctl.project.brand?.fonts?.heading };
  return (
    <Section id="theme" title="Thème">
      <div className="grid grid-cols-3 gap-1.5">
        {THEMES.map((t) => (
          <button key={t.value} disabled={t.value === "brand" && !brand.colors.length} onClick={() => ctl.draft.set(setInit(code, themeInit(t.value, brand, init)), `thème ${t.label}`)}
            className={cn(smallBtn, "h-8 justify-center", current === t.value && "border-foreground bg-foreground text-background hover:bg-foreground/90")}>{t.label}</button>
        ))}
      </div>
      {!brand.colors.length && <Hint>Ajoutez des couleurs à la charte du projet pour un thème à vos couleurs.</Hint>}
    </Section>
  );
}

export function NodesSection({ ctl }: { ctl: StudioCtl }) {
  const code = ctl.draft.text;
  const nodes = useMemo(() => flowNodes(code), [code]);
  const [label, setLabel] = useState("");
  const rowRefs = useRef(new Map<string, HTMLTextAreaElement>());
  useEffect(() => { if (ctl.node) rowRefs.current.get(ctl.node)?.focus(); }, [ctl.node]);
  if (diagramType(code) !== "flowchart") return null;
  const after = ctl.node && nodes.some((n) => n.id === ctl.node) ? ctl.node : nodes[nodes.length - 1]?.id ?? null;
  const add = () => {
    if (!label.trim()) return;
    const r = addNodeAfter(code, after, label.trim());
    ctl.draft.set(r.code, `étape « ${label.trim()} »`);
    ctl.setNode(r.id);
    setLabel("");
  };
  return (
    <Section id="nodes" title="Étapes" aside={<span className="text-[11.5px] text-muted-foreground">{nodes.length}</span>}>
      <Hint>Cliquez une étape sur le schéma pour la retrouver ici.</Hint>
      <div className="space-y-1">
        {nodes.map((n) => (
          <div key={n.id} className={cn("flex items-center gap-1.5 rounded-md", ctl.node === n.id && "ring-1 ring-[#6d5bd0]/60")}>
            <span className="w-10 shrink-0 truncate pl-1 font-mono text-[11px] text-muted-foreground" title={n.id}>{n.id}</span>
            <KeepInput inputRef={(el) => { if (el) rowRefs.current.set(n.id, el); else rowRefs.current.delete(n.id); }} value={n.label}
              onFocus={() => ctl.setNode(n.id)} onChange={(v) => ctl.draft.set(setNodeLabel(ctl.draft.text, n.id, v), `étape ${n.id}`, `node:${n.id}`)} />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1.5 pt-1">
        <input value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} placeholder={after ? `Nouvelle étape après ${after}` : "Nouvelle étape"}
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-[12.5px] outline-none focus:border-foreground/30" />
        <button onClick={add} disabled={!label.trim()} className={cn(smallBtn, "h-8 w-8 justify-center px-0")} aria-label="Ajouter"><PlusIcon className="h-4 w-4" /></button>
      </div>
    </Section>
  );
}

export function TemplatesSection({ ctl }: { ctl: StudioCtl }) {
  return (
    <Section id="templates" title="Repartir d'un modèle" defaultOpen={false}>
      <div className="grid grid-cols-2 gap-1.5">
        {TEMPLATES.map((t) => (
          <button key={t.label} onClick={() => ctl.draft.set(t.code, `modèle « ${t.label} »`)} className={cn(smallBtn, "h-8 justify-start")}>
            <span className="truncate">{t.label}</span><span className="ml-auto text-[10.5px] text-muted-foreground">{TYPE_LABEL[t.type]}</span>
          </button>
        ))}
      </div>
      <Hint>Le modèle remplace le schéma ; Ctrl Z pour revenir.</Hint>
    </Section>
  );
}

/** Un libellé qui garde la frappe en cours même si le code est réécrit derrière lui ; Entrée seule ajoute une ligne. */
function KeepInput({ value, onChange, onFocus, inputRef }: { value: string; onChange: (v: string) => void; onFocus?: () => void; inputRef?: (el: HTMLTextAreaElement | null) => void }) {
  const [local, setLocal] = useState(value);
  const focused = useRef(false);
  const own = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => { if (!focused.current) setLocal(value); }, [value]);
  useEffect(() => { const el = own.current; if (el) { el.style.height = "auto"; el.style.height = `${el.scrollHeight + 2}px`; } }, [local]);
  return (
    <textarea ref={(el) => { own.current = el; inputRef?.(el); }} value={local} rows={1} spellCheck
      onFocus={() => { focused.current = true; onFocus?.(); }} onBlur={() => { focused.current = false; setLocal(value); }}
      onChange={(e) => { setLocal(e.target.value); onChange(e.target.value); }}
      className="min-h-8 min-w-0 flex-1 resize-none rounded-md border border-border bg-background px-2 py-1.5 text-[12.5px] leading-snug outline-none scrollbar-hide focus:border-foreground/30" />
  );
}
