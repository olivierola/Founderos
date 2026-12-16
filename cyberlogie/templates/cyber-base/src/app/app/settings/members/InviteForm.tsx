"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/core/auth-client";
import { Button, Input } from "@/components/ui";

export function InviteForm() {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  async function submit(form: FormData) {
    const res = await authClient.organization.inviteMember({ email: String(form.get("email")), role: (String(form.get("role")) as "member" | "admin") });
    setMsg(res.error ? res.error.message ?? "Échec" : "Invitation envoyée.");
    router.refresh();
  }
  return (
    <form action={submit} className="flex gap-2">
      <Input name="email" type="email" placeholder="email@exemple.com" required />
      <select name="role" className="h-9 rounded-md border border-zinc-200 bg-white px-2 text-sm"><option value="member">Membre</option><option value="admin">Admin</option></select>
      <Button type="submit">Inviter</Button>
      {msg && <span className="self-center text-sm text-zinc-500">{msg}</span>}
    </form>
  );
}
