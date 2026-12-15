-- Reconcile v1 page reports against the same owner's simulation snapshots.
-- Cache only row identities + closure flags. No writes or triggers on the ledger.
create table watchdog_private.paper_sale_cache (
  owner uuid primary key references auth.users(id) on delete cascade,
  revisions jsonb not null,
  sales jsonb not null
);
alter table watchdog_private.paper_sale_cache enable row level security;
revoke all on watchdog_private.paper_sale_cache from public, anon, authenticated;

create function watchdog_private.paper_sales(uid uuid)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
  revisions_now jsonb;
  result jsonb;
begin
  -- Same snapshot for invalidation and refresh. Client timestamps may repeat.
  with ledger as materialized (
    select key, value, xmin::text || '/' || ctid::text as rev
    from public.user_sim_state
    where user_id = uid and key like 'idb:instant-campaign-v1/%'
  ), revisions as (
    select coalesce(jsonb_object_agg(key,rev),'{}') as r from ledger
  )
  select r, case when c.revisions = r then null else (
    select jsonb_build_object('open',count(*) filter(where not closed),
      'closed',coalesce(jsonb_object_agg(id,true) filter(where closed),'{}'))
    from (
      -- Any conflicting open snapshot wins. A missing ID is not a sale.
      select row_data."recordId" as id, bool_and(coalesce(
        key = 'idb:instant-campaign-v1/' || row_data.id
        and row_data."recordId"<>''
        and jsonb_typeof(row_data."buyAt")='number' and row_data."buyAt">'0'::jsonb
        and jsonb_typeof(row_data.sell->'at')='number' and row_data.sell->'at'>=row_data."buyAt"
        and ((jsonb_typeof(row_data.sell->'closePrice')='number' and row_data.sell->'closePrice'>'0'::jsonb)
          or (row_data.sell->'closePrice' is null and jsonb_typeof(row_data.sell->'value')='number'
              and jsonb_typeof(row_data."exitPrice")='number' and row_data."exitPrice">'0'::jsonb)),false)) closed
      from ledger cross join lateral jsonb_to_record(
        case when jsonb_typeof(value)='object' then value else '{}' end
      ) row_data(id text,"recordId" text,"buyAt" jsonb,sell jsonb,"exitPrice" jsonb)
      group by 1
    ) checked
  ) end into revisions_now,result
  from revisions left join watchdog_private.paper_sale_cache c on c.owner=uid;
  if result is null then
    select sales into result from watchdog_private.paper_sale_cache where owner=uid;
  else
    insert into watchdog_private.paper_sale_cache values(uid,revisions_now,result)
      on conflict(owner) do update set revisions=excluded.revisions,sales=excluded.sales;
  end if;
  return result;
end $$;
revoke all on function watchdog_private.paper_sales(uuid) from public, anon, authenticated;

create function watchdog_private.paper_checked(b jsonb, sales jsonb)
returns jsonb language plpgsql immutable set search_path = pg_catalog as $$
declare
  kept jsonb;
  removed int;
  reported numeric := (b->>'openCount')::numeric;
  remaining numeric;
begin
  select coalesce(jsonb_agg(item order by ord) filter(where not sold),'[]'),
    count(distinct item->>'id') filter(where sold)
    into kept, removed from (
      select item,ord,coalesce(item->>'kind' in ('lag','exit')
        and jsonb_typeof(item->'id')='string' and (sales->'closed') ? (item->>'id'),false) sold
      from jsonb_array_elements(b->'incidents') with ordinality a(item,ord)
    ) rows_checked;
  if removed=0 then return b; end if;
  remaining := greatest(0,reported-removed);
  -- v1 only sends 20 incidents. Trust the account count for a saturated
  -- batch of stale rows, but never discard any unmatched incident or mail.
  if kept='[]' and jsonb_array_length(b->'incidents')=20 then
    remaining := (sales->>'open')::int;
  elsif exists(select 1 from jsonb_array_elements(kept) i where i->>'kind' in ('lag','exit')) then
    remaining := greatest(1,remaining);
  end if;
  return b || jsonb_build_object('incidents',kept,'openCount',remaining);
end $$;
revoke all on function watchdog_private.paper_checked(jsonb,jsonb) from public, anon, authenticated;

-- Lock before reading the cache and before reconciling competing pages.
create or replace function public.paper_watchdog_beat(p_beat jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me uuid := auth.uid();
  w public.paper_watchdog%rowtype;
  checked jsonb;
  sales jsonb;
begin
  if me is null or p_beat is null or pg_column_size(p_beat) > 16000
    or jsonb_typeof(p_beat -> 'incidents') is distinct from 'array'
    or jsonb_typeof(p_beat -> 'openCount') is distinct from 'number'
    or (p_beat->>'openCount') !~ '^[0-9]{1,9}$' then return false; end if;
  select * into w from public.paper_watchdog where owner=me and enabled for update;
  if not found then return false; end if;
  checked := p_beat;
  if p_beat->'incidents'<>'[]' then
    sales := watchdog_private.paper_sales(me);
    checked := watchdog_private.paper_checked(p_beat,sales);
    if checked<>p_beat and checked->'incidents'='[]' and w.last_beat_at > now()-interval '2 minutes'
       and w.beat->>'build' > p_beat->>'build'
       and watchdog_private.paper_checked(w.beat,sales)=w.beat then
      return true;
    end if;
  end if;
  update public.paper_watchdog set last_beat_at=now(),beat=checked,updated_at=now() where owner=me;
  return true;
end $$;
revoke all on function public.paper_watchdog_beat(jsonb) from public, anon;
grant execute on function public.paper_watchdog_beat(jsonb) to authenticated;

-- Recheck at dispatch too, including sales posted after the last page closed.
CREATE OR REPLACE FUNCTION public.paper_watchdog_tick()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  w record;
  response record;
  has_open boolean;
  executor_down boolean;
  state text;
  detail text;
  subject text;
  body text;
  request bigint;
  api_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1);
  mail_from text := (select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_mail_from' limit 1);
  beijing text;
  problem text;
begin
  for w in select * from public.paper_watchdog where pending_request is not null loop
    select status_code, error_msg, timed_out, content into response from net._http_response where id = w.pending_request;
    if found then
      if response.status_code between 200 and 299 then
        update public.paper_watchdog set notified_state = w.pending_state, notified_detail = w.pending_detail, notified_at = now(),
          pending_request = null, pending_state = null, pending_detail = null, pending_at = null, last_mail_error = null,
          last_resend_id = watchdog_private.resend_id(response.content) where owner = w.owner;
      else
        update public.paper_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
          last_mail_error = coalesce('Resend ' || response.status_code, response.error_msg, '发信超时') where owner = w.owner;
      end if;
    elsif w.pending_at < now() - interval '3 minutes' then
      update public.paper_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
        last_mail_error = '发信结果未返回' where owner = w.owner;
    end if;
  end loop;

  problem := watchdog_private.mail_problem(api_key, mail_from);
  perform watchdog_private.note_mail_config('paper', problem);
  if problem is not null then return; end if;

  for w in select x.* from public.paper_watchdog x join watchdog_private.allowed_owner a on a.owner = x.owner
      where x.enabled and x.last_beat_at is not null and x.pending_request is null for update of x loop
    if w.beat->'incidents'<>'[]' then
      w.beat := watchdog_private.paper_checked(w.beat,watchdog_private.paper_sales(w.owner));
      update public.paper_watchdog set beat=w.beat where owner=w.owner and beat<>w.beat;
    end if;
    has_open := coalesce((w.beat ->> 'openCount')::integer, 0) > 0;
    if has_open and w.last_beat_at < now() - interval '5 minutes' then
      select exists (
        select 1 from public.executor_watchdog e
        where e.owner = w.owner and e.enabled
          and (e.notified_state = 'down' or e.pending_state = 'down'
            or (e.last_beat_at is not null and e.last_beat_at < now() - interval '3 minutes'))
      ) into executor_down;
      -- 整机睡眠或断网时执行端也会失联；执行端已报（或待报）失联时，模拟盘不重复发失联邮件。
      continue when executor_down and w.notified_state = 'ok';
      state := 'down';
      detail := '网页超过 5 分钟未收到心跳';
    elsif jsonb_array_length(coalesce(w.beat -> 'incidents', '[]'::jsonb)) > 0 then
      state := 'fault';
      select string_agg(i ->> 'text', '；' order by i ->> 'text') into detail from jsonb_array_elements(w.beat -> 'incidents') i;
    else
      state := 'ok';
      detail := null;
    end if;
    continue when state = w.notified_state and (state <> 'fault' or detail is not distinct from w.notified_detail);
    continue when w.notified_at is not null and w.notified_at > now() - interval '5 minutes';
    continue when w.mails_day = (now() at time zone 'Asia/Shanghai')::date and w.mails_today >= 40;

    beijing := to_char(w.last_beat_at at time zone 'Asia/Shanghai', 'MM-DD HH24:MI:SS');
    subject := case state
      when 'down' then '⚠️ 无知之幕模拟盘失联'
      when 'fault' then '⚠️ 无知之幕模拟盘异常 · ' || left(detail, 80)
      else '✅ 无知之幕模拟盘已恢复' end;
    body := case state
      when 'down' then '模拟盘网页最后一次心跳在 ' || beijing || '（北京时间），已超过 5 分钟没有消息，当前仍有未平仓模拟持仓。' || E'\n'
        || '可能是网页已关闭、标签页卡住、电脑睡眠或断网。若已开启实盘跟单，实盘仅由本机执行端兜底；网页恢复后会自动补算漏掉的分钟。'
      when 'fault' then '模拟盘自查发现：' || E'\n' || replace(detail, '；', E'\n') || E'\n\n' || '最后心跳：' || beijing || '（北京时间）'
      else '模拟盘恢复正常，最后心跳：' || beijing || '（北京时间）。之前的状态：'
        || case w.notified_state when 'down' then '失联' else '异常' end end
      || E'\n\n' || '（模拟盘云端看门狗 paper-watchdog-v1，可在网页「实盘持仓」里关闭）';

    request := net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object('from', mail_from, 'to', jsonb_build_array(w.recipient), 'subject', subject, 'text', body),
      headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 15000);
    update public.paper_watchdog set pending_request = request, pending_state = state, pending_detail = detail, pending_at = now(),
      last_mail_attempt_at = now(),
      mails_today = case when mails_day = (now() at time zone 'Asia/Shanghai')::date then mails_today + 1 else 1 end,
      mails_day = (now() at time zone 'Asia/Shanghai')::date
    where owner = w.owner;
  end loop;
end $function$;
revoke all on function public.paper_watchdog_tick() from public, anon, authenticated;

-- Retire already delivered historical lag reports without mailing them again.
-- Keep the delivery timestamps, provider receipt and daily quota intact.
do $$
declare w record; sales jsonb; checked jsonb;
begin
  for w in select * from public.paper_watchdog where enabled and beat is not null
      and pending_request is null for update loop
    sales := watchdog_private.paper_sales(w.owner);
    checked := watchdog_private.paper_checked(w.beat,sales);
    update public.paper_watchdog set beat=checked where owner=w.owner and beat<>checked;
    if checked->'incidents'='[]' and checked->>'openCount'='0'
       and sales->>'open'='0' and sales->'closed'<>'{}'
       and w.notified_state='fault' and w.notified_detail ~ '^([^；]+ 模拟盘判定落后 [0-9]+ 分钟；?)+$' then
      update public.paper_watchdog set notified_state='ok',notified_detail=null where owner=w.owner;
    end if;
  end loop;
end $$;
