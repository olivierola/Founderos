// NOYAU VERROUILLÉ. Le stockage de fichiers : un dossier local (STORAGE_DIR),
// ou un stockage compatible S3 (OVH Object Storage, MinIO, AWS) signé SigV4.
import { createHash, createHmac } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "./env";

const safeKey = (key: string) => {
  const k = key.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!k || k.split("/").some((s) => s === ".." || s === "")) throw new Error("clé de fichier invalide");
  return k;
};

function s3Configured() {
  const e = env();
  return !!(e.S3_ENDPOINT && e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY);
}

const hmac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest();
const hash = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

async function s3(method: "PUT" | "GET" | "DELETE", key: string, body?: Buffer, contentType?: string): Promise<Response> {
  const e = env();
  const url = new URL(`${e.S3_ENDPOINT!.replace(/\/$/, "")}/${e.S3_BUCKET}/${key.split("/").map(encodeURIComponent).join("/")}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const payloadHash = hash(body ?? "");
  const headers: Record<string, string> = { host: url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
  if (contentType) headers["content-type"] = contentType;
  const names = Object.keys(headers).sort();
  const canonical = [method, url.pathname, "", ...names.map((n) => `${n}:${headers[n]}`), "", names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${e.S3_REGION}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, hash(canonical)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac("AWS4" + e.S3_SECRET_ACCESS_KEY, day), e.S3_REGION), "s3"), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${e.S3_ACCESS_KEY_ID}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
  return fetch(url, { method, headers, body: body ? new Uint8Array(body) : undefined });
}

export async function putObject(key: string, data: Buffer, contentType?: string) {
  const k = safeKey(key);
  if (s3Configured()) {
    const res = await s3("PUT", k, data, contentType);
    if (!res.ok) throw new Error(`stockage : HTTP ${res.status}`);
    return;
  }
  const p = path.join(env().STORAGE_DIR, k);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, data);
}

export async function getObject(key: string): Promise<Buffer | null> {
  const k = safeKey(key);
  if (s3Configured()) {
    const res = await s3("GET", k);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`stockage : HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  return readFile(path.join(env().STORAGE_DIR, k)).catch(() => null);
}

export async function deleteObject(key: string) {
  const k = safeKey(key);
  if (s3Configured()) { await s3("DELETE", k); return; }
  await rm(path.join(env().STORAGE_DIR, k), { force: true });
}
