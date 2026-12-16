import { useEffect, useRef, useState } from "react";
import { Chip, Container, Section } from "./VxKit";

/* ══ The isometric floor ══════════════════════════════════════════════════════
   (30/11/2026) What the product does is hard to photograph: a collaborator
   reads where the data lives, stops in front of you before it writes, and
   leaves a trace. So we DRAW it, as one floor seen from above at an angle,
   with four stations and a single piece of work crossing them.

   Everything here is geometry, not a 3D engine: a 2:1 isometric projection
   (`iso`) turns grid coordinates into screen points, and a prism is three
   polygons — a top face and the two that face the viewer. No WebGL, no
   library, one inline <svg> of a few kilobytes that scales to any width.

   The motion is plain CSS. The keyframes are GENERATED below, because the
   travelling cube's stops are the projected station points and nobody should
   have to keep a stylesheet in sync with a coordinate by hand. The scene
   pauses when it is off screen, and stops entirely under
   `prefers-reduced-motion`, where it settles on the station that matters —
   the one where the work waits for you. */

// ── The projection ──────────────────────────────────────────────────────────
/** Half-width and half-height of a floor tile (2:1), and the height of one
 *  unit of elevation. */
const TW = 86;
const TH = 43;
const TZ = 34;
/** Where the grid origin lands in the 1200 × 545 canvas. Measured, not
 *  guessed: these two put the floor's left and right corners at equal
 *  margins and leave just enough air above for the green light. */
const OX = 518;
const OY = 60;

type P = [number, number];

const iso = (x: number, y: number, z = 0): P => [OX + (x - y) * TW, OY + (x + y) * TH - z * TZ];
const r2 = (n: number) => Math.round(n * 10) / 10;
const poly = (ps: P[]) => ps.map(([x, y]) => `${r2(x)},${r2(y)}`).join(" ");

// ── The palettes ────────────────────────────────────────────────────────────
/** Three faces per solid: the top catches the light, the left face is the
 *  body colour, the right face is its shadow. Flat fills only — no gradient,
 *  no blur, which is the rule for the whole site. */
interface Faces { top: string; left: string; right: string }
const WHITE: Faces = { top: "#ffffff", left: "#e8e7fa", right: "#d4d1f0" };
const BLUE: Faces = { top: "#6c64f3", left: "#b6abff", right: "#3a31d4" };
const INK: Faces = { top: "#242c46", left: "#131a31", right: "#090d1c" };
const LIME: Faces = { top: "#d9fa63", left: "#eef35f", right: "#a3cf13" };

function Prism({ x, y, w, d, h, z = 0, faces, edge, className, style }: {
  x: number; y: number; w: number; d: number; h: number; z?: number;
  faces: Faces; /** A hairline, for the pale solids that would vanish. */ edge?: string;
  className?: string; style?: React.CSSProperties;
}) {
  const x0 = x - w / 2;
  const x1 = x + w / 2;
  const y0 = y - d / 2;
  const y1 = y + d / 2;
  const t = z + h;
  const stroke = edge ? { stroke: edge, strokeWidth: 1, strokeLinejoin: "round" as const } : undefined;
  return (
    <g className={className} style={style}>
      <polygon points={poly([iso(x0, y0, t), iso(x1, y0, t), iso(x1, y1, t), iso(x0, y1, t)])} fill={faces.top} {...stroke} />
      <polygon points={poly([iso(x0, y1, t), iso(x1, y1, t), iso(x1, y1, z), iso(x0, y1, z)])} fill={faces.left} {...stroke} />
      <polygon points={poly([iso(x1, y0, t), iso(x1, y1, t), iso(x1, y1, z), iso(x1, y0, z)])} fill={faces.right} {...stroke} />
    </g>
  );
}

/** L'anneau d'une etape : il ENTOURE la station sur le sol. La version
 *  precedente posait une dalle citron SUR le bloc, ce qui l'effacait. */
function Ring({ x, y, w, d, className }: { x: number; y: number; w: number; d: number; className?: string }) {
  return (
    <polygon
      className={className}
      points={poly([iso(x - w / 2, y - d / 2, SLAB.h), iso(x + w / 2, y - d / 2, SLAB.h), iso(x + w / 2, y + d / 2, SLAB.h), iso(x - w / 2, y + d / 2, SLAB.h)])}
      fill="none" stroke="#a8d417" strokeWidth={3} strokeLinejoin="round"
    />
  );
}

/** The flat lozenge a solid drops on the floor. A real shadow would need a
 *  blur; this is the floor tile it covers, darkened. */
function Shade({ x, y, w, d }: { x: number; y: number; w: number; d: number }) {
  return (
    <polygon
      points={poly([iso(x - w / 2, y - d / 2), iso(x + w / 2, y - d / 2), iso(x + w / 2, y + d / 2), iso(x - w / 2, y + d / 2)])}
      fill="rgba(0,0,0,0.10)"
    />
  );
}

// ── The floor and its four stations ─────────────────────────────────────────
const SLAB = { x0: -0.2, x1: 6.2, y0: 0.3, y1: 3.8, h: 0.16 };

/** The four stops, along one diagonal of the floor. */
const STOP = {
  brief: { x: 0.7, y: 3.2 },
  context: { x: 2.2, y: 2.4 },
  /** Where the work WAITS — a step short of the gate, not under it. */
  hold: { x: 3.35, y: 1.79 },
  gate: { x: 3.7, y: 1.6 },
  record: { x: 5.2, y: 0.8 },
};

/** The height the travelling cube flies at: above the floor, below the
 *  gate's lintel, so it passes through the gate rather than over it. */
const FLY = 0.62;

/** A station's screen offset, for a `translate()` that starts at the grid
 *  origin — which is where the cube is drawn. */
const at = (s: { x: number; y: number }): string => {
  const [sx, sy] = iso(s.x, s.y, FLY);
  const [ox, oy] = iso(0, 0, FLY);
  return `translate(${r2(sx - ox)}px, ${r2(sy - oy)}px)`;
};

/* ── The timeline ───────────────────────────────────────────────────────────
   One pass is 13 s, and every animation below reads from the same percentages
   so the cube, the lit station and the caption underneath never drift. */
const CYCLE = "13s";
const WINDOW: Array<[number, number]> = [
  [0, 24],   // the brief
  [24, 48],  // the context
  [48, 66],  // the approval
  [66, 97],  // the record
];

/** Opacity that rises at the start of a window and falls at its end. */
function lit(name: string, [a, b]: [number, number]): string {
  return `@keyframes ${name}{0%,${a}%{opacity:0}${a + 3}%,${b - 3}%{opacity:1}${b}%,100%{opacity:0}}`;
}

const CSS = [
  // The work itself, crossing the floor.
  `@keyframes vx-iso-run{`,
  `0%{opacity:0;transform:${at(STOP.brief)}}`,
  `4%{opacity:1;transform:${at(STOP.brief)}}`,
  `24%{transform:${at(STOP.context)}}`,
  `30%{transform:${at(STOP.context)}}`,
  `48%{transform:${at(STOP.hold)}}`,
  `64%{transform:${at(STOP.hold)}}`,
  `80%{opacity:1;transform:${at(STOP.record)}}`,
  `89%{opacity:0;transform:${at(STOP.record)}}`,
  `100%{opacity:0;transform:${at(STOP.record)}}`,
  `}`,
  // The four stations light in turn, and so do the four captions. The caption
  // animates ordinary properties — a border colour and a disc — rather than a
  // custom property, which only some engines interpolate.
  ...WINDOW.map((w, i) => lit(`vx-iso-lit-${i}`, w)),
  ...WINDOW.map(([a, b], i) =>
    `@keyframes vx-iso-cap-${i}{0%{border-color:rgba(0,0,0,0.12)}${a}%{border-color:rgba(0,0,0,0.12)}` +
    `${a + 3}%{border-color:#eef35f}${b - 3}%{border-color:#eef35f}${b}%{border-color:rgba(0,0,0,0.12)}` +
    `100%{border-color:rgba(0,0,0,0.12)}}`),
  ...WINDOW.map(([a, b], i) =>
    `@keyframes vx-iso-dot-${i}{0%{background:#26292d}${a}%{background:#26292d}` +
    `${a + 3}%{background:#eef35f}${b - 3}%{background:#eef35f}${b}%{background:#26292d}` +
    `100%{background:#26292d}}`),
  // The green light you give, over the gate.
  `@keyframes vx-iso-ok{0%,50%{opacity:0;transform:translateY(10px) scale(.6)}55%,64%{opacity:1;transform:none}69%,100%{opacity:0;transform:none}}`,
  // The three lines the run leaves in the record.
  ...[0, 1, 2].map((i) => `@keyframes vx-iso-line-${i}{0%,${84 + i * 4}%{opacity:0}${87 + i * 4}%,99%{opacity:1}100%{opacity:0}}`),
  // The route, flowing very slowly under everything.
  `@keyframes vx-iso-route{to{stroke-dashoffset:-28}}`,
  // Every moving part, driven by the same clock.
  `.vx-iso-run{animation:vx-iso-run ${CYCLE} cubic-bezier(.65,0,.35,1) infinite}`,
  ...WINDOW.map((_, i) => `.vx-iso-lit-${i}{animation:vx-iso-lit-${i} ${CYCLE} linear infinite;opacity:0}`),
  ...WINDOW.map((_, i) => `.vx-iso-cap-${i}{animation:vx-iso-cap-${i} ${CYCLE} linear infinite}`),
  ...WINDOW.map((_, i) => `.vx-iso-dot-${i}{animation:vx-iso-dot-${i} ${CYCLE} linear infinite}`),
  `.vx-iso-ok{animation:vx-iso-ok ${CYCLE} cubic-bezier(.34,1.3,.64,1) infinite;opacity:0;transform-box:fill-box;transform-origin:center}`,
  ...[0, 1, 2].map((i) => `.vx-iso-line-${i}{animation:vx-iso-line-${i} ${CYCLE} linear infinite;opacity:0}`),
  `.vx-iso-route{animation:vx-iso-route 2.4s linear infinite}`,
  // Off screen, nothing runs.
  `.vx-iso[data-run="off"] *{animation-play-state:paused!important}`,
  // Asked for stillness, the scene holds on the step that matters: the work
  // stopped in front of you, waiting for a yes.
  `@media (prefers-reduced-motion:reduce){`,
  `.vx-iso *{animation:none!important}`,
  `.vx-iso .vx-iso-run{opacity:1;transform:${at(STOP.hold)}}`,
  `.vx-iso .vx-iso-ok{opacity:1}`,
  `.vx-iso .vx-iso-lit-2{opacity:1}`,
  `.vx-iso [class*="vx-iso-line"]{opacity:1}`,
  `.vx-iso .vx-iso-cap-2{border-color:#eef35f}`,
  `.vx-iso .vx-iso-dot-2{background:#eef35f}`,
  `}`,
].join("");

// ── The captions, in step with the floor ────────────────────────────────────
const CAPS = [
  { k: "Brief", b: "A request arrives — from a chat, a schedule, or your own API." },
  { k: "Context", b: "It reads your documents and systems where they already live." },
  { k: "Approval", b: "Before any write, it stops with the exact call it wants to make." },
  { k: "Record", b: "Arguments, result and duration, kept for every call it made." },
];

export function VxIso() {
  const ref = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState(false);

  // Une scène qui tourne derrière le pied de page ne sert personne : elle
  // s'arrête dès qu'elle quitte l'écran.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setRun(true);
      return;
    }
    const io = new IntersectionObserver((es) => setRun(es.some((e) => e.isIntersecting)), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <Section>
      <Container>
        <div data-rise className="mx-auto flex max-w-[760px] flex-col items-center text-center">
          <Chip>One run, end to end</Chip>
          <h2 className="vx-h2 mt-6 text-balance">
            One floor, four stops, <span className="text-[color:var(--vx-ghost)]">nothing off the record.</span>
          </h2>
          <p className="vx-lead mt-5 max-w-[56ch] text-pretty">
            Every piece of work a collaborator does crosses the same four stations. You own the third one.
          </p>
        </div>

        <div ref={ref} data-rise data-run={run ? "on" : "off"} className="vx-iso mt-14">
          <style dangerouslySetInnerHTML={{ __html: CSS }} />
          <div className="vx-panel -mx-2 bg-[var(--vx-soft)] px-1 py-5 sm:mx-0 sm:px-6 sm:py-8">
            <svg
              viewBox="160 50 880 460"
              className="block h-auto w-full"
              role="img"
              aria-label="An isometric floor with four stations: a brief arrives, the collaborator reads your systems, it stops at an approval gate, and the run lands in the record."
            >
              {/* ── Le plateau, et sa trame ── */}
              <Prism x={(SLAB.x0 + SLAB.x1) / 2} y={(SLAB.y0 + SLAB.y1) / 2}
                w={SLAB.x1 - SLAB.x0} d={SLAB.y1 - SLAB.y0} h={SLAB.h} faces={WHITE} />
              <g stroke="rgba(0,0,0,0.08)" strokeWidth={1} fill="none">
                {[0, 1, 2, 3, 4, 5, 6].map((x) => {
                  const a = iso(x, SLAB.y0, SLAB.h);
                  const b = iso(x, SLAB.y1, SLAB.h);
                  return <line key={`x${x}`} x1={r2(a[0])} y1={r2(a[1])} x2={r2(b[0])} y2={r2(b[1])} />;
                })}
                {[1, 2, 3].map((y) => {
                  const a = iso(SLAB.x0, y, SLAB.h);
                  const b = iso(SLAB.x1, y, SLAB.h);
                  return <line key={`y${y}`} x1={r2(a[0])} y1={r2(a[1])} x2={r2(b[0])} y2={r2(b[1])} />;
                })}
              </g>

              {/* ── La route : du brief au registre, en pointillé ── */}
              <polyline
                className="vx-iso-route"
                points={poly([
                  iso(STOP.brief.x, STOP.brief.y, SLAB.h),
                  iso(STOP.context.x, STOP.context.y, SLAB.h),
                  iso(STOP.gate.x, STOP.gate.y, SLAB.h),
                  iso(STOP.record.x, STOP.record.y, SLAB.h),
                ])}
                fill="none" stroke="rgba(0,0,0,0.22)" strokeWidth={2}
                strokeDasharray="6 8" strokeLinecap="round"
              />

              {/* ── 01 · Le brief : un plateau blanc, et la demande dessus ── */}
              <g>
                <Shade x={STOP.brief.x} y={STOP.brief.y} w={1.25} d={1.25} />
                <Prism x={STOP.brief.x} y={STOP.brief.y} w={1.1} d={1.1} h={0.26} z={SLAB.h}
                  faces={WHITE} edge="rgba(0,0,0,0.18)" />
                {/* La demande elle-meme, posee sur le plateau. */}
                <Prism x={STOP.brief.x} y={STOP.brief.y} w={0.44} d={0.44} h={0.16} z={SLAB.h + 0.26} faces={BLUE} />
                <Ring className="vx-iso-lit-0" x={STOP.brief.x} y={STOP.brief.y} w={1.4} d={1.4} />
              </g>

              {/* ── 02 · Le contexte : trois dalles, vos systèmes ── */}
              <g>
                <Shade x={STOP.context.x} y={STOP.context.y} w={1.25} d={1.25} />
                {[0, 1, 2].map((i) => (
                  <Prism key={i} x={STOP.context.x} y={STOP.context.y} w={1.05 - i * 0.12} d={1.05 - i * 0.12}
                    h={0.17} z={SLAB.h + i * 0.24} faces={BLUE} />
                ))}
                <Ring className="vx-iso-lit-1" x={STOP.context.x} y={STOP.context.y} w={1.4} d={1.4} />
              </g>

              {/* ── 03 · Le passage : deux montants, un linteau citron ──
                  Le cube s'arrête AVANT, et ne franchit qu'une fois la coche
                  allumée : c'est tout le produit en une image. */}
              <g>
                <Shade x={STOP.gate.x} y={STOP.gate.y} w={0.4} d={1.35} />
                <Prism x={STOP.gate.x} y={STOP.gate.y - 0.52} w={0.2} d={0.2} h={1.25} z={SLAB.h} faces={INK} />
              </g>

              {/* ── 04 · Le registre : un bloc d'encre, ses lignes au-dessus ── */}
              <g>
                <Shade x={STOP.record.x} y={STOP.record.y} w={1.25} d={1.25} />
                <Prism x={STOP.record.x} y={STOP.record.y} w={1.1} d={1.1} h={0.3} z={SLAB.h} faces={INK} />
                {/* Trois lignes a plat sur le dessus du bloc : elles s'ecrivent
                    une a une quand le cube s'est efface dedans. */}
                {[0, 1, 2].map((i) => (
                  <Prism key={i} className={`vx-iso-line-${i}`}
                    x={STOP.record.x} y={STOP.record.y + (i - 1) * 0.3} w={0.78} d={0.1} h={0.04}
                    z={SLAB.h + 0.3} faces={LIME} />
                ))}
                <Ring className="vx-iso-lit-3" x={STOP.record.x} y={STOP.record.y} w={1.4} d={1.4} />
              </g>

              {/* ── Le travail en cours, qui traverse le plateau ── */}
              <Prism className="vx-iso-run" x={0} y={0} w={0.46} d={0.46} h={0.46} faces={LIME} edge="rgba(0,0,0,0.25)" />

              {/* ── Le second montant et le linteau, PEINTS APRÈS le cube : le
                  passage se referme devant lui, ce qui le place dedans. ── */}
              <g>
                <Prism x={STOP.gate.x} y={STOP.gate.y + 0.52} w={0.2} d={0.2} h={1.25} z={SLAB.h} faces={INK} />
                {/* Le linteau est d'ENCRE, pas citron : vu a la capture, un
                    linteau citron avalait le cube citron qui attend dessous.
                    Le vert ne reste que sur ce qui bouge et sur votre accord. */}
                <Prism x={STOP.gate.x} y={STOP.gate.y} w={0.2} d={1.24} h={0.14} z={SLAB.h + 1.25} faces={INK} />
                <Ring className="vx-iso-lit-2" x={STOP.gate.x} y={STOP.gate.y} w={0.62} d={1.5} />
              </g>

              {/* ── Le feu vert : votre accord, au-dessus du passage ──
                  Deux groupes imbriqués, et non un seul : une transformation
                  CSS REMPLACE l'attribut `transform` d'un élément SVG, donc
                  l'animation effacerait le placement si les deux vivaient au
                  même endroit. Le groupe extérieur pose, l'intérieur bouge. */}
              <g transform={`translate(${r2(iso(STOP.gate.x, STOP.gate.y, SLAB.h + 1.6)[0])} ${r2(iso(STOP.gate.x, STOP.gate.y, SLAB.h + 1.6)[1])})`}>
                <g className="vx-iso-ok">
                  <circle r={26} fill="#eef35f" />
                  <path d="M -10 1 L -3 8 L 11 -7" fill="none" stroke="#0a0e1f" strokeWidth={4}
                    strokeLinecap="round" strokeLinejoin="round" />
                </g>
              </g>
            </svg>
          </div>

          {/* ── Les quatre légendes, au pas de la scène ── */}
          <ol className="mt-10 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
            {CAPS.map((c, i) => (
              <li
                key={c.k}
                // Le filet du haut et la pastille s'allument pendant la fenêtre
                // de l'étape, sur la même horloge que la scène — sans qu'un
                // état React ne traverse la page soixante fois par minute.
                className={`vx-iso-cap-${i} border-t border-[rgba(0,0,0,0.12)] pt-5`}
              >
                <span className="flex items-center gap-2.5">
                  <span className={`vx-iso-dot-${i} grid h-6 w-6 place-items-center rounded-full bg-[color:var(--vx-raised)] text-[11px] font-semibold tabular-nums text-[color:var(--vx-text)]`}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span className="text-[17px] font-medium tracking-[-0.02em]">{c.k}</span>
                </span>
                <p className="vx-body-s mt-3">{c.b}</p>
              </li>
            ))}
          </ol>
        </div>
      </Container>
    </Section>
  );
}

export default VxIso;
