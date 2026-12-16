// NOYAU VERROUILLÉ. La connexion à la base : Postgres (postgres://…) ou PGlite,
// un Postgres embarqué pour le local et les tests (pglite://<dossier> ou
// pglite://memory). Ouverte à la première utilisation, une seule fois par
// processus (même après un rechargement à chaud de Next).
import { mkdirSync } from "node:fs";
import { drizzle as drizzlePg } from "drizzle-orm/postgres-js";
import { drizzle as drizzleLite } from "drizzle-orm/pglite";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { env } from "../env";
import * as schema from "./schema";

export type Db = ReturnType<typeof drizzlePg<typeof schema>> | ReturnType<typeof drizzleLite<typeof schema>>;

/** Le client sous Drizzle : requêtes brutes de l'administration (cyber-admin.ts). */
export type RawClient = { kind: "pglite"; client: PGlite } | { kind: "postgres"; client: postgres.Sql };

const g = globalThis as unknown as { __cyberDb?: { url: string; db: Db; raw?: RawClient; close: () => Promise<void> } };

export function openDb(url: string): { db: Db; raw: RawClient; close: () => Promise<void> } {
  if (url.startsWith("pglite://")) {
    const target = url.slice("pglite://".length);
    const client = target === "memory" || target === "" ? new PGlite() : (mkdirSync(target, { recursive: true }), new PGlite(target));
    return { db: drizzleLite(client, { schema }), raw: { kind: "pglite", client }, close: () => client.close() };
  }
  const client = postgres(url, { max: 10, prepare: false });
  return { db: drizzlePg(client, { schema }), raw: { kind: "postgres", client }, close: () => client.end() };
}

export function getRawClient(): RawClient | undefined {
  getDb();
  return g.__cyberDb?.raw;
}

/** La base de l'application. */
export function getDb(): Db {
  const url = env().DATABASE_URL;
  if (g.__cyberDb?.url !== url) {
    const opened = openDb(url);
    g.__cyberDb = { url, ...opened };
  }
  return g.__cyberDb.db;
}

/** Pour les tests : poser une base (PGlite en mémoire migrée). */
export function setDb(db: Db, close: () => Promise<void> = async () => {}, raw?: RawClient) {
  g.__cyberDb = { url: env().DATABASE_URL, db, raw, close };
}

export { schema };
