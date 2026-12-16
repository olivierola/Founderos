// Une base PGlite en mémoire, migrée, pour chaque fichier de test.
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { setDb, schema } from "@/core/db";
import { resetAuth } from "@/core/auth";

export async function freshDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.resolve("drizzle") });
  setDb(db, () => client.close(), { kind: "pglite", client });
  resetAuth();
  return { db, close: () => client.close() };
}
