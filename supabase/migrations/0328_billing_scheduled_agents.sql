-- 0328_billing_scheduled_agents.sql
-- Les droits de l'offre ne se chargeaient plus : « column "schedule" does not
-- exist ».
--
-- billing_resource_count (0194) comptait les agents planifiés par
-- internal_agents.schedule, une colonne qu'internal_agents n'a pas : la
-- planification est portée par les missions (internal_agent_missions.schedule,
-- 0033). billing_entitlements interroge chaque compteur, donc un seul compteur
-- en erreur faisait échouer tout l'appel : limites, usage et offre ne
-- s'affichaient pas, et un contrôle de quota sur « scheduled_agents » échouait.
--
-- Un agent planifié est désormais un agent qui a au moins une mission planifiée
-- active : ce que le planificateur relance (0037). Le reste est inchangé.

create or replace function public.billing_resource_count(p_workspace uuid, p_metric text)
returns numeric language plpgsql security definer set search_path = public as $$
declare v numeric;
begin
  case p_metric
    when 'agents' then
      select count(*) into v from public.internal_agents where workspace_id = p_workspace;
    when 'services' then
      select count(*) into v from public.service_dashboards where workspace_id = p_workspace;
    when 'scheduled_agents' then
      select count(distinct m.agent_id) into v from public.internal_agent_missions m
       where m.workspace_id = p_workspace and m.schedule is not null and m.status = 'active';
    when 'seats' then
      select count(*) into v from public.workspace_members where workspace_id = p_workspace;
    when 'projects' then
      select count(*) into v from public.projects where workspace_id = p_workspace;
    when 'knowledge_collections' then
      select count(*) into v from public.rag_collections where workspace_id = p_workspace;
    when 'mcp_servers' then
      select count(*) into v from public.mcp_servers where workspace_id = p_workspace;
    when 'concurrent_runs' then
      -- Limite de débit, pas de volume : elle empêche un workspace de saturer
      -- la file d'exécution (et de brûler ses crédits en parallèle).
      select count(*) into v from public.internal_agent_runs r
       where r.workspace_id = p_workspace and r.status in ('queued','running');
    when 'storage_mb' then
      -- Cache d'une heure : un affichage de page ne doit pas relancer le scan.
      select c.value into v from public.usage_counters c
        join public.workspace_subscriptions s on s.workspace_id = c.workspace_id
       where c.workspace_id = p_workspace and c.metric = 'storage_mb'
         and c.period_start = s.period_start and c.updated_at > now() - interval '1 hour';
      if v is null then v := public.billing_storage_mb(p_workspace); end if;
    else v := 0;
  end case;
  return coalesce(v, 0);
end;
$$;
