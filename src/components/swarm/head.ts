/* ══ A humanoid head, as a cloud of surface points ═══════════════════════════
   The opening of the site gathers its strokes into a head and shoulders
   (10/12/2026, at the user's word: "je veux que les particules se rassemblent
   pour former une tête humanoïde", then "pas assez bien formée, plus de
   détails"). It is modelled here, not traced from a picture: a signed
   distance field of smoothly joined ellipsoids — cranium, forehead, temples,
   cheekbones, jaw angles, chin, brow, eyelids, eyeballs with a pupil, nose
   bridge, tip, wings and nostrils, philtrum, lips and the line between them,
   ears with their hollow, neck muscles, clavicles, shoulders, and a cap of
   hair — with the hollows carved out.

   Random points are pulled onto that surface along the field's gradient. Each
   keeps its normal (to turn and light the head), an ambient-occlusion value
   (the hollows: eyes, nostrils, mouth, under the chin, drawn dense in ink like
   an engraving) and whether it is hair.

   Units: the head is about two tall, y up, z towards the viewer. */

export type HeadPoint = { p: [number, number, number]; n: [number, number, number]; ao: number; hair: boolean };

type V = [number, number, number];

function ell(q: V, c: V, r: V): number {
  const x = (q[0] - c[0]) / r[0], y = (q[1] - c[1]) / r[1], z = (q[2] - c[2]) / r[2];
  const k0 = Math.sqrt(x * x + y * y + z * z);
  const x1 = x / r[0], y1 = y / r[1], z1 = z / r[2];
  const k1 = Math.sqrt(x1 * x1 + y1 * y1 + z1 * z1) || 1e-6;
  return (k0 * (k0 - 1)) / k1;
}

function smin(a: number, b: number, k: number): number {
  const h = Math.min(1, Math.max(0, 0.5 + (0.5 * (b - a)) / k));
  return b * (1 - h) + a * h - k * h * (1 - h);
}

const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
const cut = (a: number, b: number, k: number) => smax(a, -b, k);

/** The face, neck and shoulders, without the hair. Mirrored left to right. */
function bodySdf(q: V): number {
  const m: V = [Math.abs(q[0]), q[1], q[2]];
  let d = ell(q, [0, 0.3, -0.08], [0.66, 0.74, 0.8]); // cranium
  d = smin(d, ell(q, [0, 0.45, 0.28], [0.5, 0.42, 0.42]), 0.12); // forehead
  d = cut(d, ell(m, [0.63, 0.24, 0.26], [0.1, 0.18, 0.18]), 0.1); // temples
  d = smin(d, ell(q, [0, -0.12, 0.12], [0.5, 0.58, 0.52]), 0.18); // face
  d = smin(d, ell(m, [0.33, -0.06, 0.38], [0.17, 0.11, 0.15]), 0.08); // cheekbones
  d = smin(d, ell(m, [0.28, -0.3, 0.32], [0.17, 0.17, 0.17]), 0.1); // cheeks
  d = smin(d, ell(m, [0.4, -0.42, -0.02], [0.13, 0.2, 0.22]), 0.12); // jaw angles
  d = smin(d, ell(q, [0, -0.55, 0.18], [0.38, 0.26, 0.38]), 0.14); // jaw
  d = smin(d, ell(q, [0, -0.78, 0.34], [0.17, 0.12, 0.15]), 0.08); // chin
  d = smin(d, ell(m, [0.2, 0.2, 0.53], [0.22, 0.07, 0.12]), 0.06); // brow
  d = smin(d, ell(q, [0, 0.16, 0.57], [0.08, 0.06, 0.07]), 0.05); // glabella
  d = cut(d, ell(m, [0.21, 0.06, 0.59], [0.14, 0.09, 0.13]), 0.05); // eye sockets
  d = smin(d, ell(m, [0.21, 0.05, 0.47], [0.095, 0.075, 0.09]), 0.015); // eyeballs
  d = smin(d, ell(m, [0.21, 0.095, 0.515], [0.115, 0.035, 0.06]), 0.02); // upper lids
  d = smin(d, ell(m, [0.21, 0.0, 0.515], [0.1, 0.025, 0.05]), 0.02); // lower lids
  d = cut(d, ell(m, [0.21, 0.05, 0.575], [0.032, 0.032, 0.03]), 0.01); // pupils
  d = smin(d, ell(q, [0, 0.0, 0.6], [0.07, 0.2, 0.1]), 0.06); // nose bridge
  d = smin(d, ell(q, [0, -0.22, 0.72], [0.09, 0.08, 0.09]), 0.05); // nose tip
  d = smin(d, ell(m, [0.085, -0.25, 0.63], [0.06, 0.055, 0.06]), 0.04); // nose wings
  d = cut(d, ell(m, [0.05, -0.3, 0.665], [0.028, 0.02, 0.035]), 0.01); // nostrils
  d = smin(d, ell(q, [0, -0.43, 0.58], [0.17, 0.055, 0.08]), 0.04); // upper lip
  d = cut(d, ell(q, [0, -0.36, 0.645], [0.02, 0.05, 0.02]), 0.01); // philtrum
  d = smin(d, ell(q, [0, -0.53, 0.56], [0.14, 0.05, 0.08]), 0.04); // lower lip
  d = cut(d, ell(q, [0, -0.48, 0.63], [0.15, 0.012, 0.07]), 0.01); // the line between the lips
  d = cut(d, ell(q, [0, -0.62, 0.57], [0.1, 0.03, 0.04]), 0.03); // under the lower lip
  d = smin(d, ell(m, [0.66, 0.0, -0.08], [0.07, 0.22, 0.14]), 0.05); // ears
  d = cut(d, ell(m, [0.715, -0.02, -0.06], [0.04, 0.1, 0.07]), 0.01); // the hollow of the ear
  d = smin(d, ell(q, [0, -1.05, -0.1], [0.29, 0.55, 0.29]), 0.18); // neck
  d = smin(d, ell(m, [0.16, -1.08, 0.07], [0.07, 0.4, 0.08]), 0.06); // neck muscles
  d = smin(d, ell(q, [0, -0.98, 0.2], [0.05, 0.06, 0.05]), 0.04); // larynx
  d = smin(d, ell(m, [0.45, -1.35, -0.15], [0.4, 0.2, 0.25]), 0.2); // trapezius
  d = smin(d, ell(q, [0, -1.75, -0.1], [1.3, 0.42, 0.5]), 0.3); // shoulders
  d = smin(d, ell(m, [0.4, -1.42, 0.3], [0.35, 0.04, 0.05]), 0.05); // clavicles
  return d;
}

/** The cap of hair: a shell over the cranium, its line lower at the back. */
function hairSdf(q: V): number {
  const shell = ell(q, [0, 0.36, -0.1], [0.71, 0.8, 0.87]);
  const line = 0.5 - q[1] - 0.6 * Math.max(0, -q[2] + 0.1);
  return smax(shell, line, 0.06);
}

export function headSdf(q: V): number {
  return smin(bodySdf(q), hairSdf(q), 0.025);
}

function gradient(q: V): V {
  const e = 0.003;
  const gx = headSdf([q[0] + e, q[1], q[2]]) - headSdf([q[0] - e, q[1], q[2]]);
  const gy = headSdf([q[0], q[1] + e, q[2]]) - headSdf([q[0], q[1] - e, q[2]]);
  const gz = headSdf([q[0], q[1], q[2] + e]) - headSdf([q[0], q[1], q[2] - e]);
  const l = Math.hypot(gx, gy, gz) || 1;
  return [gx / l, gy / l, gz / l];
}

/** How open the surface is around a point: 1 on a cheek, near 0 in a nostril. */
function occlusion(q: V, n: V): number {
  let s = 0;
  for (const h of [0.03, 0.06, 0.1]) s += Math.min(1, Math.max(0, headSdf([q[0] + n[0] * h, q[1] + n[1] * h, q[2] + n[2] * h]) / h));
  return s / 3;
}

let cache: HeadPoint[] | null = null;

/** About `n` points on the surface, cut below the shoulders. Built once. */
export function headPoints(n = 8500): HeadPoint[] {
  if (cache) return cache;
  const out: HeadPoint[] = [];
  let guard = 0;
  while (out.length < n && guard++ < n * 14) {
    /* Most samples go where the face is, so its details get the strokes. */
    const face = Math.random() < 0.55;
    let q: V = face
      ? [Math.random() * 1.1 - 0.55, Math.random() * 1.2 - 0.75, 0.2 + Math.random() * 0.6]
      : [Math.random() * 2.8 - 1.4, Math.random() * 3.1 - 2.05, Math.random() * 2 - 1];
    let d = 0;
    for (let k = 0; k < 9; k++) {
      d = headSdf(q);
      if (Math.abs(d) < 0.002) break;
      const g = gradient(q);
      q = [q[0] - g[0] * d, q[1] - g[1] * d, q[2] - g[2] * d];
    }
    if (Math.abs(d) > 0.008 || q[1] < -1.95) continue;
    if (q[1] < -1.25 && Math.random() < 0.3) continue;
    const nrm = gradient(q);
    out.push({ p: q, n: nrm, ao: occlusion(q, nrm), hair: hairSdf(q) < bodySdf(q) - 0.004 });
  }
  cache = out;
  return out;
}
