import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/core/auth";
import { requireUser } from "@/core/session";

export const dynamic = "force-dynamic";

export default async function AcceptInvitation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireUser();
  try {
    await getAuth().api.acceptInvitation({ body: { invitationId: id }, headers: await headers() });
  } catch (e) {
    return <main className="mx-auto mt-24 max-w-md px-6 text-sm text-red-600">Invitation invalide ou expirée.</main>;
  }
  redirect("/app");
}
