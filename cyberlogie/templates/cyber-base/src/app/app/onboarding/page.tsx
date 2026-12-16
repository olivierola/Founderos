"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/core/auth-client";
import { Button, Input, Label } from "@/components/ui";

export default function Onboarding() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  async function submit(form: FormData) {
    const name = String(form.get("name") ?? "").trim();
    const slug = name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "org";
    const res = await authClient.organization.create({ name, slug: `${slug}-${Math.random().toString(36).slice(2, 6)}` });
    if (res.error) return setError(res.error.message ?? "Échec");
    await authClient.organization.setActive({ organizationId: res.data!.id });
    router.push("/app");
    router.refresh();
  }
  return (
    <div className="max-w-sm">
      <h1 className="mb-4 text-xl font-semibold">Créer votre organisation</h1>
      <form action={submit} className="space-y-3">
        <div><Label>Nom</Label><Input name="name" required /></div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <Button type="submit">Créer</Button>
      </form>
    </div>
  );
}
