// La logique, sans Next : testable directement (tests/unit/notes.test.ts).
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/core/db";
import { newId } from "@/core/ids";
import { audit } from "@/core/audit";
import { emitEvent } from "@/core/webhooks";
import { note } from "./schema";

export const noteInput = z.object({ title: z.string().trim().min(1).max(200), body: z.string().max(10_000).default("") });

export async function createNote(organizationId: string, authorId: string, input: z.input<typeof noteInput>) {
  const data = noteInput.parse(input);
  const id = newId("note_");
  await getDb().insert(note).values({ id, organizationId, authorId, ...data });
  await audit({ organizationId, actorId: authorId, action: "note.create", target: id });
  await emitEvent(organizationId, "note.created", { id, title: data.title });
  return id;
}

export async function deleteNote(organizationId: string, actorId: string, id: string) {
  await getDb().delete(note).where(and(eq(note.id, id), eq(note.organizationId, organizationId)));
  await audit({ organizationId, actorId, action: "note.delete", target: id });
}
