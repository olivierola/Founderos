"use client";
import { useRouter } from "next/navigation";
import { authClient } from "@/core/auth-client";

export function SignOut({ label }: { label: string }) {
  const router = useRouter();
  return (
    <button className="text-left text-sm text-zinc-500 hover:text-zinc-900" onClick={async () => { await authClient.signOut(); router.push("/"); router.refresh(); }}>
      {label}
    </button>
  );
}
