-- 0327_workspace_member_directory.sql
-- L'annuaire des membres d'une organisation : nom, e-mail, rôle.
--
-- Quatre écrans le lisaient par
--   workspace_members?select=…,profiles:profiles!workspace_members_user_id_fkey(email, full_name)
-- ce qui ne peut pas marcher : workspace_members.user_id pointe vers
-- auth.users (pas vers profiles), et profiles n'a pas de colonne email. La
-- requête rendait 400, et ces écrans se taisaient : la liste des membres des
-- Paramètres, les personnes à inviter sur un agent, les choix d'assignation.
--
-- L'e-mail n'existe que dans auth.users, que le navigateur ne lit pas. Cette
-- fonction le donne, avec le nom, aux seuls membres de l'organisation
-- (SECURITY DEFINER, comme room_member_profiles en 0287) ; à quelqu'un
-- d'autre, elle ne rend rien.

create or replace function public.workspace_member_directory(p_workspace uuid)
returns table (user_id uuid, role text, created_at timestamptz, full_name text, email text, avatar_url text)
language sql
stable
security definer
set search_path = public, auth
as $$
  select wm.user_id,
         wm.role::text,
         wm.created_at,
         coalesce(
           nullif(btrim(p.full_name), ''),
           nullif(u.raw_user_meta_data->>'full_name', ''),
           nullif(u.raw_user_meta_data->>'name', '')
         ) as full_name,
         u.email::text,
         coalesce(nullif(p.avatar_url, ''), nullif(u.raw_user_meta_data->>'avatar_url', '')) as avatar_url
    from public.workspace_members wm
    left join auth.users u on u.id = wm.user_id
    left join public.profiles p on p.id = wm.user_id
   where wm.workspace_id = p_workspace
     and exists (
       select 1 from public.workspace_members me
        where me.workspace_id = p_workspace and me.user_id = auth.uid()
     )
   order by wm.created_at
$$;

revoke all on function public.workspace_member_directory(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.workspace_member_directory(uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.workspace_member_directory(uuid) to authenticated;
  end if;
end $$;
