import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Exemple : une note appartient à une organisation. */
export const note = pgTable("note", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  authorId: text("author_id").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("note_org_idx").on(t.organizationId, t.createdAt)]);
