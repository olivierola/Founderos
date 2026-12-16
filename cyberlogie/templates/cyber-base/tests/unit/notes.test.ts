import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createNote, deleteNote } from "@/features/notes/service";
import { listNotes } from "@/features/notes/queries";
import { freshDb } from "./setup";

let ctx: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => { ctx = await freshDb(); });
afterAll(async () => { await ctx.close(); });

describe("notes (exemple de fonctionnalité)", () => {
  it("isole les notes par organisation", async () => {
    const id = await createNote("org_a", "u1", { title: "Bonjour" });
    await createNote("org_b", "u2", { title: "Ailleurs" });
    expect((await listNotes("org_a")).map((n) => n.title)).toEqual(["Bonjour"]);
    await deleteNote("org_b", "u2", id); // pas la sienne : sans effet
    expect((await listNotes("org_a")).length).toBe(1);
    await deleteNote("org_a", "u1", id);
    expect((await listNotes("org_a")).length).toBe(0);
  });

  it("refuse un titre vide", async () => {
    await expect(createNote("org_a", "u1", { title: "  " })).rejects.toThrow();
  });
});
