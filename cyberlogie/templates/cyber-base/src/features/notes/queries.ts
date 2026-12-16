import { desc, eq } from "drizzle-orm";
import { getDb } from "@/core/db";
import { note } from "./schema";

export async function listNotes(organizationId: string) {
  return getDb().select().from(note).where(eq(note.organizationId, organizationId)).orderBy(desc(note.createdAt)).limit(100);
}
