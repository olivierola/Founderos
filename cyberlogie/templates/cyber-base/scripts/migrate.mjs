// Applique les migrations de drizzle/ à DATABASE_URL (Postgres ou PGlite).
// Lancé avant `next dev`, et par Cyberlogie avant chaque mise en service.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

// .env puis .env.local, sans écraser l'environnement déjà posé.
for (const f of [".env", ".env.local"]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
}

const url = process.env.DATABASE_URL || "pglite://.data/db";
const migrationsFolder = path.resolve("drizzle");

if (url.startsWith("pglite://")) {
  const target = url.slice("pglite://".length);
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (target && target !== "memory") mkdirSync(target, { recursive: true });
  const client = target && target !== "memory" ? new PGlite(target) : new PGlite();
  await migrate(drizzle(client), { migrationsFolder });
  await client.close();
} else {
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const client = postgres(url, { max: 1 });
  await migrate(drizzle(client), { migrationsFolder });
  await client.end();
}
console.log("[migrate] base à jour");
