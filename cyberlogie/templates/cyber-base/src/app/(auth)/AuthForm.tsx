"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/core/auth-client";
import { Button, Input, Label } from "@/components/ui";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    const res = mode === "sign-up"
      ? await authClient.signUp.email({ email, password, name: String(form.get("name") || email.split("@")[0]) })
      : await authClient.signIn.email({ email, password });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? "Échec");
    router.push("/app");
    router.refresh();
  }
  return (
    <main className="mx-auto mt-24 max-w-sm px-6">
      <h1 className="mb-6 text-xl font-semibold">{mode === "sign-up" ? "Créer un compte" : "Se connecter"}</h1>
      <form action={submit} className="space-y-3">
        {mode === "sign-up" && <div><Label>Nom</Label><Input name="name" autoComplete="name" /></div>}
        <div><Label>E-mail</Label><Input name="email" type="email" required autoComplete="email" /></div>
        <div><Label>Mot de passe</Label><Input name="password" type="password" required minLength={8} autoComplete={mode === "sign-up" ? "new-password" : "current-password"} /></div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit" disabled={busy} className="w-full">{mode === "sign-up" ? "Créer le compte" : "Se connecter"}</Button>
      </form>
      <p className="mt-4 text-sm text-zinc-500">
        {mode === "sign-up" ? <>Déjà un compte ? <Link className="underline" href="/sign-in">Se connecter</Link></> : <>Pas de compte ? <Link className="underline" href="/sign-up">En créer un</Link></>}
      </p>
    </main>
  );
}
