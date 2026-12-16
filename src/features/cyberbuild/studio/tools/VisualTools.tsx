import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, ChatCircleDotsIcon, CopyIcon, SelectionBackgroundIcon, SelectionForegroundIcon, TrashIcon, WarningIcon,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { ArtifactView } from "../../render/ArtifactView";
import {
  at, contrast, FONTS, fontLoaded, fontsUsed, importFont, palette, read, replaceColor, replaceFont, setFont, setStyle, setTextOf, textMode, textOf, texts, toBrand, toHex,
  type Path,
} from "./doc";
import { isMark } from "./studios";
import { ColorField, GrowText, Hint, NumberField, Row, Section, Segmented, smallBtn, Swatch, Toggle } from "./ui";
import type { StudioCtl } from "./useStudio";

// Les outils des visuels (graphisme, affiches, campagnes) : l'élément choisi,
// les textes, les couleurs, la typographie, les repères.

const TAG_LABEL: Record<string, string> = {
  text: "texte", tspan: "ligne", g: "groupe", rect: "rectangle", circle: "cercle", ellipse: "ellipse", path: "tracé", line: "ligne", polygon: "polygone", polyline: "polyligne",
  image: "image", use: "symbole", svg: "dessin", div: "bloc", p: "paragraphe", span: "texte", a: "lien", button: "bouton", img: "image", section: "section", header: "en-tête",
  footer: "pied", li: "élément", ul: "liste", h1: "titre", h2: "titre", h3: "sous-titre", h4: "sous-titre", h5: "intertitre", h6: "intertitre", strong: "gras", em: "italique", td: "cellule", table: "tableau",
};
export const tagLabel = (tag: string, id?: string | null) => (id ? id : TAG_LABEL[tag] ?? tag);

const px = (v: string | undefined) => { const n = parseFloat(v ?? ""); return Number.isFinite(n) ? n : null; };
const WEIGHTS = [["300", "Léger"], ["400", "Normal"], ["500", "Moyen"], ["600", "Demi-gras"], ["700", "Gras"], ["800", "Extra-gras"], ["900", "Noir"]] as const;

/** Un champ de texte qui garde ce qu'on tape (espaces de fin compris) pendant qu'on écrit. */
function LiveText({ value, onChange, onFocus, autoFocus, rows, className }: { value: string; onChange: (v: string) => void; onFocus?: () => void; autoFocus?: boolean; rows?: number; className?: string }) {
  const [local, setLocal] = useState(value);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setLocal(value); }, [value]);
  return (
    <div onFocusCapture={() => { focused.current = true; onFocus?.(); }} onBlurCapture={() => { focused.current = false; setLocal(value); }} className="min-w-0 flex-1">
      <GrowText value={local} rows={rows} autoFocus={autoFocus} className={className} onChange={(v) => { setLocal(v); onChange(v); }} />
    </div>
  );
}

// ── L'élément choisi ───────────────────────────────────────────────────────

export function SelectionSection({ ctl }: { ctl: StudioCtl }) {
  const { sel, docKind, draft } = ctl;
  const key = sel ? sel.path.join(".") : "";
  const el = useMemo(() => (sel && docKind ? read(draft.text, docKind, (root) => { const e = at(root, sel.path); return e ? { mode: textMode(e), text: textOf(e) } : null; }, null) : null), [draft.text, docKind, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => { if (ctl.focusTick) setFocusTick(ctl.focusTick); }, [ctl.focusTick]);
  if (!sel || !docKind) return null;

  const s = sel.styles;
  const svg = sel.svg;
  const isText = !!el && el.mode !== "none";
  const merge = (k: string) => `${k}:${key}`;
  const style = (prop: string, value: string | null, label: string) => ctl.editSel((e) => setStyle(e, prop, value), label, merge(prop));
  const fill = svg ? s.fill : s.color;
  const fillHex = fill && fill !== "none" ? toHex(fill)?.hex ?? null : null;
  const bgHex = !svg && s.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(s.backgroundColor) ? toHex(s.backgroundColor)?.hex ?? null : null;
  const fonts = fontChoices(ctl, s.fontFamily);
  const family = (s.fontFamily ?? "").split(",")[0]?.trim().replace(/^["']|["']$/g, "") ?? "";
  const crumbs = sel.ancestors.slice(-3);
  const ratio = isText && fillHex ? contrastHint(fillHex, bgHex) : null;

  return (
    <Section id="sel" title={`Élément · ${tagLabel(sel.tag, sel.id)}`} aside={<button onClick={() => ctl.selectPath(null)} className="text-[11.5px] text-muted-foreground hover:text-foreground">Désélectionner</button>}>
      {crumbs.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[11.5px] text-muted-foreground">
          {sel.ancestors.length > crumbs.length && <span>…</span>}
          {crumbs.map((a) => (
            <button key={a.path.join(".")} onClick={() => ctl.selectPath(a.path)} className="rounded px-1 py-0.5 hover:bg-accent hover:text-foreground">{tagLabel(a.tag, a.id)} ›</button>
          ))}
          <span className="px-1 font-medium text-foreground">{tagLabel(sel.tag, sel.id)}</span>
        </div>
      )}
      {isText && (
        el!.mode === "mixed"
          ? <Hint>Ce texte mêle plusieurs mises en forme : cliquez une de ses parties pour la modifier, ou réécrivez-le en entier ici.</Hint>
          : null
      )}
      {isText && <LiveText key={`${key}:${focusTick}`} value={el!.text} autoFocus={focusTick > 0} onChange={(v) => ctl.editSel((e) => setTextOf(e, v), `texte « ${short(v)} »`, merge("text"))} />}

      {svg ? (
        <>
          <Row label="Remplissage"><ColorField value={s.fill ?? null} brand={ctl.brand} allowNone onChange={(h) => style("fill", h ?? "none", "remplissage")} /></Row>
          <Row label="Contour">
            <ColorField value={s.stroke && s.stroke !== "none" ? s.stroke : null} brand={ctl.brand} allowNone onChange={(h) => style("stroke", h ?? "none", "contour")} />
            <NumberField className="max-w-[76px] flex-none" value={s.stroke && s.stroke !== "none" ? px(s.strokeWidth) : null} step={0.5} min={0} onChange={(v) => style("stroke-width", String(v), "épaisseur du contour")} />
          </Row>
        </>
      ) : (
        <>
          {isText && <Row label="Couleur"><ColorField value={s.color ?? null} brand={ctl.brand} onChange={(h) => style("color", h, "couleur du texte")} /></Row>}
          <Row label="Fond"><ColorField value={bgHex} brand={ctl.brand} allowNone onChange={(h) => style("background-color", h ?? "transparent", "fond")} /></Row>
        </>
      )}
      {ratio && <p className={cn("flex items-center gap-1.5 text-[11.5px]", ratio.ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>{!ratio.ok && <WarningIcon className="h-3.5 w-3.5" />}Contraste avec le fond : {ratio.label}</p>}
      <Row label="Opacité">
        <input type="range" min={0} max={100} value={Math.round((px(s.opacity) ?? 1) * 100)} onChange={(e) => style("opacity", String(Number(e.target.value) / 100), "opacité")} className="h-1 flex-1 accent-foreground" />
        <span className="w-9 text-right text-[11.5px] tabular-nums text-muted-foreground">{Math.round((px(s.opacity) ?? 1) * 100)} %</span>
      </Row>

      {isText && (
        <>
          <Row label="Police">
            <select value={family} onChange={(e) => ctl.draft.set(setFont(ctl.draft.text, ctl.docKind!, sel.path, e.target.value), `police ${e.target.value}`)} className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-1.5 text-[12.5px] outline-none">
              {fonts.map((g) => <optgroup key={g.label} label={g.label}>{g.items.map((f) => <option key={g.label + f} value={f}>{f}</option>)}</optgroup>)}
            </select>
          </Row>
          <Row label="Taille">
            <NumberField value={px(s.fontSize)} step={1} min={1} suffix="px" onChange={(v) => style("font-size", `${v}px`, "taille du texte")} />
            <select value={String(Math.round((px(s.fontWeight) ?? 400) / 100) * 100)} onChange={(e) => style("font-weight", e.target.value, "graisse")} className="h-8 w-[104px] shrink-0 rounded-md border border-border bg-background px-1.5 text-[12.5px] outline-none">
              {WEIGHTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Row>
          <Row label="Interlettrage"><NumberField value={s.letterSpacing === "normal" ? 0 : px(s.letterSpacing)} step={0.5} suffix="px" onChange={(v) => style("letter-spacing", `${v}px`, "interlettrage")} /></Row>
          {!svg && <Row label="Interligne"><NumberField value={lineHeight(s.lineHeight, s.fontSize)} step={0.05} min={0.6} digits={2} onChange={(v) => style("line-height", String(v), "interligne")} /></Row>}
          {svg
            ? <Row label="Ancrage"><Segmented value={(s.textAnchor as "start" | "middle" | "end") ?? "start"} onChange={(v) => style("text-anchor", v, "ancrage du texte")} options={[{ value: "start", label: "Début" }, { value: "middle", label: "Milieu" }, { value: "end", label: "Fin" }]} /></Row>
            : <Row label="Alignement"><Segmented value={(s.textAlign === "start" ? "left" : s.textAlign) as "left" | "center" | "right"} onChange={(v) => style("text-align", v, "alignement")} options={[{ value: "left", label: "Gauche" }, { value: "center", label: "Centre" }, { value: "right", label: "Droite" }]} /></Row>}
        </>
      )}

      <Row label="Position">
        <div className="flex gap-1">
          {([["arrowleft", ArrowLeftIcon], ["arrowup", ArrowUpIcon], ["arrowdown", ArrowDownIcon], ["arrowright", ArrowRightIcon]] as const).map(([k, Icon]) => (
            <button key={k} onClick={(e) => ctl.onKey({ key: k, ctrl: false, shift: e.shiftKey, alt: false })} className={cn(smallBtn, "w-7 justify-center px-0")} title="Maj pour 10"><Icon className="h-3.5 w-3.5" /></button>
          ))}
        </div>
      </Row>
      <Hint>Glissez l'élément sur l'œuvre, ou flèches du clavier (Maj pour 10).</Hint>
      <div className="flex flex-wrap gap-1.5 pt-0.5">
        <button onClick={() => ctl.onKey({ key: "d", ctrl: true, shift: false, alt: false })} className={smallBtn} title="Ctrl D"><CopyIcon className="h-3.5 w-3.5" />Dupliquer</button>
        <button onClick={() => ctl.onKey({ key: "]", ctrl: true, shift: false, alt: false })} className={smallBtn} title="Ctrl ]"><SelectionForegroundIcon className="h-3.5 w-3.5" />Avancer</button>
        <button onClick={() => ctl.onKey({ key: "[", ctrl: true, shift: false, alt: false })} className={smallBtn} title="Ctrl ["><SelectionBackgroundIcon className="h-3.5 w-3.5" />Reculer</button>
        <button onClick={() => ctl.onKey({ key: "delete", ctrl: false, shift: false, alt: false })} className={cn(smallBtn, "hover:text-red-700")} title="Suppr"><TrashIcon className="h-3.5 w-3.5" />Supprimer</button>
      </div>
      <button onClick={() => ctl.ask({ target: sel.id ? `#${sel.id}` : sel.field ? `[data-field=${sel.field}]` : null, tag: sel.tag, text: sel.text.slice(0, 80), x: sel.box.x + sel.box.w / 2, y: sel.box.y + sel.box.h / 2 })} className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border text-[12.5px] hover:bg-accent">
        <ChatCircleDotsIcon className="h-4 w-4" />Demander à l'équipe pour cet élément
      </button>
    </Section>
  );
}

const short = (v: string) => (v.length > 28 ? `${v.slice(0, 27)}…` : v).replace(/\n/g, " ");
function lineHeight(lh: string | undefined, fs: string | undefined): number | null {
  const l = px(lh), f = px(fs);
  if (lh === "normal" || l === null) return 1.2;
  return f ? Math.round((l / f) * 100) / 100 : l;
}
function contrastHint(fg: string, bg: string | null): { ok: boolean; label: string } | null {
  if (!bg) return null;
  const r = contrast(fg, bg);
  return { ok: r >= 4.5, label: `${r.toFixed(1).replace(".", ",")}:1${r >= 7 ? ", excellent" : r >= 4.5 ? ", suffisant" : r >= 3 ? ", juste pour un grand titre" : ", insuffisant"}` };
}

export function fontChoices(ctl: StudioCtl, current?: string): Array<{ label: string; items: string[] }> {
  const brand = [ctl.project.brand?.fonts?.heading, ctl.project.brand?.fonts?.body].filter((f): f is string => !!f);
  const used = fontsUsed(ctl.draft.text, ctl.docKind ?? "svg").map((f) => f.family);
  const cur = (current ?? "").split(",")[0]?.trim().replace(/^["']|["']$/g, "");
  const groups: Array<{ label: string; items: string[] }> = [];
  const seen = new Set<string>();
  const add = (label: string, items: string[]) => { const list = items.filter((f) => f && !seen.has(f.toLowerCase())); list.forEach((f) => seen.add(f.toLowerCase())); if (list.length) groups.push({ label, items: list }); };
  add("Charte", brand);
  add("Dans l'œuvre", [...(cur ? [cur] : []), ...used]);
  add("Sans empattement", FONTS.filter((f) => f.kind === "sans").map((f) => f.family));
  add("Avec empattement", FONTS.filter((f) => f.kind === "serif").map((f) => f.family));
  add("Affiche", FONTS.filter((f) => f.kind === "display").map((f) => f.family));
  add("Chasse fixe et manuscrite", FONTS.filter((f) => f.kind === "mono" || f.kind === "hand").map((f) => f.family));
  return groups;
}

// ── Les textes ─────────────────────────────────────────────────────────────

export function TextsSection({ ctl, counts }: { ctl: StudioCtl; counts?: boolean }) {
  const list = useMemo(() => (ctl.docKind ? read(ctl.draft.text, ctl.docKind, (root) => texts(root), []) : []), [ctl.draft.text, ctl.docKind]);
  const sk = ctl.selPath?.join(".");
  if (!ctl.docKind) return null;
  return (
    <Section id="texts" title="Textes" aside={<span className="text-[11.5px] text-muted-foreground">{list.length}</span>}>
      {!list.length && <Hint>Aucun texte dans l'œuvre.</Hint>}
      {list.map((t) => (
        <div key={t.path.join(".")} className={cn("rounded-md", sk === t.path.join(".") && "ring-1 ring-[#6d5bd0]/50")}>
          <LiveText value={t.text} onFocus={() => ctl.selectPath(t.path)}
            onChange={(v) => ctl.editDoc((root) => { const e = at(root, t.path); if (!e) return false; setTextOf(e, v); }, `texte « ${short(v)} »`, `text:${t.path.join(".")}`)} />
          {counts && <div className="mt-0.5 text-right text-[11px] tabular-nums text-muted-foreground">{t.text.replace(/\n/g, "").length} car.</div>}
        </div>
      ))}
    </Section>
  );
}

// ── Les couleurs ───────────────────────────────────────────────────────────

export function ColorsSection({ ctl }: { ctl: StudioCtl }) {
  const text = ctl.draft.text;
  const pal = useMemo(() => palette(text), [text]);
  const brandHex = ctl.brand.map((c) => toHex(c.hex)?.hex).filter((h): h is string => !!h);
  const off = pal.filter((p) => brandHex.length && !brandHex.includes(p.hex)).length;
  return (
    <Section id="colors" title="Couleurs" aside={<span className="text-[11.5px] text-muted-foreground">{pal.length}</span>}>
      <div className="grid grid-cols-2 gap-1.5">
        {pal.map((p, i) => (
          <div key={i} className="flex min-w-0 items-center gap-1">
            <ColorField value={p.hex} brand={ctl.brand} label={`${p.hex} · ${p.count}`} onChange={(h) => h && ctl.draft.set(replaceColor(ctl.draft.text, p.hex, h), `couleur ${p.hex} → ${h}`, `pal:${i}`)} />
          </div>
        ))}
      </div>
      {brandHex.length > 0 ? (
        <div className="space-y-2 pt-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[11.5px] text-muted-foreground">Charte</span>
            {ctl.brand.map((c) => <span key={c.hex + c.name} title={`${c.name} ${c.hex}`}><Swatch hex={toHex(c.hex)?.hex ?? null} size={16} /></span>)}
          </div>
          <button disabled={!off} onClick={() => { const r = toBrand(text, brandHex); if (r.changes) ctl.draft.set(r.text, `${r.changes} couleur${r.changes > 1 ? "s" : ""} rapprochée${r.changes > 1 ? "s" : ""} de la charte`); }} className={cn(smallBtn, "w-full justify-center")}>
            Rapprocher les couleurs franches de la charte
          </button>
          <Hint>Les gris, noirs et blancs restent ; chaque teinte prend la couleur de la charte la plus proche.</Hint>
        </div>
      ) : <Hint>La charte du projet n'a pas encore de couleurs (onglet Charte).</Hint>}
    </Section>
  );
}

// ── La typographie ─────────────────────────────────────────────────────────

export function TypeSection({ ctl }: { ctl: StudioCtl }) {
  const text = ctl.draft.text;
  const kind = ctl.docKind;
  const used = useMemo(() => (kind ? fontsUsed(text, kind) : []), [text, kind]);
  if (!kind) return null;
  const choices = fontChoices(ctl);
  return (
    <Section id="type" title="Typographie" aside={<span className="text-[11.5px] text-muted-foreground">{used.length}</span>}>
      {!used.length && <Hint>L'œuvre n'indique aucune police : le navigateur prend la sienne.</Hint>}
      {used.map((f) => {
        const loaded = fontLoaded(text, f.family);
        return (
          <div key={f.family} className="space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[15px]" style={{ fontFamily: `'${f.family}', sans-serif` }}>{f.family}</span>
              <span className="shrink-0 text-[11px] text-muted-foreground">{f.count} usage{f.count > 1 ? "s" : ""}</span>
            </div>
            <select value="" onChange={(e) => e.target.value && ctl.draft.set(replaceFont(text, kind, f.family, e.target.value), `police ${f.family} → ${e.target.value}`)} className="h-8 w-full rounded-md border border-border bg-background px-1.5 text-[12.5px] outline-none">
              <option value="">Remplacer partout par…</option>
              {choices.map((g) => <optgroup key={g.label} label={g.label}>{g.items.filter((x) => x !== f.family).map((x) => <option key={g.label + x} value={x}>{x}</option>)}</optgroup>)}
            </select>
            {!loaded && (
              <button onClick={() => ctl.draft.set(importFont(text, kind, f.family), `police ${f.family} chargée`)} className="flex items-center gap-1.5 text-left text-[11.5px] text-amber-700 hover:underline dark:text-amber-400">
                <WarningIcon className="h-3.5 w-3.5 shrink-0" />Pas chargée par l'œuvre : l'export peut en prendre une autre. Charger
              </button>
            )}
          </div>
        );
      })}
    </Section>
  );
}

// ── Les repères ────────────────────────────────────────────────────────────

export function GuidesSection({ ctl }: { ctl: StudioCtl }) {
  const { view, setView, unit, kind } = ctl;
  return (
    <Section id="guides" title="Repères" aside={<Toggle checked={view.guides} onChange={(v) => setView({ guides: v })} label="" hint="Afficher les repères (G)" />} defaultOpen={kind === "technical" || kind === "print"}>
      <div className={cn("space-y-1", !view.guides && "opacity-50")}>
        <Toggle checked={view.grid} onChange={(v) => setView({ grid: v, guides: true })} label="Grille" />
        {view.grid && <Row label="Pas"><NumberField value={view.gridStep} min={1} step={unit === "mm" ? 1 : 4} suffix={unit} onChange={(v) => setView({ gridStep: v })} /></Row>}
        <Toggle checked={view.thirds} onChange={(v) => setView({ thirds: v, guides: true })} label="Tiers" />
        <Toggle checked={view.center} onChange={(v) => setView({ center: v, guides: true })} label="Axes centraux" />
        <Toggle checked={view.margins} onChange={(v) => setView({ margins: v, guides: true })} label="Marges" />
        {view.margins && <Row label="Marge"><NumberField value={view.margin} min={0} step={unit === "mm" ? 1 : 4} suffix={unit} onChange={(v) => setView({ margin: v })} /></Row>}
      </div>
      {kind === "print" && <Toggle checked={view.safe} onChange={(v) => setView({ safe: v })} label="Zone de sécurité 5 mm" hint="Rien d'important ne doit la franchir : la coupe peut décaler de 2 à 3 mm." />}
      {unit === "mm" && <Toggle checked={view.rulers} onChange={(v) => setView({ rulers: v })} label="Règles en millimètres" />}
    </Section>
  );
}

// ── Une marque en petit ────────────────────────────────────────────────────

export function useSettled<T>(value: T, ms = 400): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(t); }, [value, ms]);
  return v;
}

export function SmallSizesSection({ ctl }: { ctl: StudioCtl }) {
  const text = useSettled(ctl.draft.text);
  if (!isMark(ctl.artifact)) return null;
  const sizes = [16, 32, 64, 128];
  return (
    <Section id="small" title="En petit">
      {[["#ffffff", "Sur fond clair"], ["#16181d", "Sur fond foncé"]].map(([bg, label]) => (
        <div key={bg}>
          <div className="mb-1.5 text-[11.5px] text-muted-foreground">{label}</div>
          <div className="flex items-end gap-3 rounded-md border border-border p-2.5" style={{ background: bg }}>
            {sizes.map((s) => (
              <div key={s} className="flex flex-col items-center gap-1">
                <div style={{ width: s, height: s }}><ArtifactView artifact={ctl.artifact} content={text} thumb surface="transparent" /></div>
                <span className={cn("text-[10px] tabular-nums", bg === "#ffffff" ? "text-neutral-500" : "text-neutral-400")}>{s}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      <Hint>Une marque doit rester reconnaissable à 16 px, sur les deux fonds.</Hint>
    </Section>
  );
}

export type { Path };
