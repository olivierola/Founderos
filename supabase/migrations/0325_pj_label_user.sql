-- 0325_pj_label_user.sql
-- Assigner une personne à un work item échouait : « column "email" does not
-- exist ».
--
-- pj_label_for('user', id) (0222) lisait profiles.email, une colonne que
-- profiles n'a jamais eue (0001 : id, full_name, avatar_url). Le journal des
-- assignations (trg_pj_assignees_journal) l'appelle à chaque ajout ou retrait
-- d'une personne : toute insertion dans pj_issue_assignees était annulée,
-- depuis l'interface, l'assistant (qui ignorait l'erreur) ou un agent.
--
-- Le libellé d'une personne est désormais son nom, sinon son identifiant
-- (comme pour un objet introuvable). L'e-mail n'est pas lu : la fonction
-- s'exécute avec les droits de l'appelant et n'a pas à exposer auth.users.

create or replace function public.pj_label_for(kind text, id uuid)
returns text language plpgsql stable as $$
declare
  out_text text;
begin
  if id is null then return null; end if;
  case kind
    when 'state' then select name into out_text from public.pj_states where pj_states.id = pj_label_for.id;
    when 'label' then select name into out_text from public.pj_labels where pj_labels.id = pj_label_for.id;
    when 'cycle' then select name into out_text from public.pj_cycles where pj_cycles.id = pj_label_for.id;
    when 'module' then select name into out_text from public.pj_modules where pj_modules.id = pj_label_for.id;
    when 'issue' then select name into out_text from public.pj_issues where pj_issues.id = pj_label_for.id;
    when 'user' then select nullif(btrim(full_name), '') into out_text from public.profiles where profiles.id = pj_label_for.id;
    else out_text := id::text;
  end case;
  return coalesce(out_text, id::text);
end $$;
