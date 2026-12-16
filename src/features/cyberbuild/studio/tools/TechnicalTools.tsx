import { useMemo } from "react";
import { EyeIcon, EyeSlashIcon, RulerIcon } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { sizeOf } from "../../api";
import { at, dashes, fields, fmt, layers, read, replaceDash, replaceStroke, setTextOf, strokes, viewBox } from "./doc";
import { drawingRatio, realLength } from "./Overlays";
import { Hint, NumberField, Row, Section, smallBtn, Toggle } from "./ui";
import type { StudioCtl } from "./useStudio";

// Les outils du dessin technique : calques, cartouche, épaisseurs de trait,
// mesure à l'échelle du dessin.

const LAYER_LABEL: Record<string, string> = {
  cadre: "Cadre", contours: "Contours vus", caches: "Arêtes cachées", axes: "Axes", hachures: "Hachures", cotes: "Cotes", textes: "Textes", cartouche: "Cartouche",
};
const FIELD_LABEL: Record<string, string> = {
  titre: "Titre", echelle: "Échelle", unite: "Unité", date: "Date", auteur: "Dessiné par", numero: "N° de plan", matiere: "Matière", revision: "Indice",
};
const FIELD_ORDER = ["titre", "numero", "echelle", "unite", "date", "auteur", "matiere", "revision"];
const ISO = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4];

export function LayersSection({ ctl }: { ctl: StudioCtl }) {
  const list = useMemo(() => read(ctl.draft.text, "svg", (root) => layers(root), []), [ctl.draft.text]);
  const sk = ctl.selPath?.join(".");
  return (
    <Section id="layers" title="Calques" aside={ctl.hidden.length > 0 ? <button onClick={() => ctl.setHidden([])} className="text-[11.5px] text-muted-foreground hover:text-foreground">Tout afficher</button> : <span className="text-[11.5px] text-muted-foreground">{list.length}</span>}>
      {!list.length && <Hint>Le dessin n'est pas rangé en calques (groupes nommés). Demandez « Normaliser les traits » à l'équipe : elle les crée.</Hint>}
      <div className="-mx-1.5">
        {list.map((l) => {
          const off = ctl.hidden.includes(l.id);
          return (
            <div key={l.id} className={cn("group flex h-8 items-center gap-1.5 rounded-md px-1.5 hover:bg-accent/60", sk === l.path.join(".") && "bg-accent")} style={{ paddingLeft: 6 + l.depth * 14 }}>
              <button onClick={() => ctl.toggleHidden(l.id)} aria-label={off ? "Afficher" : "Masquer"} className="grid h-6 w-6 place-items-center rounded text-muted-foreground hover:text-foreground">
                {off ? <EyeSlashIcon className="h-4 w-4" /> : <EyeIcon className="h-4 w-4" />}
              </button>
              <button onClick={() => ctl.selectPath(l.path)} className={cn("min-w-0 flex-1 truncate text-left text-[12.5px]", off && "text-muted-foreground line-through decoration-muted-foreground/40")}>
                {LAYER_LABEL[l.id] ?? l.id.charAt(0).toUpperCase() + l.id.slice(1).replace(/[-_]/g, " ")}
              </button>
              <button onClick={() => ctl.setHidden(list.filter((x) => x.id !== l.id && !l.path.join(".").startsWith(`${x.path.join(".")}.`) && !x.path.join(".").startsWith(`${l.path.join(".")}.`)).map((x) => x.id))}
                className="hidden text-[11px] text-muted-foreground hover:text-foreground group-hover:inline">Isoler</button>
              <span className="w-7 text-right text-[11px] tabular-nums text-muted-foreground group-hover:hidden">{l.count}</span>
            </div>
          );
        })}
      </div>
      {list.length > 0 && <Hint>Masquer un calque ne change que l'affichage, pas l'œuvre.</Hint>}
    </Section>
  );
}

export function TitleBlockSection({ ctl }: { ctl: StudioCtl }) {
  const list = useMemo(() => read(ctl.draft.text, "svg", (root) => fields(root), []), [ctl.draft.text]);
  const missing = FIELD_ORDER.filter((f) => !list.some((x) => x.field === f));
  const sorted = [...list].sort((a, b) => (FIELD_ORDER.indexOf(a.field) + 99) % 99 - (FIELD_ORDER.indexOf(b.field) + 99) % 99);
  return (
    <Section id="titleblock" title="Cartouche">
      {!list.length && <Hint>Pas de cartouche balisé dans ce dessin. Demandez « Compléter le cartouche » à l'équipe.</Hint>}
      {sorted.map((f) => (
        <Row key={f.path.join(".")} label={FIELD_LABEL[f.field] ?? f.field}>
          <FieldInput value={f.text} onFocus={() => ctl.selectPath(f.path)}
            onChange={(v) => ctl.editDoc((root) => { const e = at(root, f.path); if (!e) return false; setTextOf(e, v); }, `cartouche ${FIELD_LABEL[f.field] ?? f.field}`, `field:${f.field}`)} />
        </Row>
      ))}
      {list.length > 0 && missing.length > 0 && <Hint>Champs absents : {missing.map((m) => FIELD_LABEL[m]!.toLowerCase()).join(", ")}.</Hint>}
    </Section>
  );
}

function FieldInput({ value, onChange, onFocus }: { value: string; onChange: (v: string) => void; onFocus: () => void }) {
  return <input defaultValue={value} key={value} onFocus={onFocus} onBlur={(e) => e.target.value !== value && onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className="h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-[12.5px] outline-none focus:border-foreground/30" />;
}

export function StrokesSection({ ctl }: { ctl: StudioCtl }) {
  const text = ctl.draft.text;
  const list = useMemo(() => strokes(text), [text]);
  const dash = useMemo(() => dashes(text), [text]);
  const perMm = useMemo(() => { const vb = read(text, "svg", (root) => viewBox(root), null); return vb ? vb.w / sizeOf(ctl.artifact).width : null; }, [text, ctl.artifact]);
  const mmUnits = perMm !== null && Math.abs(perMm - 1) < 0.02;
  const toMm = (v: number) => (perMm ? v / perMm : v);
  return (
    <Section id="strokes" title="Épaisseurs de trait" aside={<span className="text-[11.5px] text-muted-foreground">{list.length}</span>}>
      {!list.length && <Hint>Aucune épaisseur explicite dans le dessin.</Hint>}
      {list.map((s, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className="h-0 w-8 shrink-0 border-t border-foreground" style={{ borderTopWidth: Math.max(0.5, Math.min(4, toMm(s.width) * 3)) }} />
          <NumberField value={s.width} step={mmUnits ? 0.01 : 0.1} min={0} digits={2} suffix={mmUnits ? "mm" : "u"} onChange={(v) => ctl.draft.set(replaceStroke(ctl.draft.text, s.width, v), `trait ${fmt(s.width, 2)} → ${fmt(v, 2)}`, `stroke:${i}`)} />
          <select value="" onChange={(e) => { const mm = Number(e.target.value); if (mm) ctl.draft.set(replaceStroke(ctl.draft.text, s.width, Math.round(mm * (perMm ?? 1) * 1000) / 1000), `trait ${fmt(s.width, 2)} → ISO ${fmt(mm, 2)} mm`); }}
            className="h-8 w-[62px] shrink-0 rounded-md border border-border bg-background px-1 text-[12px] outline-none" title="Série ISO 128">
            <option value="">ISO</option>
            {ISO.map((v) => <option key={v} value={v}>{fmt(v, 2)}</option>)}
          </select>
          <span className="w-6 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{s.count}</span>
        </div>
      ))}
      {!mmUnits && perMm !== null && list.length > 0 && <Hint>1 unité du dessin vaut {fmt(1 / perMm, 2)} mm sur le papier.</Hint>}
      {dash.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11.5px] text-muted-foreground">Pointillés</div>
          {dash.map((d, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <svg width={32} height={6} className="shrink-0"><line x1={0} y1={3} x2={32} y2={3} stroke="currentColor" strokeWidth={1.2} strokeDasharray={d.value.split(" ").map((n) => Math.max(0.5, Number(n) * 1.5)).join(" ")} /></svg>
              <input defaultValue={d.value} key={d.value} onBlur={(e) => e.target.value.trim() && e.target.value !== d.value && ctl.draft.set(replaceDash(ctl.draft.text, d.value, e.target.value.trim()), `pointillé ${d.value} → ${e.target.value.trim()}`)}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-[12px] outline-none" />
              <span className="w-6 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{d.count}</span>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

export function MeasureSection({ ctl }: { ctl: StudioCtl }) {
  const ratio = drawingRatio(ctl);
  const fromBlock = !ctl.view.ratio && ratio;
  const k = ctl.pxPerMm ?? 1;
  const p = ctl.pointer;
  return (
    <Section id="measure" title="Mesure">
      <button onClick={() => ctl.setView({ measure: !ctl.view.measure })} aria-pressed={ctl.view.measure}
        className={cn(smallBtn, "h-8 w-full justify-center", ctl.view.measure && "border-foreground bg-foreground text-background hover:bg-foreground/90")}>
        <RulerIcon className="h-4 w-4" />{ctl.view.measure ? "Mesure active : tirez un trait sur le dessin" : "Mesurer sur le dessin (M)"}
      </button>
      <Row label="Échelle">
        <span className="text-[12.5px]">1 :</span>
        <NumberField value={ratio} min={0.01} step={1} digits={2} onChange={(v) => ctl.setView({ ratio: v > 0 ? v : null })} />
      </Row>
      <Hint>{fromBlock ? "Lue sur le plan. " : ctl.view.ratio ? "Saisie à la main. " : "Aucune échelle sur le plan. "}Une mesure de 10 mm sur le papier vaut {realLength(10 * (ratio ?? 1))} en vrai.</Hint>
      <Toggle checked={ctl.view.rulers} onChange={(v) => ctl.setView({ rulers: v })} label="Règles en millimètres" />
      {p && <p className="font-mono text-[11.5px] tabular-nums text-muted-foreground">x {fmt(p.x / k, 1)} · y {fmt(p.y / k, 1)} mm{ratio && ratio !== 1 ? ` (réel ${realLength((p.x / k) * ratio)} · ${realLength((p.y / k) * ratio)})` : ""}</p>}
    </Section>
  );
}
