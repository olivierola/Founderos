import { defineConfig } from "drizzle-kit";

// `npm run db:generate` : une migration SQL dans drizzle/ à partir des schémas.
export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/core/db/schema.ts", "./src/features/schema.ts"],
  out: "./drizzle",
});
