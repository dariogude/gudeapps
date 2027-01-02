-- Phase 2: additive RPCs. The existing table, grants, snapshots, clients and reminders stay compatible.
-- No data migration. The functions run under the caller's existing RLS policies.
create function public.gude_hub_v2()
returns jsonb language sql stable security invoker set search_path=''
as $$
  select jsonb_build_object(
    'owner', auth.uid(),
    'admin', public.is_platform_admin(),
    'has_admin', public.platform_has_admin(),
    'apps', coalesce((select jsonb_agg(to_jsonb(a) order by a.sort, a.id) from
      (select id,name,description,url,icon,color,sort from public.platform_apps where active) a),'[]'::jsonb)
  ) where auth.uid() is not null
$$;

-- Store the separate material version in the existing device metadata. Keep one
-- authoritative, backward-compatible DB snapshot for reminders, backups and v1 clients.
create function public.gude_learning_read_v2(p_owner uuid, p_app text, p_known uuid, p_material text)
returns jsonb language plpgsql stable security invoker set search_path=''
as $$
declare
  row_data record;
  saved jsonb;
  imports jsonb;
  tag text;
  reusable boolean;
  import_keys constant text[]:=array['custom','packs','forms','lessons','satzbau'];
begin
  if p_owner is null or p_owner is distinct from auth.uid() then
    raise exception 'Invalid sync scope' using errcode='42501';
  end if;
  select p.state,p.revision into row_data from public.learning_progress p
    where p.user_id=p_owner and p.app_id=p_app;
  if not found then return null; end if;
  if row_data.revision=p_known and p_material is not null then
    return jsonb_build_object('revision',p_known,'unchanged',true,'material',p_material);
  end if;
  saved:=row_data.state::jsonb;
  select jsonb_object_agg(k,saved->k) into imports from unnest(import_keys) k where saved ? k;
  tag:=encode(sha256(convert_to(coalesce(imports,'{}'::jsonb)::text,'UTF8')),'hex');
  reusable:=p_known is not null and p_material is not null and tag=p_material;
  return jsonb_build_object('revision',row_data.revision,'material',tag,
    'unchanged',false,'reuse',reusable,
    'state',case when reusable then (saved-import_keys)::text else row_data.state end);
end $$;


-- No implicit deletions. Merge individual card changes, append only the new review events.
-- Imported packs and other unchanged fields are retained from the current revision.
create function public.gude_learning_patch_v2(p_owner uuid, p_app text, p_expected uuid,
  p_fields jsonb, p_cards jsonb, p_tail jsonb)
returns uuid language plpgsql volatile security invoker set search_path=''
as $$
declare
  previous jsonb;
  merged jsonb;
  next_revision uuid;
begin
  if p_owner is null or p_owner is distinct from auth.uid() or p_expected is null
     or p_app is null or p_app not in ('kroatisch','vokabeln') then
    raise exception 'Invalid sync scope' using errcode='42501';
  end if;
  if jsonb_typeof(p_fields) is distinct from 'object' or jsonb_typeof(p_cards) is distinct from 'object'
    or jsonb_typeof(p_tail) is distinct from 'array' or p_fields ?| array['cards','custom','packs','forms','lessons','satzbau','created','v']
    or (p_fields ? 'log' and (p_tail <> '[]'::jsonb or jsonb_typeof(p_fields->'log') is distinct from 'array'))
    or exists(select from jsonb_each(p_cards) c where jsonb_typeof(c.value)<>'object')
    then raise exception 'Invalid sync payload' using errcode='22023'; end if;

  select p.state::jsonb into previous from public.learning_progress p
    where p.user_id=p_owner and p.app_id=p_app and p.revision=p_expected for update;
  if not found then return null; end if;
  merged := previous || p_fields;
  if p_cards <> '{}'::jsonb then
    merged := jsonb_set(merged,'{cards}',(previous->'cards') || p_cards);
  end if;
  if p_tail <> '[]'::jsonb then
    if jsonb_typeof(previous->'log') is distinct from 'array' then
      raise exception 'Invalid review log' using errcode='22023';
    end if;
    merged := jsonb_set(merged,'{log}',(previous->'log') || p_tail);
  end if;
  if merged = previous then return p_expected; end if;
  update public.learning_progress p set state=merged::text,revision=gen_random_uuid(),updated_at=now()
    where p.user_id=p_owner and p.app_id=p_app and p.revision=p_expected
    returning p.revision into next_revision;
  return next_revision;
end $$;

revoke all on function public.gude_hub_v2(),public.gude_learning_read_v2(uuid,text,uuid,text),
 public.gude_learning_patch_v2(uuid,text,uuid,jsonb,jsonb,jsonb) from public,anon;
grant execute on function public.gude_hub_v2(),public.gude_learning_read_v2(uuid,text,uuid,text),
 public.gude_learning_patch_v2(uuid,text,uuid,jsonb,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
