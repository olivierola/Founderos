/* ══ The swarm ═══════════════════════════════════════════════════════════════
   The particle field of the Swarm register, after swarm-ai.framer.website.

   15/12/2026, rewritten after measuring the reference (the user: "elles sont
   trop animées dans cyber, contrairement à la référence où les animations sont
   plus douces, avec des couleurs plus soft"). The first engine ran every
   stroke as a small physics body: pulled by a spring, pushed by a curl field,
   turned along its own speed, so the whole field swarmed and twitched. The
   reference does the opposite, and so does this one:

   - every dash has a HOME: a place, an angle and a size, computed once per
     shape. The angle follows the form (the contour of a glyph, the tangent of
     a loop, the surface of the head), so a shape reads like an engraving;
   - at rest a dash only BREATHES around its home, a few pixels on a slow
     sum of sines (a cycle of about half a minute); small specks breathe more
     than the dashes of the shape;
   - motion happens at moments: the shape gathers from a scattered field
     when it first comes into view, or as it scrolls in, and flies from one
     shape to the next, each dash a little after the previous one, with a
     swirl around the centre;
   - the cursor opens a RING: dashes on its band are pushed out by a couple
     of dozen pixels, turn outward, grow a little and take the colour; the
     ring follows the pointer with a lag and fades when it stops;
   - colour: most dashes are the ground's ink (near white at night, near
     black by day); about a quarter take the palette, picked from a slow
     colour wave that crosses the canvas. Three colours, softened at night.

   Canvas 2D, one path per colour and width per frame: a page can hold many
   fields (every app header has one) without running out of WebGL contexts. */

import { headPoints, type HeadPoint } from "./head";

/** The palette, warm to cold: orange, pink, blue violet (the reference's day
    colours). At night each is mixed toward white, as on the reference. */
export const SWARM_RAMP = ["#ff9a1f", "#ff2e63", "#3a28ff"] as const;
export const SWARM_INK = "#0b0c13";
export const SWARM_PAPER = "#f1f2f6";

export type SwarmShape =
  | { kind: "flow" }
  | { kind: "sphere" }
  | { kind: "head" }
  | { kind: "loop" }
  | { kind: "ring" }
  | { kind: "glyph"; text: string; weight?: number }
  | { kind: "mask"; key: string; draw: (ctx: CanvasRenderingContext2D, size: number) => void };

export type SwarmTone = "light" | "dark";

/** How the shape arrives: gathered once when it comes into view, gathered as
    it scrolls in, or simply there. */
export type SwarmEnter = "assemble" | "reveal" | "hold";

/** Where the shape sits in the canvas, as fractions: its centre and its box. */
export type SwarmFit = { x: number; y: number; w: number; h: number };

export interface SwarmOptions {
  shape: SwarmShape;
  tone: SwarmTone;
  /** Dashes per square CSS pixel. */
  density: number;
  maxCount: number;
  fit: SwarmFit;
  interactive: boolean;
  /** The share of dashes left as specks around a shape. */
  free: number;
  /** The palette, warm to cold. */
  ramp: readonly string[];
  /** The share of dashes that take the palette (the rest take the ink). */
  tint?: number;
  /** How far a dash breathes around its home, in pixels. */
  drift?: number;
  /** The ring wanders on its own when nobody points. */
  roam?: boolean;
  /** The ring around the cursor: radius as a share of the smaller side,
      width of its band and how far it pushes, in pixels. */
  ring?: { size?: number; width?: number; push?: number };
  enter?: SwarmEnter;
}

type Layout = Float32Array; // n × [x, y, angle, size], canvas pixels

const TAU = Math.PI * 2;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(TAU * Math.random());
/** The resting angle of a speck: a broad, still field, so specks line up in
    soft currents rather than pointing every which way. */
const restAngle = (x: number, y: number) => Math.sin(x * 0.006) + Math.cos(y * 0.007) * 1.4 + 0.6;
/** The shortest turn from a to b, for a dash (a dash pointing back is the same dash). */
const turn = (a: number, b: number) => {
  const d = b - a;
  return d - Math.PI * Math.round(d / Math.PI);
};

/** A slow sum of sines: smooth, bounded by about ±1.6 on each axis. */
function breathe(x: number, y: number, t: number, out: Float32Array) {
  out[0] = Math.sin(y * 1.3 + t) + 0.6 * Math.sin(x * 2.1 - t * 0.7 + y * 0.7);
  out[1] = Math.cos(x * 1.1 - t * 0.8) + 0.6 * Math.cos(y * 1.9 + t * 0.6 - x * 0.5);
}

/* ── Masks (glyphs, icons, drawings), with the direction of their strokes ── */

/** A sampled shape: its points in [-1, 1] on the longer side, the direction of
    the form under each point (NaN where the form has none), how far it reaches
    on each axis, and the sampling step. */
type Mask = { pts: Float32Array; ang: Float32Array; count: number; ax: number; ay: number; step: number };
const EMPTY_MASK: Mask = { pts: new Float32Array(0), ang: new Float32Array(0), count: 0, ax: 1, ay: 1, step: 0 };
const maskCache = new Map<string, Mask>();

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc * k;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc * k;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

function sampleMask(
  key: string,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  width = 360,
  height = 360,
): Mask {
  const hit = maskCache.get(key);
  if (hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = width;
  cv.height = height;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  if (!ctx) return EMPTY_MASK;
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  draw(ctx, Math.min(width, height));
  const data = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Float32Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3] / 255;

  /* The direction of the form: the structure tensor of the softened mask.
     Its dominant axis runs across the edges, so the dash takes the axis at a
     right angle to it, along the contour. */
  const soft = boxBlur(boxBlur(alpha, width, height, 2), width, height, 2);
  const jxx = new Float32Array(width * height);
  const jxy = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx = soft[i + 1] - soft[i - 1];
      const gy = soft[i + width] - soft[i - width];
      jxx[i] = gx * gx - gy * gy;
      jxy[i] = 2 * gx * gy;
    }
  }
  const sxx = boxBlur(boxBlur(jxx, width, height, 6), width, height, 6);
  const sxy = boxBlur(boxBlur(jxy, width, height, 6), width, height, 6);

  const pts: number[] = [];
  const ang: number[] = [];
  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = y * width + x;
      if (alpha[i] <= 0.47) continue;
      pts.push(x, y);
      const str = Math.hypot(sxx[i], sxy[i]);
      ang.push(str > 1e-5 ? 0.5 * Math.atan2(sxy[i], sxx[i]) + Math.PI / 2 : NaN);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const count = ang.length;
  if (!count) return EMPTY_MASK;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const half = Math.max(maxX - minX, maxY - minY, 1) / 2;
  const norm = new Float32Array(count * 2);
  for (let k = 0; k < count; k++) {
    norm[k * 2] = (pts[k * 2] - cx) / half;
    norm[k * 2 + 1] = (pts[k * 2 + 1] - cy) / half;
  }
  const out: Mask = {
    pts: norm,
    ang: Float32Array.from(ang),
    count,
    ax: Math.max(0.05, (maxX - minX) / 2 / half),
    ay: Math.max(0.05, (maxY - minY) / 2 / half),
    step: 2 / half,
  };
  maskCache.set(key, out);
  return out;
}

/** A word is drawn on a canvas as wide as it is, so long words keep their detail. */
function sampleGlyph(text: string, weight: number): Mask {
  const fs = text.length > 3 ? 220 : 320;
  const font = `${weight} ${fs}px "Funnel Display", "Inter", sans-serif`;
  const probe = document.createElement("canvas").getContext("2d");
  if (probe) probe.font = font;
  const tw = probe ? probe.measureText(text).width : fs * text.length * 0.6;
  const w = Math.ceil(tw + fs * 0.3);
  const h = Math.ceil(fs * 1.25);
  return sampleMask(
    `g:${text}:${weight}`,
    (ctx) => {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = font;
      ctx.fillText(text, w / 2, h / 2);
    },
    w,
    h,
  );
}

/* ── Colours ──────────────────────────────────────────────────────────────── */

function rgb(hex: string): [number, number, number] {
  let h = hex.trim().replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const v = parseInt(h.slice(0, 6), 16);
  if (!Number.isFinite(v)) return [255, 255, 255];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** The palette in STEPS shades, from the first colour of the ramp to the last. */
const STEPS = 12;
function shades(ramp: readonly string[], dark: boolean): string[] {
  const cs = (ramp.length ? ramp : SWARM_RAMP).map(rgb).map(([r, g, b]) =>
    /* At night the reference softens each colour toward white by about a
       quarter (#3a28ff → #7e72ff, #ff2e63 → #ff5c86, #ff9a1f → #ffb24d). */
    dark ? ([r + (255 - r) * 0.27, g + (255 - g) * 0.27, b + (255 - b) * 0.27] as const) : ([r, g, b] as const),
  );
  const out: string[] = [];
  for (let k = 0; k < STEPS; k++) {
    const u = (k / (STEPS - 1)) * (cs.length - 1);
    const i = Math.min(cs.length - 2, Math.floor(u));
    const f = cs.length === 1 ? 0 : u - i;
    const a = cs[Math.max(0, i)], b = cs[Math.min(cs.length - 1, i + 1)];
    out.push(`rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`);
  }
  return out;
}

/* Three widths of dash: specks, the body of a shape, its heaviest strokes. */
const WIDTHS = [0.84, 1.2, 1.7];
const widthClass = (sc: number) => (sc <= 0.8 ? 0 : sc <= 1.35 ? 1 : 2);

/* ── The field ────────────────────────────────────────────────────────────── */

export class SwarmEngine {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private n = 0;
  private opts: SwarmOptions;
  private reduced: boolean;

  /* Per dash: four stable randoms (stagger, swirl, thinning threshold, tint threshold). */
  private seed = new Float32Array(0);
  private shapeLayout: Layout = new Float32Array(0);
  private scatterLayout: Layout = new Float32Array(0);
  private from: Layout = new Float32Array(0);
  private to: Layout = new Float32Array(0);
  private morph = 1;
  private anim: { t0: number; ms: number } | null = null;
  private next: { target: Layout; ms: number } | null = null;
  private entered = false;
  private scatterTimer = 0;

  /* Per frame, reused. */
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private pa = new Float32Array(0);
  private ps = new Float32Array(0);
  private bucket = new Uint8Array(0);
  private order = new Int32Array(0);
  private palette: string[] = [];
  private ink = SWARM_INK;

  private amount = 1;
  private amountNow = 1;
  private reveal = 0;
  private t = 0;
  private raf = 0;
  private running = false;
  /* Off until the page says it is on screen, so a shape below the fold
     gathers when it is seen, not while nobody looks. */
  private visible = false;
  private mouse = { x: 0, y: 0, at: -1e9, on: false };
  private ring = { x: 0, y: 0, s: 0 };
  private head: HeadPoint[] = [];
  private mask: Mask = EMPTY_MASK;
  private tmp = new Float32Array(2);

  constructor(private canvas: HTMLCanvasElement, opts: SwarmOptions) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    this.ctx = ctx;
    this.opts = opts;
    this.reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    this.prepareShape();
    this.recolor();
  }

  /* ── Defaults that depend on the shape ── */

  private get isField() {
    return this.opts.shape.kind === "flow";
  }
  private get tint() {
    return this.opts.tint ?? (this.isField ? 0.32 : 0.28);
  }
  private get drift() {
    return this.reduced ? 0 : (this.opts.drift ?? (this.isField ? 5 : 2));
  }
  private get enter(): SwarmEnter {
    return this.opts.enter ?? (this.isField ? "hold" : "assemble");
  }

  /* ── Size and population ── */

  resize(w: number, h: number) {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    const changed = Math.abs(w - this.w) > 1 || Math.abs(h - this.h) > 1;
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    const want = this.wanted();
    if (!this.n || Math.abs(want - this.n) > this.n * 0.15) this.populate(want);
    else if (changed) this.relayout();
    if (this.reduced || !this.running) this.draw();
  }

  private wanted() {
    return Math.min(this.opts.maxCount, Math.max(300, Math.round(this.w * this.h * this.opts.density)));
  }

  private populate(n: number) {
    this.n = n;
    this.seed = new Float32Array(n * 4);
    for (let i = 0; i < this.seed.length; i++) this.seed[i] = Math.random();
    this.px = new Float32Array(n);
    this.py = new Float32Array(n);
    this.pa = new Float32Array(n);
    this.ps = new Float32Array(n);
    this.bucket = new Uint8Array(n);
    this.order = new Int32Array(n);
    this.amount = this.amountNow = 1;
    this.relayout();
  }

  /** New homes for the current size; the field holds its state (gathered or not). */
  private relayout() {
    this.scatterLayout = this.buildScatter();
    this.shapeLayout = this.buildShape();
    this.next = null;
    if (this.enter === "reveal") {
      this.anim = null;
      this.pair(this.scatterLayout, this.shapeLayout, smooth(0.05, 0.95, this.reveal));
    } else if (this.anim) {
      /* A flight in progress lands on the new homes. */
      this.pair(this.scatterLayout, this.shapeLayout, this.morph);
    } else if (!this.entered && this.enter === "assemble" && !this.reduced) {
      this.pair(this.scatterLayout, this.scatterLayout, 1);
    } else {
      this.pair(this.shapeLayout, this.shapeLayout, 1);
    }
  }

  private pair(a: Layout, b: Layout, morph: number) {
    this.from = a;
    this.to = b;
    this.morph = morph;
  }

  /** Fly every dash to a new home, each a little after the one before. */
  private flyTo(target: Layout, ms: number) {
    if (this.reduced) {
      this.pair(target, target, 1);
      this.anim = null;
      return;
    }
    if (this.anim) {
      /* A flight in progress finishes quickly, then the next one starts. */
      this.next = { target, ms };
      const now = performance.now();
      const e = clamp01((now - this.anim.t0) / this.anim.ms);
      if ((1 - e) * this.anim.ms > 320) {
        const ms2 = 320 / Math.max(1e-3, 1 - e);
        this.anim = { t0: now - e * ms2, ms: ms2 };
      }
      return;
    }
    if (target === this.to && this.morph >= 1) return;
    this.pair(this.to, target, 0);
    this.anim = { t0: performance.now(), ms };
  }

  private stepAnim() {
    if (!this.anim) return;
    const e = clamp01((performance.now() - this.anim.t0) / this.anim.ms);
    this.morph = 1 - (1 - e) * (1 - e);
    if (e >= 1) {
      this.anim = null;
      this.morph = 1;
      const nx = this.next;
      this.next = null;
      if (nx) this.flyTo(nx.target, nx.ms);
    }
  }

  /* ── Layouts ── */

  /** A jittered grid over a box, as specks lined up on the resting field. */
  private grid(x0: number, y0: number, w: number, h: number, count: number, smin: number, smax: number, out: number[][]) {
    if (count <= 0) return;
    const rows = Math.max(1, Math.round(Math.sqrt((count * h) / Math.max(1, w))));
    const cols = Math.max(1, Math.ceil(count / rows));
    const cells: number[] = [];
    for (let k = 0; k < rows * cols; k++) cells.push(k);
    /* Drop the cells in excess at random, not along the last row. */
    for (let k = cells.length - 1; k > 0; k--) {
      const j = (Math.random() * (k + 1)) | 0;
      const t = cells[k];
      cells[k] = cells[j];
      cells[j] = t;
    }
    for (let k = 0; k < count; k++) {
      const c = cells[k % cells.length];
      const x = x0 + (((c % cols) + Math.random()) / cols) * w;
      const y = y0 + ((Math.floor(c / cols) + Math.random()) / rows) * h;
      out.push([x, y, restAngle(x, y) + (Math.random() - 0.5) * 0.3, smin + Math.random() * (smax - smin)]);
    }
  }

  /** Sorted by bearing from the centre, so a flight from one layout to the
      next turns like a flock rather than crossing every which way. */
  private pack(pts: number[][]): Layout {
    const n = this.n;
    const cx = this.w * this.opts.fit.x, cy = this.h * this.opts.fit.y;
    const keyed = pts.map((p) => ({ p, k: Math.atan2(p[1] - cy, p[0] - cx) + Math.random() * 0.35 }));
    keyed.sort((a, b) => a.k - b.k);
    const out = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const p = keyed.length ? keyed[i % keyed.length].p : [cx, cy, 0, 0];
      out[i * 4] = p[0];
      out[i * 4 + 1] = p[1];
      out[i * 4 + 2] = p[2];
      out[i * 4 + 3] = i < keyed.length ? p[3] : 0;
    }
    return out;
  }

  private buildScatter(): Layout {
    const pts: number[][] = [];
    this.grid(0, 0, this.w, this.h, this.n, 0.3, 0.7, pts);
    return this.pack(pts);
  }

  private buildShape(): Layout {
    const n = this.n;
    const pts: number[][] = [];
    if (this.isField) {
      this.grid(-this.w * 0.025, -this.h * 0.025, this.w * 1.05, this.h * 1.05, n, 0.42, 0.9, pts);
      return this.pack(pts);
    }
    const main = Math.round(n * (1 - clamp01(this.opts.free)));
    this.shapePoints(main, pts);
    this.grid(0, 0, this.w, this.h, n - main, 0.3, 0.62, pts);
    return this.pack(pts);
  }

  private shapePoints(m: number, out: number[][]) {
    const { fit, shape } = this.opts;
    const cx = fit.x * this.w;
    const cy = fit.y * this.h;
    const hx = (fit.w * this.w) / 2;
    const hy = (fit.h * this.h) / 2;
    const hs = Math.min(hx, hy);
    switch (shape.kind) {
      case "head": {
        /* Held in a three-quarter view: the reference's portrait never turns. */
        const yaw = 0.3, pitch = -0.04;
        const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
        const hs2 = Math.min(hx / 1.35, hy / 1.5);
        const len = this.head.length;
        for (let i = 0; i < m && len; i++) {
          const b = this.head[i % len];
          const j = 0.012;
          const x0 = b.p[0] + gauss() * j, y0 = b.p[1] + gauss() * j, z0 = b.p[2];
          const x1 = x0 * cyw + z0 * syw;
          const z1 = -x0 * syw + z0 * cyw;
          const y2 = y0 * cp - z1 * sp;
          const z2 = y0 * sp + z1 * cp;
          const nx1 = b.n[0] * cyw + b.n[2] * syw;
          const nz1 = -b.n[0] * syw + b.n[2] * cyw;
          const ny2 = b.n[1] * cp - nz1 * sp;
          const nz2 = b.n[1] * sp + nz1 * cp;
          /* Engraving: the shadow side keeps more dashes than the lit one,
             and the hollows (eyes, nostrils, mouth, under the chin) all. */
          const lam = Math.max(0, nx1 * -0.55 + ny2 * 0.5 + nz2 * 0.67);
          const hidden = nz2 < -0.05 || (b.ao > 0.42 && Math.random() * 0.97 > 0.26 + 0.74 * (1 - lam * 0.9));
          const k = 5 / (5 - z2);
          const size = hidden ? 0 : 0.6 + 0.5 * (1 - lam) + Math.random() * 0.2;
          /* Hatching that wraps the form, as an engraver cuts it: on the skin
             the dash runs along the surface's horizontal (up × normal), in the
             hair along its fall (up minus its share on the normal). Where that
             direction points into the screen, at the silhouette, the dash runs
             along the outline instead. */
          const [n0, n1, n2] = b.n;
          let tx: number, ty: number, tz: number;
          if (b.hair) {
            tx = -n0 * n1; ty = 1 - n1 * n1; tz = -n2 * n1;
          } else {
            tx = n2; ty = 0; tz = -n0;
          }
          const tx1 = tx * cyw + tz * syw;
          const tz1 = -tx * syw + tz * cyw;
          const ty2 = ty * cp - tz1 * sp;
          let ang = Math.atan2(-ty2, tx1);
          if (tx1 * tx1 + ty2 * ty2 < 0.12) ang = Math.atan2(nx1, ny2);
          out.push([cx + x1 * k * hs2, cy - (y2 + 0.36) * k * hs2, ang + gauss() * 0.12, size]);
        }
        return;
      }
      case "sphere": {
        /* Held still, tilted toward the viewer; the far side in small specks. */
        const a = 0.5, tilt = 0.32;
        const ca = Math.cos(a), sa = Math.sin(a), ct = Math.cos(tilt), st = Math.sin(tilt);
        const rot = (x: number, y: number, z: number) => {
          const x1 = x * ca + z * sa;
          const z1 = -x * sa + z * ca;
          return [x1, y * ct - z1 * st, y * st + z1 * ct];
        };
        for (let i = 0; i < m; i++) {
          let x = gauss(), y = gauss(), z = gauss();
          const l = Math.hypot(x, y, z) || 1;
          const j = 1 + gauss() * 0.02;
          x = (x / l) * j; y = (y / l) * j; z = (z / l) * j;
          const [x2, y2, z2] = rot(x, y, z);
          /* The dash runs along its parallel: the direction of a turn about the axis. */
          const [tx, ty] = rot(-z, 0, x);
          const k = 1 / (1.6 - z2 * 0.35);
          const front = z2 > -0.1;
          out.push([
            cx + x2 * hs * k * 1.45,
            cy + y2 * hs * k * 1.45,
            Math.atan2(ty, tx) + gauss() * 0.25,
            front ? 0.62 + Math.random() * 0.5 : 0.3 + Math.random() * 0.25,
          ]);
        }
        return;
      }
      case "loop": {
        for (let i = 0; i < m; i++) {
          const ph = Math.random() * TAU;
          const thick = 0.1 + 0.06 * Math.sin(ph * 3 + 0.6);
          const x = Math.sin(ph) + gauss() * thick * 0.5;
          const y = Math.sin(ph) * Math.cos(ph) * 1.25 + gauss() * thick * 0.35;
          const dx = Math.cos(ph) * hx, dy = Math.cos(2 * ph) * 1.25 * hy;
          out.push([cx + x * hx, cy + y * hy, Math.atan2(dy, dx) + gauss() * 0.3, 0.62 + Math.random() * 0.42]);
        }
        return;
      }
      case "ring": {
        for (let i = 0; i < m; i++) {
          const ph = Math.random() * TAU;
          const r = (0.82 + gauss() * 0.06) * hs;
          out.push([cx + Math.cos(ph) * r, cy + Math.sin(ph) * r, ph + (Math.random() - 0.5) * 0.7, 0.58 + Math.random() * 0.45]);
        }
        return;
      }
      case "glyph":
      case "mask": {
        const mk = this.mask;
        if (!mk.count) return;
        /* Scaled to fill the box on its tighter axis; each dash sits a little
           off its sample so the grid of samples never shows. */
        const k = Math.min(hx / mk.ax, hy / mk.ay);
        const j = mk.step * 0.5;
        const word = shape.kind === "glyph";
        for (let i = 0; i < m; i++) {
          const q = (Math.random() * mk.count) | 0;
          const x = cx + (mk.pts[q * 2] + (Math.random() * 2 - 1) * j) * k;
          const y = cy + (mk.pts[q * 2 + 1] + (Math.random() * 2 - 1) * j) * k;
          const a0 = mk.ang[q];
          const a = (a0 === a0 ? a0 : restAngle(x, y)) + (Math.random() - 0.5) * 0.3;
          out.push([x, y, a, (word ? 0.5 : 0.58) + Math.random() * 0.45]);
        }
        return;
      }
      default:
        return;
    }
  }

  /* ── Options ── */

  update(next: Partial<SwarmOptions>) {
    const prev = this.opts;
    this.opts = { ...prev, ...next };
    const shapeChanged = next.shape && JSON.stringify(shapeKey(next.shape)) !== JSON.stringify(shapeKey(prev.shape));
    const fitChanged = next.fit && JSON.stringify(next.fit) !== JSON.stringify(prev.fit);
    const freeChanged = next.free !== undefined && next.free !== prev.free;
    const colourChanged =
      (next.ramp !== undefined && next.ramp.join() !== prev.ramp.join()) || (next.tone !== undefined && next.tone !== prev.tone);
    const countChanged =
      (next.density !== undefined && next.density !== prev.density) ||
      (next.maxCount !== undefined && next.maxCount !== prev.maxCount);
    if (colourChanged) this.recolor();
    if (countChanged && this.w > 1) {
      /* A new density thins or fills the field evenly: each dash has its own
         threshold, so a shape stays whole as it empties. */
      const want = this.wanted();
      if (want > this.n) {
        this.populate(Math.min(this.opts.maxCount, Math.round(want * 1.25)));
        this.entered = true;
        this.pair(this.shapeLayout, this.shapeLayout, 1);
      }
      this.amount = Math.min(1, want / Math.max(1, this.n));
    }
    if ((shapeChanged || fitChanged || freeChanged) && this.n) {
      this.prepareShape();
      const target = this.buildShape();
      this.shapeLayout = target;
      if (this.enter === "reveal") this.pair(this.scatterLayout, target, this.reveal);
      else if (this.entered || this.enter === "hold") this.flyTo(target, 1500);
    }
    if (this.reduced || !this.running) this.draw();
  }

  private recolor() {
    const dark = this.opts.tone === "dark";
    this.ink = dark ? SWARM_PAPER : SWARM_INK;
    this.palette = shades(this.opts.ramp, dark);
  }

  private prepareShape() {
    const sh = this.opts.shape;
    if (sh.kind === "head" && !this.head.length) this.head = headPoints();
    if (sh.kind === "glyph") this.mask = sampleGlyph(sh.text, sh.weight ?? 700);
    if (sh.kind === "mask") this.mask = sampleMask(`m:${sh.key}`, sh.draw);
  }

  /** Fonts arrive late: a glyph sampled in the fallback is sampled again. */
  refreshGlyph() {
    if (this.opts.shape.kind !== "glyph") return;
    maskCache.clear();
    this.prepareShape();
    if (!this.n) return;
    const target = this.buildShape();
    const flying = !!this.anim || this.to === this.shapeLayout && this.morph < 1;
    this.shapeLayout = target;
    if (this.enter === "reveal" || flying) this.to = target;
    else if (this.entered || this.enter === "hold") this.flyTo(target, 900);
    if (this.reduced || !this.running) this.draw();
  }

  /* ── Pointer and gestures ── */

  pointer(x: number, y: number, on: boolean) {
    this.mouse.x = x;
    this.mouse.y = y;
    this.mouse.on = on && x >= 0 && y >= 0 && x <= this.w && y <= this.h;
    if (this.mouse.on) this.mouse.at = performance.now();
  }

  /** "Press to scatter": the flock flies apart, then gathers again. */
  scatter() {
    if (!this.n) return;
    window.clearTimeout(this.scatterTimer);
    this.flyTo(this.scatterLayout, 900);
    this.scatterTimer = window.setTimeout(() => this.flyTo(this.shapeLayout, 2400), 1100);
  }

  /* ── A frame ── */

  private frame(dt: number) {
    this.t += dt;
    const t = this.t;
    this.stepAnim();

    if (this.enter === "reveal") {
      const r = this.canvas.getBoundingClientRect();
      const ih = window.innerHeight || 1;
      const goal = clamp01((ih - r.top) / (Math.min(ih, r.height || ih) * 0.9));
      this.reveal += (goal - this.reveal) * (this.reduced ? 1 : 1 - Math.exp(-dt * 10));
      this.morph = smooth(0.05, 0.95, this.reveal);
    }
    this.amountNow += (this.amount - this.amountNow) * (this.reduced ? 1 : 1 - Math.exp(-dt * 5));

    /* The ring: it follows the pointer with a lag, fades two seconds and a
       half after it stops, and wanders on its own when asked to. */
    const { w, h } = this;
    const cx = w / 2, cy = h / 2;
    const live = this.opts.interactive && this.mouse.on && performance.now() - this.mouse.at < 2600;
    let gx = this.ring.x, gy = this.ring.y, gs = 0;
    if (live) {
      gx = this.mouse.x;
      gy = this.mouse.y;
      gs = 1;
    } else if (this.opts.interactive && this.opts.roam && !this.reduced) {
      gx = cx + Math.cos(t * 0.31) * w * 0.3;
      gy = cy + Math.sin(t * 0.47) * h * 0.26;
      gs = 0.8;
    }
    const follow = 1 - Math.exp(-dt * (live ? 9 : 2));
    this.ring.x += (gx - this.ring.x) * follow;
    this.ring.y += (gy - this.ring.y) * follow;
    this.ring.s += (gs - this.ring.s) * (1 - Math.exp(-dt * 4));
    const rs = this.ring.s;
    const rg = this.opts.ring;
    const R = Math.min(w, h) * (rg?.size ?? 0.15), RW = rg?.width ?? 30, push = rg?.push ?? 24;
    const reach = R + RW * 3;

    const { from, to, seed, px, py, pa, ps, bucket } = this;
    const flying = this.morph < 1;
    const swirl = this.opts.shape.kind === "head" ? 1.1 : 0.9;
    const drift = this.drift;
    const tint = this.tint;
    const amount = this.amountNow;
    const thin = amount < 0.999;
    const tw = this.tmp;
    const nShades = this.palette.length;

    for (let i = 0; i < this.n; i++) {
      const o = i * 4;
      const s0 = seed[o], s1 = seed[o + 1], s2 = seed[o + 2], s3 = seed[o + 3];
      let x = to[o], y = to[o + 1], a = to[o + 2], sc = to[o + 3];
      let arc = 0;
      if (flying) {
        const m = smooth(0, 1, (this.morph - s0 * 0.38) / 0.62);
        const fx = from[o], fy = from[o + 1];
        x = fx + (x - fx) * m;
        y = fy + (y - fy) * m;
        a = from[o + 2] + turn(from[o + 2], a) * m;
        sc = from[o + 3] + (sc - from[o + 3]) * m;
        arc = Math.sin(m * Math.PI);
        if (arc > 0.001) {
          /* In flight: a turn about the centre and a wide, slow wave. */
          const ddx = to[o] - fx, ddy = to[o + 1] - fy;
          const r = arc * swirl * (0.6 + s1 * 0.8);
          const cr = Math.cos(r), sr = Math.sin(r);
          const rx = x - cx, ry = y - cy;
          x = cx + rx * cr - ry * sr;
          y = cy + rx * sr + ry * cr;
          breathe((x - cx) * 0.0035 + s0 * 0.5, (y - cy) * 0.0035 + s1 * 0.5, t * 0.6, tw);
          const amp = arc * (40 + Math.hypot(ddx, ddy) * 0.16);
          x += tw[0] * amp;
          y += tw[1] * amp;
          a += turn(a, Math.atan2(ddy, ddx) + r) * arc;
          sc *= 1 + arc * 0.5;
        }
      }
      if (drift > 0) {
        breathe((x - cx) * 0.0065 + s1 * 0.35, (y - cy) * 0.0065 + s2 * 0.35, t * 0.22, tw);
        const amp = drift * (1 + 3 * (1 - Math.min(1, sc)));
        x += tw[0] * amp;
        y += tw[1] * amp;
      }
      let band = 0;
      if (rs > 0.01) {
        const dx = x - this.ring.x, dy = y - this.ring.y;
        if (dx < reach && dx > -reach && dy < reach && dy > -reach) {
          const rl = Math.sqrt(dx * dx + dy * dy) + 1e-4;
          if (rl < reach) {
            const q = (rl - R) / RW;
            band = Math.exp(-q * q) * rs;
            const core = smooth(R, 0, rl) * rs;
            const f = band * push + core * push * 0.45;
            x += (dx / rl) * f;
            y += (dy / rl) * f;
            a += turn(a, Math.atan2(dy, dx)) * Math.min(1, band * 1.1);
            sc *= 1 + band * (1.7 + (0.3 - 1.7) * smooth(0.45, 1.15, sc));
          }
        }
      }
      if (thin) sc *= smooth(s2 - 0.06, s2, amount);

      px[i] = x;
      py[i] = y;
      pa[i] = a;
      ps[i] = sc;
      if (sc < 0.02) {
        bucket[i] = 255;
        continue;
      }
      let colour = 0;
      if (s3 < tint || band > 0.28 || arc > 0.55) {
        /* The colour wave: wide bands that slowly cross the canvas. */
        const wx = x - cx, wy = y - cy;
        const wv = 0.5 + 0.5 * Math.sin(wx * 0.0042 + wy * 0.0021 + t * 0.32 + 2.1 * Math.sin(wy * 0.0031 - t * 0.21));
        colour = 1 + Math.min(nShades - 1, (wv * nShades) | 0);
      }
      bucket[i] = colour * 3 + widthClass(sc);
    }
  }

  private draw() {
    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    if (!this.n) return;
    if (this.reduced || !this.running) this.frame(0);
    const { px, py, pa, ps, bucket, order } = this;
    const nb = (this.palette.length + 1) * 3;
    const counts = new Int32Array(nb + 1);
    for (let i = 0; i < this.n; i++) if (bucket[i] !== 255) counts[bucket[i] + 1]++;
    for (let b = 0; b < nb; b++) counts[b + 1] += counts[b];
    const fill = counts.slice(0, nb);
    for (let i = 0; i < this.n; i++) if (bucket[i] !== 255) order[fill[bucket[i]]++] = i;
    ctx.lineCap = "round";
    ctx.globalAlpha = 1;
    for (let b = 0; b < nb; b++) {
      const start = counts[b], end = counts[b + 1];
      if (start === end) continue;
      const colour = (b / 3) | 0;
      const lw = WIDTHS[b % 3];
      ctx.lineWidth = lw;
      ctx.strokeStyle = colour === 0 ? this.ink : this.palette[colour - 1];
      ctx.beginPath();
      for (let k = start; k < end; k++) {
        const i = order[k];
        const half = Math.max(0.15, 2.4 * ps[i] - lw / 2);
        const ux = Math.cos(pa[i]) * half, uy = Math.sin(pa[i]) * half;
        ctx.moveTo(px[i] - ux, py[i] - uy);
        ctx.lineTo(px[i] + ux, py[i] + uy);
      }
      ctx.stroke();
    }
  }

  /* ── The loop ── */

  setVisible(v: boolean) {
    this.visible = v;
    if (v) this.start();
    else this.stop();
  }

  start() {
    if (this.reduced) {
      this.entered = true;
      this.draw();
      return;
    }
    if (this.running || !this.visible) return;
    this.running = true;
    if (!this.entered && this.n) {
      this.entered = true;
      if (this.enter === "assemble") {
        this.pair(this.scatterLayout, this.scatterLayout, 1);
        this.flyTo(this.shapeLayout, 2800);
      }
    }
    let last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      if (!document.hidden) {
        this.frame(dt);
        this.draw();
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.scatterTimer);
  }
}

function shapeKey(s: SwarmShape) {
  if (s.kind === "glyph") return [s.kind, s.text, s.weight ?? 700];
  if (s.kind === "mask") return [s.kind, s.key];
  return [s.kind];
}
