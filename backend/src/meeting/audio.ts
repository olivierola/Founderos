// L'audio des réunions : PCM 16 bits mono, little-endian, 16 kHz partout dans
// le module (transcription, synthèse, transports). Les conversions vivent ici.

export const RATE = 16_000;
/** 20 ms à 16 kHz : la trame de base envoyée aux transports. */
export const FRAME_SAMPLES = 320;

/** Un Buffer reçu (octets PCM16LE) → échantillons. Copie : le Buffer peut être
 *  désaligné ou réutilisé par l'appelant. */
export function bufferToInt16(buf: Buffer | Uint8Array): Int16Array {
  const n = Math.floor(buf.byteLength / 2);
  const out = new Int16Array(n);
  const view = new DataView(buf.buffer, buf.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true);
  return out;
}

/** Échantillons → octets PCM16LE. */
export function int16ToBuffer(a: Int16Array): Buffer {
  const out = Buffer.alloc(a.length * 2);
  for (let i = 0; i < a.length; i++) out.writeInt16LE(a[i], i * 2);
  return out;
}

/** Ré-échantillonnage linéaire (suffisant pour la voix ; 48 k ou 24 k → 16 k). */
export function resample(input: Int16Array, from: number, to: number): Int16Array {
  if (from === to || input.length === 0) return input;
  const ratio = from / to;
  const n = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const t = pos - i0;
    out[i] = Math.round(input[i0] * (1 - t) + input[i1] * t);
  }
  return out;
}

/** Niveau (RMS) entre 0 et 1. */
export function rms(a: Int16Array): number {
  if (!a.length) return 0;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * a[i];
  return Math.sqrt(sum / a.length) / 32768;
}

/** Durée en millisecondes d'un nombre d'échantillons. */
export const durationMs = (samples: number, rate = RATE) => Math.round((samples / rate) * 1000);

/** Découpe en trames de `size` échantillons (la dernière peut être plus courte). */
export function frames(a: Int16Array, size = FRAME_SAMPLES): Int16Array[] {
  const out: Int16Array[] = [];
  for (let i = 0; i < a.length; i += size) out.push(a.subarray(i, Math.min(a.length, i + size)));
  return out;
}

/** Concatène des morceaux d'échantillons. */
export function concat(parts: Int16Array[]): Int16Array {
  const n = parts.reduce((s, p) => s + p.length, 0);
  const out = new Int16Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Un fichier WAV (aperçu d'une voix dans les réglages). */
export function wav(pcm: Int16Array, rate = RATE): Buffer {
  const data = int16ToBuffer(pcm);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/**
 * Accumule des octets PCM qui arrivent par morceaux de taille quelconque (un
 * flux HTTP coupe n'importe où, y compris au milieu d'un échantillon) et rend
 * des échantillons entiers.
 */
export class PcmAccumulator {
  private carry: Buffer | null = null;

  push(chunk: Buffer | Uint8Array): Int16Array {
    let buf = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    if (this.carry) { buf = Buffer.concat([this.carry, buf]); this.carry = null; }
    if (buf.length % 2 === 1) { this.carry = Buffer.from(buf.subarray(buf.length - 1)); buf = buf.subarray(0, buf.length - 1); }
    return bufferToInt16(buf);
  }
}
