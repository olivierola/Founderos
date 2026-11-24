-- 0321_crm_sync_off.sql
-- La synchronisation du CRM, éteinte tant que le CRM l'est.
--
-- Le CRM est masqué depuis le 12/10/2026 (CRM_ENABLED, crm-switch.ts), mais
-- ses déclencheurs de synchronisation (0074, 0075) tournaient toujours sur une
-- quarantaine de tables, dont les plus écrites du moteur : internal_agent_runs
-- (mis à jour à chaque étape, à chaque flux de texte), internal_agent_missions,
-- internal_agents, connectors, rag_agents. À chaque écriture : une recherche
-- dans le catalogue du CRM et une boucle de SQL dynamique sur ses propriétés,
-- pour un miroir que personne ne lit.
--
-- Ils sont DÉSACTIVÉS, pas supprimés. crm_sync_set(true) les rallume (à faire
-- avec CRM_ENABLED=1) ; les fiches du CRM seront alors en retard de ce qui a
-- changé entre-temps : les resynchroniser depuis leurs objets (crm_add_from_catalog).

create or replace function public.crm_sync_set(p_enabled boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select c.relname as tbl, t.tgname
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and not t.tgisinternal
      and (t.tgname like 'trg\_crm\_sync\_%' or t.tgname in ('trg_crm_to_source', 'trg_crm_objects_pin_source'))
  loop
    execute format('alter table public.%I %s trigger %I', r.tbl, case when p_enabled then 'enable' else 'disable' end, r.tgname);
    n := n + 1;
  end loop;
  return n;
end $$;

comment on function public.crm_sync_set(boolean) is
  'Allume ou éteint les déclencheurs de synchronisation du CRM (0074/0075). Éteints depuis 0321, tant que CRM_ENABLED est faux. Rend le nombre de déclencheurs touchés.';

revoke all on function public.crm_sync_set(boolean) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.crm_sync_set(boolean) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on function public.crm_sync_set(boolean) from authenticated; end if;
end $$;

select public.crm_sync_set(false);
