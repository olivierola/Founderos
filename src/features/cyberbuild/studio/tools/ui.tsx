import { useEffect, useRef, useState, type ReactNode } from "react";
import { CaretRightIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { fmt, toHex } from "./doc";

// Les commandes des outils du Studio : sobres, compactes, toutes au clavier.

const opened = new Map<string, boolean>();

export function Section({ id, title, aside, children, defaultOpen = true }: { id: string; title: string; aside?: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(opened.get(id) ?? defaultOpen);
  return (
    <section className="border-b border-border/60 last:border-b-0">
      <div className="flex h-10 items-center gap-2 px-3.5">
        <button onClick={() => { opened.set(id, !open); setOpen(!open); }} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12.5px] font-medium">
          <CaretRightIcon className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
          <span className="truncate">{title}</span>
        </button>
        {aside}
      </div>
      {open && <div className="space-y-2.5 px-3.5 pb-3.5">{children}</div>}
    </section>
  );
}

export function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex min-h-8 items-center gap-2">
      <span className="w-[76px] shrink-0 text-[12px] text-muted-foreground" title={hint}>{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{children}</div>
    </div>
  );
}

export const input = "h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-[12.5px] outline-none focus:border-foreground/30";
export const smallBtn = "inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-[12px] hover:bg-accent disabled:opacity-40";

/** Un nombre : on le tape, on le règle aux flèches (Maj pour ×10), ou on glisse sur son libellé. */
export function NumberField({ value, onChange, step = 1, min, max, suffix, label, digits = 2, className }: {
  value: number | null; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string; label?: string; digits?: number; className?: string;
}) {
  const [text, setText] = useState(value === null ? "" : fmt(value, digits));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value === null ? "" : fmt(value, digits)); }, [value, digits]);
  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const commit = (v: number) => { const c = clamp(Math.round(v / step) * step); onChange(Number(c.toFixed(6))); };
  const scrub = (e: React.PointerEvent) => {
    if (value === null) return;
    e.preventDefault();
    const x0 = e.clientX, v0 = value;
    const move = (ev: PointerEvent) => commit(v0 + Math.round((ev.clientX - x0) / 3) * step * (ev.shiftKey ? 10 : 1));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.style.cursor = ""; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    document.body.style.cursor = "ew-resize";
  };
  return (
    <div className={cn("flex h-8 min-w-0 flex-1 items-center rounded-md border border-border bg-background focus-within:border-foreground/30", className)}>
      {label && <span onPointerDown={scrub} className="cursor-ew-resize select-none pl-2 pr-1 text-[11px] text-muted-foreground" title="Glissez pour régler">{label}</span>}
      <input value={text} inputMode="decimal"
        onFocus={() => { focused.current = true; }}
        onBlur={() => { focused.current = false; setText(value === null ? "" : fmt(value, digits)); }}
        onChange={(e) => { setText(e.target.value); const v = Number(e.target.value.replace(",", ".").replace(/\s/g, "")); if (e.target.value.trim() && Number.isFinite(v)) onChange(clamp(v)); }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          const v = (value ?? 0) + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
          commit(v);
          setText(fmt(clamp(v), digits));
        }}
        className="h-full w-full min-w-0 bg-transparent px-1.5 text-[12.5px] tabular-nums outline-none" />
      {suffix && <span className="pr-2 text-[11px] text-muted-foreground">{suffix}</span>}
    </div>
  );
}

/** Une couleur : pastille, nuancier du système, saisie hexadécimale et teintes de la charte. */
export function ColorField({ value, onChange, brand = [], allowNone, label }: { value: string | null; onChange: (hex: string | null) => void; brand?: Array<{ name: string; hex: string }>; allowNone?: boolean; label?: string }) {
  const hex = value ? toHex(value)?.hex ?? null : null;
  const [text, setText] = useState(hex ?? "");
  useEffect(() => { setText(hex ?? ""); }, [hex]);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-background px-1.5 text-left text-[12px] hover:border-foreground/30">
          <Swatch hex={hex} />
          <span className="truncate font-mono text-[11.5px] text-muted-foreground">{label ?? (hex ?? (value && value !== "none" ? "dégradé" : "aucune"))}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 space-y-2.5 p-3">
        <div className="flex items-center gap-2">
          <input type="color" value={hex ?? "#ffffff"} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent p-0.5" />
          <input value={text} onChange={(e) => { setText(e.target.value); const h = toHex(e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`); if (h && /^#?[0-9a-f]{6}$/i.test(e.target.value)) onChange(h.hex); }}
            className={cn(input, "font-mono")} spellCheck={false} />
        </div>
        {brand.length > 0 && (
          <div>
            <div className="mb-1.5 text-[11px] text-muted-foreground">Charte</div>
            <div className="flex flex-wrap gap-1.5">
              {brand.map((c) => (
                <button key={c.hex + c.name} onClick={() => onChange(toHex(c.hex)?.hex ?? c.hex)} title={`${c.name} ${c.hex}`} className="rounded-full p-0.5 hover:ring-1 hover:ring-foreground/30"><Swatch hex={c.hex} size={20} /></button>
              ))}
            </div>
          </div>
        )}
        {allowNone && <button onClick={() => onChange(null)} className={smallBtn}>Aucune</button>}
      </PopoverContent>
    </Popover>
  );
}

export function Swatch({ hex, size = 18 }: { hex: string | null; size?: number }) {
  return (
    <span className="relative inline-block shrink-0 overflow-hidden rounded-[4px] border border-black/10" style={{ width: size, height: size, background: hex ?? "transparent" }}>
      {!hex && <span className="absolute left-1/2 top-[-20%] h-[140%] w-px rotate-45 bg-red-500" />}
    </span>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T | null; options: Array<{ value: T; label: ReactNode; hint?: string }>; onChange: (v: T) => void }) {
  return (
    <div className="flex h-8 min-w-0 flex-1 items-center rounded-md border border-border bg-background p-0.5">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} title={o.hint} aria-pressed={value === o.value}
          className={cn("flex h-full min-w-0 flex-1 items-center justify-center rounded-[5px] px-1.5 text-[12px] transition-colors", value === o.value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button onClick={() => onChange(!checked)} aria-pressed={checked} aria-label={label || hint} title={hint} className={cn("flex h-7 items-center justify-between gap-2 text-left text-[12.5px]", label ? "w-full" : "shrink-0")}>
      {label && <span className={cn("truncate", !checked && "text-muted-foreground")}>{label}</span>}
      <span className={cn("relative h-4 w-7 shrink-0 rounded-full transition-colors", checked ? "bg-foreground" : "bg-muted-foreground/30")}>
        <span className={cn("absolute top-0.5 h-3 w-3 rounded-full bg-background transition-all", checked ? "left-3.5" : "left-0.5")} />
      </span>
    </button>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-[12px] leading-relaxed text-muted-foreground">{children}</p>;
}

export function ToolButton({ label, shortcut, active, onClick, children, disabled }: { label: string; shortcut?: string; active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active}
          className={cn("grid h-8 w-8 place-items-center rounded-md transition-colors disabled:opacity-35", active ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}{shortcut ? <span className="ml-2 font-mono text-[11px] opacity-60">{shortcut}</span> : null}</TooltipContent>
    </Tooltip>
  );
}

/** Une zone de texte qui grandit avec son contenu. */
export function GrowText({ value, onChange, onFocus, autoFocus, placeholder, className, mono, rows = 1 }: { value: string; onChange: (v: string) => void; onFocus?: () => void; autoFocus?: boolean; placeholder?: string; className?: string; mono?: boolean; rows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 420)}px`;
  }, [value]);
  useEffect(() => { if (autoFocus) { ref.current?.focus(); ref.current?.select(); } }, [autoFocus]);
  return (
    <textarea ref={ref} value={value} rows={rows} spellCheck={!mono} placeholder={placeholder} onFocus={onFocus} onChange={(e) => onChange(e.target.value)}
      className={cn("w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-[12.5px] leading-snug outline-none scrollbar-hide focus:border-foreground/30", mono && "font-mono text-[12px]", className)} />
  );
}
