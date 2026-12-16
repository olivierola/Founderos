/* ──────────────────────────────────────────────────────────────────────────
   The marketing site's grounds.

   The reference (deepgram.com) does not paint its backgrounds: it photographs
   stone, cloth and machined parts, then casts each photograph in one of its
   brand colours and prints a halftone over it. This script does the same with
   our own violet.

   Sources are free photographs from the Pexels CDN (Pexels licence: free for
   commercial use, no attribution required). They are downloaded once into the
   system temp folder, cast into our register here, and written out as flat
   files under `public/marketing/tex`, so nothing is processed in the
   visitor's browser and no third-party image is ever requested at runtime.

     node scripts/marketing-photos.cjs          # all of them
     node scripts/marketing-photos.cjs hero     # just one

   Re-run it to retune a ground: change its entry in GROUNDS below.
   ────────────────────────────────────────────────────────────────────────── */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { chromium } = require("playwright");

const OUT = path.join(__dirname, "..", "public", "marketing", "tex");
const CACHE = path.join(os.tmpdir(), "founderos-marketing-photos");

/* ── The photographs ────────────────────────────────────────────────────────
   Pexels photo ids. The comment is what the frame holds. */
const PHOTOS = {
  rock: 14447635, // river-sculpted pale rock, smooth lobes
  sandstone: 19371344, // layered sandstone, warm ochre
  basalt: 2646237, // dark fractured rock
  satinViolet: 4863033, // purple satin, deep folds
  satinBlue: 7676883, // blue satin, rippled
  charcoal: 7138969, // charcoal, close
  gears: 221028, // machined gears and a dial
  seal: 5425649, // a wax seal and its stamp on paper
  weave: 11871840, // a plain cloth read close enough to see its weave
  typeKeys: 938165, // the round keys of a typewriter, in rows
  drawers: 6549926, // the corridor of a card-index archive
  watchGears: 34182727, // a watch movement, open
  patchPanel: 5326748, // fibre patched into a panel, port after port
  ledger: 164686, // a hand-ruled ledger, written up
  cogs: 13764772, // a cast-iron gear train, weathered
  books: 18298086, // a shelf of bound volumes, spine to spine
  peaks: 18709779, // layered peaks backlit at sunrise
  valley: 17045417, // a peak above a hazy valley at dawn
  norway: 39409835, // a forested ridge lost in fog
  twilight: 29146329, // cloud rolling over a dark ridge at twilight
};

/* ── The register ───────────────────────────────────────────────────────────
   Each ground is one photograph cast between two inks. `keep` lets a little
   of the original colour through so the stone still reads as stone. */
const GROUNDS = {
  /* The dark opening of the home, the product pages and contact: the rock
     lit from below, the sky above it closing into the ink. */
  hero: {
    photo: "rock",
    w: 1800,
    h: 1080,
    focus: [66, 90],
    zoom: 1.22,
    shadow: "#04121f",
    light: "#dcebf7",
    contrast: 1.16,
    lift: -0.03,
    keep: 0.3,
    /* Nearly the whole sky closed down to the ink, so the rock only rises
       into the last third, as it does on the reference. */
    overlay: [
      [0, "rgba(5,25,45,0.995)"],
      [0.55, "rgba(5,26,47,0.995)"],
      [0.74, "rgba(6,29,52,0.95)"],
      [0.87, "rgba(8,34,60,0.34)"],
      [0.96, "rgba(7,32,56,0.05)"],
      [1, "rgba(6,28,50,0.08)"],
    ],
    grain: 0.04,
    quality: 0.72,
  },
  /* The quote band: warm rock, read close. */
  quote: {
    photo: "sandstone",
    w: 1300,
    h: 730,
    focus: [50, 50],
    shadow: "#1b1109",
    light: "#9c7a4c",
    contrast: 0.92,
    lift: -0.02,
    keep: 0.1,
    overlay: [
      [0, "rgba(27,17,9,0.66)"],
      [0.5, "rgba(27,17,9,0.54)"],
      [1, "rgba(27,17,9,0.62)"],
    ],
    grain: 0.02,
    quality: 0.5,
  },
  /* The pricing band: night rock, blue. */
  night: {
    photo: "basalt",
    w: 1500,
    h: 950,
    focus: [50, 45],
    shadow: "#0b131b",
    light: "#7f9fba",
    contrast: 1.12,
    lift: -0.05,
    keep: 0.1,
    overlay: [
      [0, "rgba(11,19,27,0.55)"],
      [1, "rgba(16,24,40,0.3)"],
    ],
    grain: 0.035,
    quality: 0.66,
  },
  /* The tab band: the brand's marine, in cloth. */
  violet: {
    photo: "satinViolet",
    w: 1500,
    h: 840,
    focus: [50, 50],
    shadow: "#05192d",
    light: "#8fb8d8",
    contrast: 1.04,
    keep: 0.05,
    overlay: [
      [0, "rgba(5,25,45,0.3)"],
      [1, "rgba(5,25,45,0.12)"],
    ],
    grain: 0.03,
    quality: 0.68,
  },
  /* The figures band: blue cloth easing into the limestone, as the
     reference's colour bands do. */
  glass: {
    photo: "satinBlue",
    w: 1600,
    h: 820,
    focus: [50, 46],
    shadow: "#00557d",
    light: "#9fe3ff",
    contrast: 0.98,
    keep: 0.1,
    overlay: [
      [0, "rgba(0,120,172,0.18)"],
      [0.55, "rgba(0,150,210,0.04)"],
      [0.86, "rgba(252,250,248,0.62)"],
      [1, "rgba(252,250,248,1)"],
    ],
    grain: 0.025,
    quality: 0.7,
  },
  /* The footer and the dark bands. */
  footer: {
    photo: "charcoal",
    w: 1400,
    h: 700,
    focus: [50, 50],
    shadow: "#111111",
    light: "#454545",
    contrast: 0.9,
    lift: -0.05,
    keep: 0.05,
    overlay: [
      [0, "rgba(17,17,17,0.7)"],
      [1, "rgba(17,17,17,0.84)"],
    ],
    grain: 0.03,
    quality: 0.6,
  },

  /* ── The two cut-outs ────────────────────────────────────────────────────
     The same rock, cut loose from its frame so it can stand on the limestone:
     a ridge running along the foot of a light opening, and a single mass
     bleeding off the left of a light section. */
  rock: {
    photo: "rock",
    w: 1200,
    h: 680,
    focus: [46, 60],
    zoom: 1.1,
    shadow: "#6f6256",
    light: "#f6f1e8",
    contrast: 1.02,
    keep: 0.3,
    halftone: 0.22,
    mask: "ridge",
    format: "webp",
    quality: 0.58,
  },
  boulder: {
    photo: "rock",
    w: 820,
    h: 980,
    focus: [60, 52],
    zoom: 1.5,
    shadow: "#776858",
    light: "#f7f2ea",
    contrast: 1.04,
    keep: 0.3,
    halftone: 0.22,
    mask: "mass",
    format: "webp",
    quality: 0.58,
  },

  /* ── The objects standing in the opening's tiles ─────────────────────────
     Where the reference photographs a speaker cone and a clay tablet, we
     photograph machined parts and a seal, cast in the tile's colour. */
  "obj-gears": {
    photo: "gears",
    w: 760,
    h: 760,
    focus: [52, 48],
    zoom: 1.2,
    shadow: "#07233c",
    light: "#dcebf7",
    contrast: 1.1,
    lift: 0.06,
    keep: 0.05,
    grain: 0.04,
    quality: 0.72,
  },
  "obj-seal": {
    photo: "seal",
    w: 760,
    h: 760,
    focus: [34, 48],
    zoom: 1.5,
    shadow: "#5a2a06",
    light: "#ffd9a8",
    contrast: 1.08,
    keep: 0.12,
    grain: 0.04,
    quality: 0.72,
  },
  /* The two wide tiles at the foot of the opening: a gear train and a shelf
     of bound volumes, where mocked-up cards used to float. */
  "obj-cogs": {
    photo: "cogs",
    w: 900,
    h: 700,
    focus: [48, 52],
    zoom: 1.15,
    shadow: "#013355",
    light: "#b8e6ff",
    contrast: 1.08,
    keep: 0.05,
    grain: 0.03,
    quality: 0.58,
  },
  "obj-books": {
    photo: "books",
    w: 1000,
    h: 620,
    focus: [50, 52],
    zoom: 1.15,
    shadow: "#6a5f4f",
    light: "#f5f0e6",
    contrast: 1.05,
    keep: 0.18,
    grain: 0.03,
    quality: 0.58,
  },

  /* ── The six pictures of the stack story ────────────────────────────────
     One photograph per layer, cast in that layer's own colour. They fill the
     panel the way the reference's pictures do, in place of the mocked-up
     cards that used to float there. */
  "layer-request": {
    photo: "typeKeys",
    w: 900,
    h: 820,
    focus: [50, 50],
    zoom: 1.1,
    shadow: "#012c4b",
    light: "#9adcff",
    contrast: 1.06,
    keep: 0.08,
    grain: 0.035,
    quality: 0.62,
  },
  "layer-context": {
    photo: "drawers",
    w: 900,
    h: 820,
    focus: [50, 46],
    zoom: 1.05,
    shadow: "#042c14",
    light: "#5cf79a",
    contrast: 1.1,
    lift: -0.04,
    keep: 0.06,
    grain: 0.035,
    quality: 0.62,
  },
  "layer-models": {
    photo: "watchGears",
    w: 900,
    h: 820,
    focus: [46, 50],
    zoom: 1.15,
    shadow: "#05192d",
    light: "#bcd8ec",
    contrast: 1.05,
    keep: 0.12,
    grain: 0.035,
    quality: 0.62,
  },
  "layer-approval": {
    photo: "seal",
    w: 900,
    h: 820,
    focus: [56, 54],
    zoom: 1.9,
    shadow: "#2a1000",
    light: "#ff9a2b",
    contrast: 1.3,
    lift: -0.1,
    keep: 0.05,
    grain: 0.035,
    quality: 0.62,
  },
  "layer-systems": {
    photo: "patchPanel",
    w: 900,
    h: 820,
    focus: [50, 50],
    zoom: 1.1,
    shadow: "#27455e",
    light: "#eaf3fa",
    contrast: 1.0,
    keep: 0.08,
    grain: 0.03,
    quality: 0.56,
  },
  "layer-audit": {
    photo: "ledger",
    w: 900,
    h: 820,
    focus: [50, 50],
    zoom: 1.2,
    shadow: "#0e0e0e",
    light: "#bb9c59",
    contrast: 1.12,
    lift: -0.04,
    keep: 0.06,
    grain: 0.035,
    quality: 0.62,
  },

  /* ── The landing's three great panels ────────────────────────────────────
     The landing (28/11/2026) is built on movlo.framer.website: a near-black
     page on which full-bleed rounded panels of landscape open. Ours are
     photographs, cast in the brand's marine. */
  "mv-hero": {
    photo: "valley",
    w: 1800,
    h: 1150,
    focus: [50, 46],
    zoom: 1.08,
    shadow: "#02101c",
    light: "#a9cfe6",
    contrast: 1.05,
    lift: -0.02,
    keep: 0.28,
    overlay: [
      [0, "rgba(3,16,28,0.2)"],
      [0.45, "rgba(3,16,28,0.28)"],
      [0.78, "rgba(3,14,25,0.62)"],
      [1, "rgba(3,4,4,0.95)"],
    ],
    grain: 0.03,
    quality: 0.6,
  },
  "mv-why": {
    photo: "norway",
    w: 1700,
    h: 1000,
    focus: [50, 50],
    zoom: 1.05,
    shadow: "#031420",
    light: "#9ecbd8",
    contrast: 1.0,
    lift: -0.04,
    keep: 0.25,
    overlay: [
      [0, "rgba(3,16,28,0.3)"],
      [1, "rgba(3,12,22,0.55)"],
    ],
    grain: 0.03,
    quality: 0.6,
  },
  "mv-cta": {
    photo: "twilight",
    w: 1700,
    h: 900,
    focus: [50, 54],
    zoom: 1.06,
    shadow: "#020d18",
    light: "#86b4cf",
    contrast: 1.06,
    lift: -0.06,
    keep: 0.22,
    overlay: [
      [0, "rgba(3,13,24,0.5)"],
      [0.6, "rgba(3,13,24,0.42)"],
      [1, "rgba(3,10,18,0.68)"],
    ],
    grain: 0.03,
    quality: 0.6,
  },

  /* ── The painting the landing opens on ───────────────────────────────────
     The reference opens on a painted landscape, not a photograph. This is a
     photograph of layered peaks at sunrise put through a Kuwahara filter:
     the gradients flatten into strokes, the ridges stay sharp, and what
     comes out reads as paint. It keeps its own colours — no duotone — so
     the page opens on light, the way the reference does. */
  "mv-art": {
    photo: "peaks",
    w: 1400,
    h: 1200,
    focus: [50, 54],
    zoom: 1.18,
    paint: 5,
    saturate: 1.15,
    /* lavender sky, gold haze, blue valley - the reference's own range */
    grade: [
      [0, "#6f87d6"],
      [0.2, "#8e97dc"],
      [0.38, "#c2a6cf"],
      [0.52, "#e7ab77"],
      [0.66, "#b58aa6"],
      [0.82, "#4f6bb4"],
      [1, "#232c5c"],
    ],
    gradeMix: 0.68,
    overlay: [
      [0, "rgba(3,4,4,0.3)"],
      [0.3, "rgba(3,4,4,0.1)"],
      [0.72, "rgba(3,4,4,0.16)"],
      [0.93, "rgba(3,4,4,0.45)"],
      [1, "rgba(3,4,4,0.72)"],
    ],
    grain: 0.02,
    format: "webp",
    quality: 0.8,
  },

  /* ── The shared grain ────────────────────────────────────────────────────
     Plain cloth, flattened to grey. Laid over every coloured panel in
     `overlay` blend so a flat colour reads as a material, in place of the
     procedural noise it used to carry. */
  grain: {
    photo: "weave",
    w: 760,
    h: 540,
    focus: [50, 50],
    zoom: 1.9,
    shadow: "#5e5e5e",
    light: "#bcbcbc",
    contrast: 2.2,
    keep: 0,
    grain: 0.06,
    quality: 0.5,
  },
};

/* ── Fetching ───────────────────────────────────────────────────────────── */
async function source(name) {
  fs.mkdirSync(CACHE, { recursive: true });
  const id = PHOTOS[name];
  const file = path.join(CACHE, `${name}-${id}.jpg`);
  if (fs.existsSync(file) && fs.statSync(file).size > 10000) return file;
  const url = `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=2400`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`${name}: ${res.status} ${url}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

/* ── Casting ────────────────────────────────────────────────────────────────
   Runs inside the page: cover-crop, duotone, overlay, grain, halftone, mask. */
const CAST = `(spec, dataUrl) => new Promise((done) => {
  const img = new Image();
  img.onload = () => {
    const { w, h } = spec;
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const x = c.getContext("2d");

    /* cover, around the focus point, with an optional push-in */
    const zoom = spec.zoom || 1;
    const s = Math.max(w / img.width, h / img.height) * zoom;
    const dw = img.width * s, dh = img.height * s;
    const fx = (spec.focus ? spec.focus[0] : 50) / 100;
    const fy = (spec.focus ? spec.focus[1] : 50) / 100;
    x.drawImage(img, (w - dw) * fx, (h - dh) * fy, dw, dh);

    /* Paint it. The reference's landscapes are painted, not photographed:
       broad flat strokes, edges kept, detail gone. A Kuwahara filter does
       exactly that — for each pixel it takes the mean of whichever of its
       four quadrants varies least, so a gradient flattens into a stroke
       while an edge stays an edge. \`paint\` is the quadrant radius. */
    if (spec.paint) {
      const r = spec.paint;
      const src = x.getImageData(0, 0, w, h);
      const s = src.data;
      const dst = x.createImageData(w, h);
      const t = dst.data;
      const at = (xx, yy) => (yy * w + xx) * 4;
      for (let yy = 0; yy < h; yy++) {
        for (let xx = 0; xx < w; xx++) {
          let best = Infinity, br = 0, bg = 0, bb = 0;
          for (let q = 0; q < 4; q++) {
            const x0 = q & 1 ? xx : xx - r, x1 = q & 1 ? xx + r : xx;
            const y0 = q & 2 ? yy : yy - r, y1 = q & 2 ? yy + r : yy;
            let n = 0, sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0;
            for (let j = Math.max(0, y0); j <= Math.min(h - 1, y1); j++) {
              for (let i = Math.max(0, x0); i <= Math.min(w - 1, x1); i++) {
                const k = at(i, j);
                const rr = s[k], gg = s[k + 1], bbp = s[k + 2];
                const l = 0.299 * rr + 0.587 * gg + 0.114 * bbp;
                sr += rr; sg += gg; sb += bbp; sl += l; sl2 += l * l; n++;
              }
            }
            if (!n) continue;
            const v = sl2 / n - (sl / n) * (sl / n);
            if (v < best) { best = v; br = sr / n; bg = sg / n; bb = sb / n; }
          }
          const k = at(xx, yy);
          t[k] = br; t[k + 1] = bg; t[k + 2] = bb; t[k + 3] = 255;
        }
      }
      x.putImageData(dst, 0, 0);
    }

    /* saturation, before the duotone flattens the hues */
    if (spec.saturate) {
      const sd = x.getImageData(0, 0, w, h);
      const q = sd.data;
      const k = spec.saturate;
      for (let i = 0; i < q.length; i += 4) {
        const l = 0.299 * q[i] + 0.587 * q[i + 1] + 0.114 * q[i + 2];
        q[i] = Math.max(0, Math.min(255, l + (q[i] - l) * k));
        q[i + 1] = Math.max(0, Math.min(255, l + (q[i + 1] - l) * k));
        q[i + 2] = Math.max(0, Math.min(255, l + (q[i + 2] - l) * k));
      }
      x.putImageData(sd, 0, 0);
    }

    /* Grade it. A painted sunrise is not one hue: the sky goes lavender and
       blue, the haze goes gold, the foot goes deep blue. A vertical gradient
       laid in soft-light puts those back without touching the drawing. */
    if (spec.grade) {
      x.save();
      x.globalCompositeOperation = "soft-light";
      const g = x.createLinearGradient(0, 0, 0, h);
      spec.grade.forEach(([a, col]) => g.addColorStop(a, col));
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
      x.globalCompositeOperation = "color";
      x.globalAlpha = spec.gradeMix == null ? 0.5 : spec.gradeMix;
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
      x.restore();
    }

    /* duotone (skipped when no inks are given: the painting keeps its own) */
    if (!spec.shadow) {
      if (spec.overlay) {
        const g0 = x.createLinearGradient(0, 0, 0, h);
        spec.overlay.forEach(([a, col]) => g0.addColorStop(a, col));
        x.fillStyle = g0;
        x.fillRect(0, 0, w, h);
      }
      if (spec.grain) {
        const n0 = x.getImageData(0, 0, w, h);
        const q0 = n0.data;
        const amt0 = spec.grain * 255;
        for (let i = 0; i < q0.length; i += 4) {
          const v = (Math.random() - 0.5) * amt0;
          q0[i] += v; q0[i + 1] += v; q0[i + 2] += v;
        }
        x.putImageData(n0, 0, 0);
      }
      return done(c.toDataURL("image/" + (spec.format || "jpeg"), spec.quality || 0.75));
    }
    const d = x.getImageData(0, 0, w, h);
    const p = d.data;
    const sh = hex(spec.shadow), li = hex(spec.light);
    const k = spec.contrast == null ? 1 : spec.contrast;
    const lift = spec.lift || 0;
    const keep = spec.keep || 0;
    for (let i = 0; i < p.length; i += 4) {
      const r = p[i], g = p[i + 1], b = p[i + 2];
      let l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      l = Math.min(1, Math.max(0, (l - 0.5) * k + 0.5 + lift));
      p[i]     = Math.round((sh[0] + (li[0] - sh[0]) * l) * (1 - keep) + r * keep);
      p[i + 1] = Math.round((sh[1] + (li[1] - sh[1]) * l) * (1 - keep) + g * keep);
      p[i + 2] = Math.round((sh[2] + (li[2] - sh[2]) * l) * (1 - keep) + b * keep);
    }
    x.putImageData(d, 0, 0);

    /* the light falling down the frame */
    if (spec.overlay) {
      const grad = x.createLinearGradient(0, 0, 0, h);
      spec.overlay.forEach(([at, col]) => grad.addColorStop(at, col));
      x.fillStyle = grad;
      x.fillRect(0, 0, w, h);
    }

    /* a print halftone, as on the reference's pictures */
    if (spec.halftone) {
      x.save();
      x.globalAlpha = spec.halftone;
      x.fillStyle = "#1d1d1d";
      const step = 5, r = 0.95;
      for (let yy = 0; yy < h; yy += step)
        for (let xx = 0; xx < w; xx += step) {
          x.beginPath();
          x.arc(xx, yy, r, 0, 6.2832);
          x.fill();
        }
      x.restore();
    }

    /* film grain */
    if (spec.grain) {
      const n = x.getImageData(0, 0, w, h);
      const q = n.data;
      const amt = spec.grain * 255;
      for (let i = 0; i < q.length; i += 4) {
        const v = (Math.random() - 0.5) * amt;
        q[i] += v; q[i + 1] += v; q[i + 2] += v;
      }
      x.putImageData(n, 0, 0);
    }

    /* Cut the frame loose. The silhouette is drawn on its own canvas — a run
       of overlapping lumps, union not intersection — and applied in one pass,
       so the rock keeps the shape a rock makes against a light sky. */
    if (spec.mask) {
      const m = document.createElement("canvas");
      m.width = w; m.height = h;
      const mx = m.getContext("2d");
      mx.fillStyle = "#fff";
      const lumps = spec.mask === "ridge"
        ? [[0.04, 0.68, 0.3, 0.36], [0.26, 0.58, 0.26, 0.44], [0.46, 0.66, 0.3, 0.38],
           [0.68, 0.54, 0.28, 0.48], [0.9, 0.66, 0.3, 0.36], [0.16, 0.8, 0.3, 0.3],
           [0.56, 0.84, 0.34, 0.26], [0.82, 0.86, 0.3, 0.26]]
        : [[0.46, 0.5, 0.46, 0.42], [0.3, 0.33, 0.3, 0.26], [0.62, 0.36, 0.26, 0.22],
           [0.36, 0.7, 0.34, 0.26], [0.66, 0.66, 0.28, 0.24], [0.5, 0.22, 0.24, 0.16],
           [0.5, 0.8, 0.3, 0.18]];
      lumps.forEach(([cx, cy, rx, ry]) => {
        mx.beginPath();
        mx.ellipse(cx * w, cy * h, rx * w, ry * h, 0, 0, 6.2832);
        mx.fill();
      });
      if (spec.mask === "ridge") mx.fillRect(0, h * 0.8, w, h * 0.2);
      /* soften the rim, then (for the ridge) fade the crest into the page */
      mx.filter = "blur(" + Math.round(w / 110) + "px)";
      mx.drawImage(m, 0, 0);
      mx.filter = "none";
      if (spec.mask === "ridge") {
        mx.globalCompositeOperation = "destination-out";
        const f = mx.createLinearGradient(0, 0, 0, h * 0.45);
        f.addColorStop(0, "rgba(0,0,0,1)");
        f.addColorStop(1, "rgba(0,0,0,0)");
        mx.fillStyle = f;
        mx.fillRect(0, 0, w, h * 0.45);
        mx.globalCompositeOperation = "source-over";
      }
      x.globalCompositeOperation = "destination-in";
      x.drawImage(m, 0, 0);
      x.globalCompositeOperation = "source-over";
    }

    done(c.toDataURL("image/" + (spec.format || "jpeg"), spec.quality || 0.75));
  };
  img.src = dataUrl;

  function hex(v) {
    return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)];
  }
})`;

/* ── Run ────────────────────────────────────────────────────────────────── */
(async () => {
  const only = process.argv.slice(2);
  const names = only.length ? only : Object.keys(GROUNDS);
  fs.mkdirSync(OUT, { recursive: true });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await page.goto("about:blank");

  for (const name of names) {
    const spec = GROUNDS[name];
    if (!spec) throw new Error(`unknown ground: ${name}`);
    const src = await source(spec.photo);
    const dataUrl = "data:image/jpeg;base64," + fs.readFileSync(src).toString("base64");
    const outUrl = await page.evaluate(
      ([fn, s, u]) => eval(fn)(s, u),
      [CAST, spec, dataUrl],
    );
    const ext = { webp: "webp", png: "png" }[spec.format] || "jpg";
    const file = path.join(OUT, `${name}.${ext}`);
    const buf = Buffer.from(outUrl.split(",")[1], "base64");
    fs.writeFileSync(file, buf);
    console.log(`${path.basename(file).padEnd(16)} ${(buf.length / 1024).toFixed(0)} KB`);
  }

  await browser.close();
})();
