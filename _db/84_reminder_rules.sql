-- „Reise“ in einem Freitext ist kein Reisgericht. Lernstand nach persönlichem Tageswechsel prüfen.
create or replace function gude_notify.kitchen(k text, dish text, ingredients jsonb, steps jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  title text:=lower(coalesce(dish,''));
  items jsonb:=case when jsonb_typeof(ingredients)='array' then ingredients else '[]'::jsonb end;
  chick text:='\mkichererbsen?\M';
  ready text:='\m(dose[n]?|glas|gläser|konserve[n]?|vorgekocht\w*|gekocht\w*|gegart\w*|abgetropft\w*|abtro(pf|pfgewicht)\w*|fertig\w*)\M';
  rice text:='\m((natur|vollkorn|langkorn|rundkorn|wild|basmati|jasmin|braun|sushi|milch|klebe|risotto|duft|parboiled|thai)?reis(es|gericht\w*|pfanne\w*|salat\w*|bowl\w*)?|basmati|risotto)\M';
begin
  if k='rice' then
    return title ~ rice or exists(select from jsonb_array_elements_text(items) t(v) where lower(v) ~ rice);
  elsif k='chickpeas' then
    if exists(select from jsonb_array_elements_text(items) t(v) where lower(v) ~ chick) then
      return exists(select from jsonb_array_elements_text(items) t(v)
        where lower(v) ~ chick and lower(v) !~ ready);
    end if;
    return title ~ '\mkichererbsen?' and title !~ ready and title !~ 'kichererbsen(mehl|nudeln|pasta)';
  elsif k='prep' then
    return lower(coalesce(steps::text,'')) ~ '(über nacht|am vor(abend|tag)|übernacht|12 stunden|auftauen lassen)';
  end if;
  return false;
end;
$$;

create or replace function gude_notify.needed(u uuid, k text, today date) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  saved jsonb; plan jsonb; d text := (today-date '1970-01-01')::text;
begin
  if k in ('english','croatian') then
    select state::jsonb into saved from public.learning_progress where user_id=u
      and app_id=case k when 'english' then 'vokabeln' else 'kroatisch' end;
    -- Die Lern-Apps erlauben einen Tageswechsel um 0, 2 oder 4 Uhr.
    if (now() at time zone 'Europe/Berlin')::time <
      (case saved#>>'{settings,dayStart}' when '0' then time '00:00' when '2' then time '02:00' else time '04:00' end)
    then d:=((today-date '1970-01-01')-1)::text; end if;
    return coalesce(saved#>>array['days',d,'rv'],'0')='0'
      and coalesce(saved#>>array['days',d,'done'],'0') not in ('1','true');
  elsif k='wwm' then
    return exists(select from wwm_private.questions q left join wwm_private.progress p on p.user_id=u
      where q.available_on=today and not coalesce((p.state#>'{spiel,antworten}') ? q.tag::text,false));
  elsif k='training' then
    return exists(select from public.calendar c where c.date=today and (c.owner is null or c.owner=u));
  elsif k='shopping' then
    return exists(select from public.einkauf_lists l join public.einkauf_cols c on c.list_id=l.id
      join public.einkauf_items i on i.list_id=l.id and i.col_id=c.id
      where (l.owner_id=u or u=any(l.shared_with)) and not l.deleted and not c.deleted and not i.deleted
        and not i.done and btrim(i.text)<>'');
  elsif k in ('rice','chickpeas','menu','prep') then
    select data->'entries' into plan from public.kochbuch_mealplan where date_key=to_char(today+1,'YYYY-MM-DD');
    if plan is null then return k='menu'; end if;
    if jsonb_typeof(plan)<>'array' then return false; end if;
    if k='menu' then return jsonb_array_length(plan)=0; end if;
    return exists(
      select from jsonb_array_elements(plan) e
      left join public.kochbuch_recipes r on e->>'type'='recipe' and r.id=e->>'recipeId'
      where e->>'type' in ('recipe','freetext') and
        gude_notify.kitchen(k,coalesce(r.data->>'name',e->>'text'),r.data->'ingredients',r.data->'steps')
    );
  end if;
  return false;
end;
$$;
