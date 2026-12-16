"use client";
import { useActionState } from "react";
import { Button, Input } from "@/components/ui";
import { createKeyAction } from "./actions";

export function CreateKey() {
  const [state, action] = useActionState(createKeyAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="flex gap-2"><Input name="name" placeholder="Nom de la clé" /><Button type="submit">Créer</Button></div>
      {state?.secret && <p className="rounded-md bg-zinc-100 p-3 font-mono text-xs">Copiez-la maintenant, elle ne sera plus affichée : {state.secret}</p>}
    </form>
  );
}
