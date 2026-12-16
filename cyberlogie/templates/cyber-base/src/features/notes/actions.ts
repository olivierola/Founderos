"use server";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/core/session";
import { createNote, deleteNote } from "./service";

export async function createNoteAction(form: FormData) {
  const ctx = await requirePermission("notes.create");
  await createNote(ctx.orgId, ctx.user.id, { title: String(form.get("title") ?? ""), body: String(form.get("body") ?? "") });
  revalidatePath("/app/notes");
}

export async function deleteNoteAction(form: FormData) {
  const ctx = await requirePermission("notes.delete");
  await deleteNote(ctx.orgId, ctx.user.id, String(form.get("id") ?? ""));
  revalidatePath("/app/notes");
}
