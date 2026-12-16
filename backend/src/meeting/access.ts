// Qui peut agir sur une réunion : une personne connectée qui a accès à l'agent
// (la même règle que la lecture en base, has_internal_agent_access).

import type { SupabaseClient } from "@supabase/supabase-js";

export async function userFromToken(admin: SupabaseClient, token: string): Promise<{ id: string; email: string | null } | null> {
  if (!token) return null;
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return null;
    return { id: data.user.id, email: data.user.email ?? null };
  } catch {
    return null;
  }
}

export async function canAccessAgent(admin: SupabaseClient, userId: string, agentId: string): Promise<boolean> {
  const { data, error } = await admin.rpc("has_internal_agent_access", { p_agent_id: agentId, p_user_id: userId });
  if (error) return false;
  // La couche REST locale rend parfois une fonction scalaire sous forme d'objet.
  if (data && typeof data === "object") return Object.values(data as Record<string, unknown>)[0] === true;
  return data === true;
}

/** Le nom affiché d'une personne : son profil, sinon le début de son e-mail. */
export async function displayName(admin: SupabaseClient, userId: string, email: string | null): Promise<string> {
  const { data } = await admin.from("profiles").select("full_name").eq("id", userId).maybeSingle();
  const name = String((data as { full_name?: string } | null)?.full_name ?? "").trim();
  return name || (email ? email.split("@")[0] : "Participant");
}
