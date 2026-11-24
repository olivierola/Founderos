import { supabase } from "@/lib/supabase";

/** Un membre de l'organisation, tel que l'annuaire le donne (0327). */
export interface DirectoryMember {
  user_id: string;
  role: string;
  created_at: string;
  full_name: string | null;
  email: string | null;
  avatar_url: string | null;
}

/**
 * Les membres d'une organisation, avec leur nom et leur e-mail. L'e-mail n'est
 * que dans auth.users : l'annuaire (workspace_member_directory, 0327) le donne
 * aux seuls membres. Une base sans 0327 : les membres, sans nom ni e-mail.
 */
export async function fetchMemberDirectory(workspaceId: string): Promise<DirectoryMember[]> {
  const { data, error } = await supabase.rpc("workspace_member_directory", { p_workspace: workspaceId });
  if (!error) return (data ?? []) as DirectoryMember[];
  const { data: rows } = await supabase.from("workspace_members")
    .select("user_id, role, created_at").eq("workspace_id", workspaceId);
  return ((rows ?? []) as Array<{ user_id: string; role: string; created_at: string }>)
    .map((r) => ({ ...r, full_name: null, email: null, avatar_url: null }));
}
