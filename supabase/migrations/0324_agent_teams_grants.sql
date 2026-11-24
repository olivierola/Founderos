-- 0324_agent_teams_grants.sql
-- Les fonctions internes des équipes (0322, 0323) ne sont appelables que par
-- la base et le serveur.
--
-- agent_teams_apply écrit les équipes de n'importe quel espace sans vérifier
-- de rôle (agent_teams_save le fait avant de l'appeler) ; agent_teams_json lit
-- la composition des équipes de n'importe quel espace. Toutes deux tournent
-- avec les droits de leur propriétaire (security definer). PostgreSQL donne
-- l'exécution à PUBLIC, Supabase l'accorde en plus à anon et authenticated :
-- un utilisateur connecté aurait pu les appeler directement. Seul
-- agent_teams_save reste ouvert aux utilisateurs connectés.

revoke all on function public.agent_teams_apply(uuid, uuid, jsonb) from public;
revoke all on function public.agent_teams_json(uuid) from public;
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function public.agent_teams_apply(uuid, uuid, jsonb) from %I', r);
      execute format('revoke all on function public.agent_teams_json(uuid) from %I', r);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.agent_teams_save(uuid, jsonb) from anon;
  end if;
end $$;
