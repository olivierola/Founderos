import { useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { fmt, parseScale } from "./doc";
import { safeZones } from "./studios";
import type { StudioCtl } from "./useStudio";

// Ce qui se pose sur le plan de travail, à l'échelle de l'œuvre : repères,
// zones sûres, règles, mesure, et les problèmes relevés par les contrôles.

const INK = "rgba(109,91,208,0.55)";
const FAINT = "rgba(109,91,208,0.22)";

/** L'échelle du dessin : saisie à la main, sinon lue dans le champ « echelle » du cartouche. */
export function drawingRatio(ctl: StudioCtl): number | null {
  if (ctl.view.ratio) return ctl.view.ratio;
  const m = ctl.draft.text.match(/data-field=["']echelle["'][^>]*>(?:\s*<tspan[^>]*>)?([^<]*)/);
  // Sinon une mention « Échelle 1:10 » écrite quelque part sur le plan.
  return parseScale(m?.[1]) ?? parseScale(ctl.draft.text.match(/[ÉE]CHELLE\s*:?\s*(\d+(?:[.,]\d+)?\s*[:/]\s*\d+(?:[.,]\d+)?)/i)?.[1]);
}

export function ArtOverlays({ ctl, scale, showIssues }: { ctl: StudioCtl; scale: number; showIssues: boolean }) {
  const { view, size, pxPerMm, unit, artifact } = ctl;
  const { w, h } = size;
  const k = pxPerMm ?? 1;
  const zones = useMemo(() => (ctl.kind === "marketing" && view.safe ? safeZones(artifact.preset, w, h) : []), [ctl.kind, view.safe, artifact.preset, w, h]);
  const issues = showIssues ? ctl.checks.issues ?? [] : [];

  const lines: Array<{ x1: number; y1: number; x2: number; y2: number; strong?: boolean; dash?: boolean }> = [];
  if (view.guides && view.grid) {
    const step = Math.max(1, view.gridStep) * k;
    if (step * scale >= 4) {
      for (let i = 1, x = step; x < w; x += step, i++) lines.push({ x1: x, y1: 0, x2: x, y2: h, strong: i % 5 === 0 });
      for (let i = 1, y = step; y < h; y += step, i++) lines.push({ x1: 0, y1: y, x2: w, y2: y, strong: i % 5 === 0 });
    }
  }
  if (view.guides && view.thirds) [1, 2].forEach((i) => { lines.push({ x1: (w * i) / 3, y1: 0, x2: (w * i) / 3, y2: h, strong: true }); lines.push({ x1: 0, y1: (h * i) / 3, x2: w, y2: (h * i) / 3, strong: true }); });
  if (view.guides && view.center) { lines.push({ x1: w / 2, y1: 0, x2: w / 2, y2: h, dash: true, strong: true }); lines.push({ x1: 0, y1: h / 2, x2: w, y2: h / 2, dash: true, strong: true }); }
  const margin = view.guides && view.margins ? view.margin * k : 0;
  const printSafe = ctl.kind === "print" && view.safe ? 5 * k : 0;

  return (
    <>
      <svg className="pointer-events-none absolute inset-0 z-[5] h-full w-full" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
        {lines.map((l, i) => <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.strong ? INK : FAINT} strokeWidth={l.strong ? 1 : 0.75} strokeDasharray={l.dash ? "6 4" : undefined} vectorEffect="non-scaling-stroke" />)}
        {margin > 0 && <rect x={margin} y={margin} width={Math.max(0, w - 2 * margin)} height={Math.max(0, h - 2 * margin)} fill="none" stroke={INK} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        {printSafe > 0 && <rect x={printSafe} y={printSafe} width={w - 2 * printSafe} height={h - 2 * printSafe} fill="none" stroke="rgba(220,38,38,0.7)" strokeWidth={1} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
        {zones.map((z, i) => <rect key={i} x={z.x} y={z.y} width={z.w} height={z.h} fill={z.h <= 2 ? "rgba(220,38,38,0.8)" : "rgba(220,38,38,0.12)"} stroke={z.h <= 2 ? undefined : "rgba(220,38,38,0.45)"} strokeWidth={1} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />)}
        {issues.map((it, i) => it.box && (
          <rect key={i} x={it.box.x * w} y={it.box.y * h} width={it.box.w * w} height={it.box.h * h} rx={2}
            fill={ctl.checks.hover === i ? (it.level === "major" ? "rgba(217,119,6,0.16)" : "rgba(100,116,139,0.14)") : "none"}
            stroke={it.level === "major" ? "rgb(217,119,6)" : "rgb(100,116,139)"} strokeWidth={ctl.checks.hover === i ? 2 : 1.25} strokeDasharray={it.level === "major" ? undefined : "4 3"} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      {zones.filter((z) => z.label && z.h > 2).map((z, i) => (
        <span key={i} className="pointer-events-none absolute z-[6] rounded bg-white/90 px-1.5 py-0.5 text-[10.5px] text-red-700" style={{ left: `${((z.x + 6) / w) * 100}%`, top: `${((z.y + 6) / h) * 100}%` }}>{z.label}</span>
      ))}
      {zones.filter((z) => z.label && z.h <= 2).map((z, i) => (
        <span key={i} className="pointer-events-none absolute z-[6] -translate-y-full rounded bg-white/90 px-1.5 py-0.5 text-[10.5px] text-red-700" style={{ left: 6, top: `${(z.y / h) * 100}%` }}>{z.label}</span>
      ))}
      {printSafe > 0 && <span className="pointer-events-none absolute z-[6] rounded bg-white/90 px-1 text-[10px] text-red-700" style={{ left: printSafe * scale + 4, top: printSafe * scale + 4 }}>Zone de sécurité 5 mm</span>}
      {view.rulers && unit === "mm" && <Rulers ctl={ctl} scale={scale} />}
      {view.measure && <Measure ctl={ctl} />}
    </>
  );
}

/** Les règles en millimètres, le long du haut et de la gauche du plan de travail, avec la position du curseur. */
function Rulers({ ctl, scale }: { ctl: StudioCtl; scale: number }) {
  const k = ctl.pxPerMm ?? 1;
  const W = ctl.size.w * scale, H = ctl.size.h * scale;
  const mmW = ctl.size.w / k, mmH = ctl.size.h / k;
  const per = k * scale;
  const step = [1, 2, 5, 10, 20, 50, 100, 200].find((s) => s * per >= 6) ?? 500;
  const major = [5, 10, 20, 50, 100, 200, 500, 1000].find((s) => s % step === 0 && s * per >= 42) ?? step * 10;
  const ticks = (len: number) => { const out: number[] = []; for (let v = 0; v <= len + 1e-6; v += step) out.push(Math.round(v * 1000) / 1000); return out; };
  const p = ctl.pointer;
  return (
    <>
      <svg className="pointer-events-none absolute left-0 z-[6]" style={{ top: -18, width: W, height: 16 }} aria-hidden>
        <rect width={W} height={16} fill="hsl(var(--background))" opacity={0.92} />
        {ticks(mmW).map((v) => { const x = v * per; const big = Math.abs(v % major) < 1e-6; return <g key={v}><line x1={x} x2={x} y1={big ? 4 : 11} y2={16} stroke="currentColor" strokeOpacity={big ? 0.55 : 0.3} />{big && v > 0 && <text x={x + 2} y={9} fontSize={8.5} fill="currentColor" fillOpacity={0.6}>{v}</text>}</g>; })}
        {p && <line x1={p.x * scale} x2={p.x * scale} y1={0} y2={16} stroke="#6d5bd0" strokeWidth={1.5} />}
      </svg>
      <svg className="pointer-events-none absolute top-0 z-[6]" style={{ left: -18, width: 16, height: H }} aria-hidden>
        <rect width={16} height={H} fill="hsl(var(--background))" opacity={0.92} />
        {ticks(mmH).map((v) => { const y = v * per; const big = Math.abs(v % major) < 1e-6; return <g key={v}><line y1={y} y2={y} x1={big ? 4 : 11} x2={16} stroke="currentColor" strokeOpacity={big ? 0.55 : 0.3} />{big && v > 0 && <text x={9} y={y + 2} fontSize={8.5} fill="currentColor" fillOpacity={0.6} transform={`rotate(-90 9 ${y + 2})`}>{v}</text>}</g>; })}
        {p && <line y1={p.y * scale} y2={p.y * scale} x1={0} x2={16} stroke="#6d5bd0" strokeWidth={1.5} />}
      </svg>
    </>
  );
}

/** La mesure : on tire un trait sur l'œuvre (Maj pour le garder droit) ; longueur sur le papier et en vrai selon l'échelle. */
function Measure({ ctl }: { ctl: StudioCtl }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seg, setSeg] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const drawing = useRef(false);
  const { w, h } = ctl.size;
  const k = ctl.pxPerMm ?? 1;
  const ratio = drawingRatio(ctl);
  const at = (e: React.PointerEvent, from?: { x: number; y: number }) => {
    const r = ref.current!.getBoundingClientRect();
    let x = ((e.clientX - r.left) / r.width) * w, y = ((e.clientY - r.top) / r.height) * h;
    if (from && e.shiftKey) { if (Math.abs(x - from.x) > Math.abs(y - from.y)) y = from.y; else x = from.x; }
    return { x, y };
  };
  const len = seg ? Math.hypot(seg.b.x - seg.a.x, seg.b.y - seg.a.y) / k : 0;
  const label = seg && len > 0 ? (ctl.unit === "mm" ? `${fmt(len, 1)} mm${ratio && ratio !== 1 ? ` · réel ${realLength(len * ratio)}` : ""}` : `${fmt(len, 0)} px`) : null;
  return (
    <div ref={ref} className="absolute inset-0 z-[7] cursor-crosshair"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const p = at(e); setSeg({ a: p, b: p }); }}
      onPointerMove={(e) => { if (drawing.current && seg) setSeg({ a: seg.a, b: at(e, seg.a) }); const p = at(e); ctl.setPointer(p); }}
      onPointerUp={() => { drawing.current = false; }}
      onPointerLeave={() => ctl.setPointer(null)}>
      {seg && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          <line x1={seg.a.x} y1={seg.a.y} x2={seg.b.x} y2={seg.b.y} stroke="#6d5bd0" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          {[seg.a, seg.b].map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={3} fill="#6d5bd0" vectorEffect="non-scaling-stroke" />)}
        </svg>
      )}
      {label && seg && (
        <span className={cn("pointer-events-none absolute -translate-x-1/2 -translate-y-[140%] whitespace-nowrap rounded bg-[#6d5bd0] px-1.5 py-0.5 font-mono text-[11px] text-white")}
          style={{ left: `${(((seg.a.x + seg.b.x) / 2) / w) * 100}%`, top: `${(((seg.a.y + seg.b.y) / 2) / h) * 100}%` }}>{label}</span>
      )}
    </div>
  );
}

export function realLength(mm: number): string {
  if (mm >= 1000) return `${fmt(mm / 1000, 2)} m`;
  if (mm >= 100) return `${fmt(mm / 10, 1)} cm`;
  return `${fmt(mm, 1)} mm`;
}
