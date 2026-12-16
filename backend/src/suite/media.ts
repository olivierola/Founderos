// Les images de la suite Cyber (Cyberlogie, Cyberbuild) : lire une image
// envoyée par le navigateur, reconnaître son format, ses dimensions, en tirer
// une palette, la réduire avant de la montrer à un modèle de vision, et
// signer les liens qui la servent (balises <img>, rendus, exports).
//
// sharp est facultatif : présent (dépôt de développement), il donne la
// palette et réduit les grandes images ; absent, on s'en passe.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"] as const;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const extOf = (mime: string) =>
  mime === "image/jpeg" ? "jpg" : mime === "image/svg+xml" ? "svg" : mime === "image/webp" ? "webp" : mime === "image/gif" ? "gif" : "png";

/** Le format réel, d'après les premiers octets (le type annoncé ne suffit pas). */
export function sniffMime(b: Uint8Array): string | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  if (b.length > 6 && String.fromCharCode(...b.slice(0, 3)) === "GIF") return "image/gif";
  const head = Buffer.from(b.slice(0, 600)).toString("utf8").trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "image/svg+xml";
  return null;
}

/** Une image « data:…;base64,… » (ou du base64 nu) en octets vérifiés. */
export function decodeImage(data: string): { bytes: Buffer; mime: string } {
  const m = String(data ?? "").match(/^data:([\w/+.-]+);base64,(.*)$/s);
  const bytes = Buffer.from(m ? m[2]! : String(data ?? ""), "base64");
  if (!bytes.length) throw new Error("image vide");
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`image trop lourde (${Math.round(bytes.length / 1024 / 1024)} Mo, 10 Mo au plus)`);
  const mime = sniffMime(bytes);
  if (!mime) throw new Error("format d'image non pris en charge (PNG, JPEG, WebP, GIF, SVG)");
  return { bytes, mime };
}

/** Largeur et hauteur, lues dans l'en-tête (PNG, JPEG, GIF, WebP, SVG). */
export function dimensions(b: Uint8Array, mime: string): { width: number; height: number } | null {
  try {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (mime === "image/png") return { width: v.getUint32(16), height: v.getUint32(20) };
    if (mime === "image/gif") return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
    if (mime === "image/jpeg") {
      let i = 2;
      while (i < b.length - 9) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1]!;
        const len = v.getUint16(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
        i += 2 + len;
      }
      return null;
    }
    if (mime === "image/webp") {
      const kind = String.fromCharCode(...b.slice(12, 16));
      if (kind === "VP8X") return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
      if (kind === "VP8 ") return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
      if (kind === "VP8L") { const n = v.getUint32(21, true); return { width: (n & 0x3fff) + 1, height: ((n >> 14) & 0x3fff) + 1 }; }
      return null;
    }
    if (mime === "image/svg+xml") {
      const text = Buffer.from(b).toString("utf8").slice(0, 4000);
      const vb = text.match(/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
      if (vb) return { width: Math.round(Number(vb[1])), height: Math.round(Number(vb[2])) };
      const w = text.match(/\bwidth\s*=\s*["']([\d.]+)/i), h = text.match(/\bheight\s*=\s*["']([\d.]+)/i);
      return w && h ? { width: Math.round(Number(w[1])), height: Math.round(Number(h[1])) } : null;
    }
  } catch { /* en-tête illisible */ }
  return null;
}

type Sharp = (input: Buffer, opts?: Record<string, unknown>) => {
  resize(o: Record<string, unknown>): ReturnType<Sharp>;
  jpeg(o?: Record<string, unknown>): ReturnType<Sharp>;
  png(): ReturnType<Sharp>;
  raw(): ReturnType<Sharp>;
  removeAlpha(): ReturnType<Sharp>;
  toBuffer(): Promise<Buffer>;
};
let sharpMod: Sharp | null | undefined;
async function sharp(): Promise<Sharp | null> {
  if (sharpMod !== undefined) return sharpMod;
  try {
    const name = "sharp";
    const m = (await import(name)) as { default?: Sharp };
    sharpMod = (m.default ?? (m as unknown as Sharp)) as Sharp;
  } catch { sharpMod = null; }
  return sharpMod;
}

/** Une image lisible par un modèle de vision : matricielle, 1600 px au plus. Null : impossible ici. */
export async function forVision(bytes: Buffer, mime: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const s = await sharp();
  if (mime === "image/svg+xml") {
    if (!s) return null;
    try { return { bytes: await s(bytes, { density: 144 }).resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: false }).png().toBuffer(), mime: "image/png" }; } catch { return null; }
  }
  if (!s || bytes.length < 900_000) return { bytes, mime };
  try { return { bytes: await s(bytes).resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer(), mime: "image/jpeg" }; } catch { return { bytes, mime }; }
}

/** Les couleurs dominantes (hex), du plus présent au moins présent. Vide sans sharp. */
export async function palette(bytes: Buffer, mime: string, count = 6): Promise<string[]> {
  const s = await sharp();
  if (!s) return [];
  try {
    const raw = await s(bytes, mime === "image/svg+xml" ? { density: 72 } : undefined).resize({ width: 64, height: 64, fit: "inside" }).removeAlpha().raw().toBuffer();
    const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
    for (let i = 0; i + 2 < raw.length; i += 3) {
      const r = raw[i]!, g = raw[i + 1]!, b = raw[i + 2]!;
      const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
      const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b;
      buckets.set(key, e);
    }
    const hex = (n: number) => Math.round(n).toString(16).padStart(2, "0");
    const picked: Array<{ r: number; g: number; b: number }> = [];
    for (const e of [...buckets.values()].sort((a, b) => b.n - a.n)) {
      const c = { r: e.r / e.n, g: e.g / e.n, b: e.b / e.n };
      // Deux teintes trop proches n'en font qu'une.
      if (picked.some((p) => Math.abs(p.r - c.r) + Math.abs(p.g - c.g) + Math.abs(p.b - c.b) < 48)) continue;
      picked.push(c);
      if (picked.length >= count) break;
    }
    return picked.map((c) => `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`);
  } catch { return []; }
}

// ── Les liens signés ────────────────────────────────────────────────────────
// Une balise <img> n'envoie pas d'en-tête Authorization : le fichier se sert
// par un lien signé (HMAC de son identifiant), stable tant que le secret l'est.

const fallbackKey = randomBytes(32);
const key = () => process.env.JWT_SECRET || process.env.SUPABASE_JWT_SECRET || fallbackKey;

export function signFile(scope: string, id: string): string {
  return createHmac("sha256", key()).update(`${scope}:${id}`).digest("base64url").slice(0, 32);
}

export function verifyFile(scope: string, id: string, sig: unknown): boolean {
  const want = Buffer.from(signFile(scope, id));
  const got = Buffer.from(String(sig ?? ""));
  return got.length === want.length && timingSafeEqual(got, want);
}
