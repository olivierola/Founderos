import { createNoteAction, deleteNoteAction } from "@/features/notes/actions";
import { listNotes } from "@/features/notes/queries";
import { can } from "@/core/permissions";
import { requireOrg } from "@/core/session";
import { Button, Card, Input, Label, PageTitle, Textarea } from "@/components/ui";

export default async function NotesPage() {
  const ctx = await requireOrg();
  const notes = await listNotes(ctx.orgId);
  return (
    <>
      <PageTitle sub="L'exemple de fonctionnalité du template.">Notes</PageTitle>
      <Card className="mb-6 max-w-xl">
        <form action={createNoteAction} className="space-y-3">
          <div><Label>Titre</Label><Input name="title" required /></div>
          <div><Label>Texte</Label><Textarea name="body" rows={3} /></div>
          <Button type="submit">Ajouter</Button>
        </form>
      </Card>
      <div className="space-y-2">
        {notes.map((n) => (
          <Card key={n.id} className="max-w-xl">
            <div className="flex items-start justify-between gap-4">
              <div><div className="font-medium">{n.title}</div><p className="mt-1 whitespace-pre-wrap text-sm text-zinc-600">{n.body}</p></div>
              {can(ctx.role, "notes.delete") && (
                <form action={deleteNoteAction}><input type="hidden" name="id" value={n.id} /><Button variant="ghost" type="submit">Supprimer</Button></form>
              )}
            </div>
          </Card>
        ))}
        {!notes.length && <p className="text-sm text-zinc-500">Aucune note.</p>}
      </div>
    </>
  );
}
