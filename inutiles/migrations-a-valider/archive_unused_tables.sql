-- archive_unused_tables.sql : NON APPLIQUÉE (numéro à prendre au moment de l'appliquer, 0326 ou plus).
--
-- Les tables des modules retirés (RH, finance, supply chain, PM, DevOps,
-- marketing, Vibe Code en page, ancien CRM source, cockpit SaaS) : plus aucun
-- code du front, du backend ni des outils ne les lit ou ne les écrit
-- (recensement du 24/11/2026). Elles passent dans un schéma `inutiles` au lieu
-- d'être supprimées : données, contraintes et règles d'accès suivent la table,
-- et le retour est une ligne par table.
--
-- AVANT DE L'APPLIQUER (la copier dans supabase/migrations) :
--   1. Aucune fonction ni déclencheur vivant ne doit citer ces tables par leur
--      nom (pg_depend ne voit pas le corps des fonctions plpgsql). Cette requête
--      doit ne rien rendre, ou seulement des fonctions mortes elles aussi :
--
--      select n.nspname, p.proname
--      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--      where n.nspname = 'public'
--        and p.prosrc ~ '\m(custom_dashboards|dashboard_widgets|fin_accounts|fin_audit_log|fin_bank_txns|fin_budgets|fin_entities|fin_journal_entries|fin_journal_lines|fin_periods|hr_ai_audit|hr_documents|hr_employees|hr_evaluations|hr_interviews|hr_leave_requests|hr_onboarding_tasks|hr_pipeline_stages|hr_scorecard_criteria|marketing_campaigns|marketing_post_metrics|marketing_posts|module_projects|ops_check_definitions|ops_check_runs|ops_generated_files|ops_infra_layers|ops_infra_projects|ops_infra_snapshots|ops_job_logs|ops_jobs|ops_node_metrics|ops_secrets|ops_servers|ops_topologies|outgoing_webhooks|pm_task_deps|pm_tasks|saas_analytics_snapshots|saved_queries|sc_purchase_order_lines|sc_returns|sc_sales_order_lines|sc_stock_movements|sc_warehouses|support_macros|support_sla_policies|vibe_automations|vibe_projects|vibe_skills|webhook_deliveries)\M';
--
--   2. Les vues qui en dépendent suivent la table ; listez-les :
--
--      select distinct v.relname from pg_depend d
--      join pg_rewrite r on r.oid = d.objid join pg_class v on v.oid = r.ev_class
--      join pg_class t on t.oid = d.refobjid
--      where t.relname = any (array['custom_dashboards', 'dashboard_widgets', 'fin_accounts', 'fin_audit_log', 'fin_bank_txns', 'fin_budgets', 'fin_entities', 'fin_journal_entries', 'fin_journal_lines', 'fin_periods', 'hr_ai_audit', 'hr_documents', 'hr_employees', 'hr_evaluations', 'hr_interviews', 'hr_leave_requests', 'hr_onboarding_tasks', 'hr_pipeline_stages', 'hr_scorecard_criteria', 'marketing_campaigns', 'marketing_post_metrics', 'marketing_posts', 'module_projects', 'ops_check_definitions', 'ops_check_runs', 'ops_generated_files', 'ops_infra_layers', 'ops_infra_projects', 'ops_infra_snapshots', 'ops_job_logs', 'ops_jobs', 'ops_node_metrics', 'ops_secrets', 'ops_servers', 'ops_topologies', 'outgoing_webhooks', 'pm_task_deps', 'pm_tasks', 'saas_analytics_snapshots', 'saved_queries', 'sc_purchase_order_lines', 'sc_returns', 'sc_sales_order_lines', 'sc_stock_movements', 'sc_warehouses', 'support_macros', 'support_sla_policies', 'vibe_automations', 'vibe_projects', 'vibe_skills', 'webhook_deliveries']) and v.relname <> t.relname;
--
-- Vérifié le 24/11/2026 sur une base neuve (toutes migrations) : les seules
-- fonctions qui citent ces tables sont claim_ops_job, next_ops_snapshot_version
-- et ops_job_transcript (DevOps, gelé) ; leurs déclencheurs CRM sont éteints
-- par 0321. Les tables crm_source_* restent en place : les fonctions du CRM les
-- citent par leur nom, et le CRM peut être rallumé.
--
-- RETOUR : alter table inutiles.<table> set schema public;

create schema if not exists inutiles;
revoke all on schema inutiles from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on schema inutiles from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on schema inutiles from authenticated; end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'custom_dashboards',
    'dashboard_widgets',
    'fin_accounts',
    'fin_audit_log',
    'fin_bank_txns',
    'fin_budgets',
    'fin_entities',
    'fin_journal_entries',
    'fin_journal_lines',
    'fin_periods',
    'hr_ai_audit',
    'hr_documents',
    'hr_employees',
    'hr_evaluations',
    'hr_interviews',
    'hr_leave_requests',
    'hr_onboarding_tasks',
    'hr_pipeline_stages',
    'hr_scorecard_criteria',
    'marketing_campaigns',
    'marketing_post_metrics',
    'marketing_posts',
    'module_projects',
    'ops_check_definitions',
    'ops_check_runs',
    'ops_generated_files',
    'ops_infra_layers',
    'ops_infra_projects',
    'ops_infra_snapshots',
    'ops_job_logs',
    'ops_jobs',
    'ops_node_metrics',
    'ops_secrets',
    'ops_servers',
    'ops_topologies',
    'outgoing_webhooks',
    'pm_task_deps',
    'pm_tasks',
    'saas_analytics_snapshots',
    'saved_queries',
    'sc_purchase_order_lines',
    'sc_returns',
    'sc_sales_order_lines',
    'sc_stock_movements',
    'sc_warehouses',
    'support_macros',
    'support_sla_policies',
    'vibe_automations',
    'vibe_projects',
    'vibe_skills',
    'webhook_deliveries'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I set schema inutiles', t);
    end if;
  end loop;
end $$;
