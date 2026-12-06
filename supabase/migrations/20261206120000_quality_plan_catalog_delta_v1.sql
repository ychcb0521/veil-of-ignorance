-- 2026-12-06：模板目录（quality_plan_templates_v1）整份超过 10 MB，浏览器每次保存都要先下载、
-- 再在 20 秒内上传整份，11-24 起推送全部超时，之后保存的模板只留在本机。
-- 增量同步：先取目录索引（编号、更新时间、是否删除），只上传本机较新的条目并分批合并，
-- 只下载云端较新的条目。整行仍是同一个 JSON 数组，旧版页面照常整份读写；
-- 每次合并都会更新这一行，quality_template_catalog_archive 触发器照常固化每个模板版本。
-- 合并规则与前端 mergeQualityPlanCatalogValues(本机, 云端) 相同：
-- 本机条目只在 updatedAt 更大，或 updatedAt 相同且本机是删除记录、云端不是时覆盖云端。

create or replace function public.quality_plan_catalog_index_v1(catalog_key text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'updated_at', s.updated_at,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e->>'id', 'updatedAt', e->'updatedAt', 'deleted', coalesce(e->>'deleted', 'false') = 'true'))
      from jsonb_array_elements(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) e
      where jsonb_typeof(e) = 'object'), '[]'::jsonb))
  from public.user_sim_state s
  where s.user_id = auth.uid() and s.key = catalog_key
    and catalog_key in ('quality_plan_templates_v1', 'quality_sell_plans_v1');
$$;

create or replace function public.quality_plan_catalog_items_v1(catalog_key text, ids text[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(e), '[]'::jsonb)
  from public.user_sim_state s,
       jsonb_array_elements(case when jsonb_typeof(s.value) = 'array' then s.value else '[]'::jsonb end) e
  where s.user_id = auth.uid() and s.key = catalog_key
    and catalog_key in ('quality_plan_templates_v1', 'quality_sell_plans_v1')
    and jsonb_typeof(e) = 'object' and (e->>'id') = any(ids);
$$;

create or replace function public.merge_quality_plan_catalog_v1(catalog_key text, items jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  current_value jsonb;
  current_stamp timestamptz;
  merged jsonb;
  stamp timestamptz;
begin
  if owner_id is null or catalog_key not in ('quality_plan_templates_v1', 'quality_sell_plans_v1')
     or jsonb_typeof(items) is distinct from 'array'
     or exists (select 1 from jsonb_array_elements(items) e
                where jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'id') is distinct from 'string'
                   or jsonb_typeof(e->'updatedAt') is distinct from 'number') then
    raise exception 'Invalid plan catalog items';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text || catalog_key, 0));
  select s.value, s.updated_at into current_value, current_stamp
    from public.user_sim_state s where s.user_id = owner_id and s.key = catalog_key for update;
  if current_value is not null and jsonb_typeof(current_value) <> 'array' then
    raise exception 'Invalid cloud plan catalog';
  end if;

  with submitted as (
    -- 同一批里同一编号出现多次时，按前端规则保留最终胜出的一份
    select distinct on (e->>'id') e->>'id' as id, e as item
    from jsonb_array_elements(items) with ordinality as t(e, ord)
    order by e->>'id', (e->>'updatedAt')::numeric desc, (coalesce(e->>'deleted', 'false') = 'true') desc, ord desc
  ), existing as (
    select e->>'id' as id, e as item, ord
    from jsonb_array_elements(coalesce(current_value, '[]'::jsonb)) with ordinality as t(e, ord)
  ), kept as (
    select x.ord, case
      when s.item is not null and (
        (s.item->>'updatedAt')::numeric > (x.item->>'updatedAt')::numeric
        or ((s.item->>'updatedAt')::numeric = (x.item->>'updatedAt')::numeric
            and coalesce(s.item->>'deleted', 'false') = 'true' and coalesce(x.item->>'deleted', 'false') <> 'true'))
      then s.item else x.item end as item
    from existing x left join submitted s on s.id = x.id
  ), added as (
    select s.item, row_number() over (order by min(t.ord)) as ord
    from submitted s
    join jsonb_array_elements(items) with ordinality as t(e, ord) on t.e->>'id' = s.id
    where not exists (select 1 from existing x where x.id = s.id)
    group by s.id, s.item
  )
  select coalesce(jsonb_agg(item order by grp, ord), '[]'::jsonb) into merged
  from (select 0 as grp, ord, item from kept union all select 1, ord, item from added) rows;

  if current_value is not null and merged = current_value then
    return jsonb_build_object('updated_at', current_stamp, 'changed', false);
  end if;
  stamp := greatest(now(), coalesce(current_stamp + interval '1 millisecond', now()));
  insert into public.user_sim_state(user_id, key, value, updated_at)
    values (owner_id, catalog_key, merged, stamp)
    on conflict (user_id, key) do update set value = excluded.value, updated_at = excluded.updated_at;
  return jsonb_build_object('updated_at', stamp, 'changed', true);
end;
$$;

revoke all on function public.quality_plan_catalog_index_v1(text) from public, anon;
revoke all on function public.quality_plan_catalog_items_v1(text, text[]) from public, anon;
revoke all on function public.merge_quality_plan_catalog_v1(text, jsonb) from public, anon;
grant execute on function public.quality_plan_catalog_index_v1(text) to authenticated;
grant execute on function public.quality_plan_catalog_items_v1(text, text[]) to authenticated;
grant execute on function public.merge_quality_plan_catalog_v1(text, jsonb) to authenticated;
