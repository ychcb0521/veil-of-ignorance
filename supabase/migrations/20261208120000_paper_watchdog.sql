-- paper-watchdog-v1（2026-12-08：模拟盘云端看门狗，复用 Supabase pg_cron + pg_net + Resend）
--
-- 开着网页时每分钟向 paper_watchdog 上报心跳和自查结果（网页已登录，不需要额外令牌）。
-- 数据库每分钟检查一次（pg_cron）：
--   1. 手上有模拟持仓（openCount > 0）且超过 5 分钟未收到心跳 → 报警「模拟盘失联」；
--      若执行端看门狗已报失联（或已超 3 分钟失联），则抑制本次模拟盘失联邮件，避免整机睡眠/断网时收到两封。
--   2. 网页还开着但判定落后超过 3 分钟，或退出/卖出邮件到点超过 2 分钟未落账/未发出 → 报警「模拟盘异常」。
--   3. 恢复后再发一封「已恢复」。同一账号两封邮件至少间隔 5 分钟，每天最多 40 封。
--
-- 依赖 20261207120000_executor_watchdog.sql 先运行（提供 watchdog_private.allowed_owner、pg_cron、pg_net 与 Vault 密钥）。
-- 只新增表、函数和定时任务，不改动已有对象（向后兼容）。

create table if not exists public.paper_watchdog (
  owner uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  recipient text not null check (length(recipient) <= 254 and recipient ~ '^[^[:space:]@,;<>"]+@[^[:space:]@,;<>"]+\.[^[:space:]@,;<>"]+$'),
  last_beat_at timestamptz,
  beat jsonb,
  notified_state text not null default 'ok' check (notified_state in ('ok','down','fault')),
  notified_detail text,
  notified_at timestamptz,
  pending_request bigint,
  pending_state text,
  pending_detail text,
  pending_at timestamptz,
  last_mail_error text,
  mails_day date,
  mails_today integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.paper_watchdog enable row level security;
drop policy if exists "Owners read paper watchdog" on public.paper_watchdog;
create policy "Owners read paper watchdog" on public.paper_watchdog for select to authenticated using (auth.uid() = owner);
revoke insert, update, delete on public.paper_watchdog from anon, authenticated;
revoke select on public.paper_watchdog from anon, authenticated;
grant select (owner, enabled, recipient, last_beat_at, beat, notified_state, notified_detail, notified_at, last_mail_error, updated_at)
  on public.paper_watchdog to authenticated;

-- 网页（已登录）开启／关闭模拟盘看门狗。
create or replace function public.paper_watchdog_register(p_recipient text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception '请先登录'; end if;
  if not exists (select 1 from watchdog_private.allowed_owner where owner = me) then raise exception '当前账号未开通云端看门狗'; end if;
  insert into public.paper_watchdog as w (owner, enabled, recipient)
  values (me, p_enabled, p_recipient)
  on conflict (owner) do update set enabled = excluded.enabled, recipient = excluded.recipient,
    -- 重新开启或变更设置后从下一次心跳重新计时。
    last_beat_at = null, beat = null, notified_state = 'ok', notified_detail = null,
    updated_at = now();
end $$;
revoke all on function public.paper_watchdog_register(text, boolean) from public, anon;
grant execute on function public.paper_watchdog_register(text, boolean) to authenticated;

-- 网页每分钟上报模拟盘心跳与自查异常（已登录态）。
create or replace function public.paper_watchdog_beat(p_beat jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me uuid := auth.uid();
  updated integer;
begin
  if me is null or p_beat is null or pg_column_size(p_beat) > 16000
    or jsonb_typeof(p_beat -> 'incidents') is distinct from 'array'
    or jsonb_typeof(p_beat -> 'openCount') is distinct from 'number' then
    return false;
  end if;
  update public.paper_watchdog set last_beat_at = now(), beat = p_beat, updated_at = now()
  where owner = me and enabled;
  get diagnostics updated = row_count;
  return updated = 1;
end $$;
revoke all on function public.paper_watchdog_beat(jsonb) from public, anon;
grant execute on function public.paper_watchdog_beat(jsonb) to authenticated;

-- 每分钟：核对上一轮发信结果，再检查每个已开启账号的模拟盘状态。
create or replace function public.paper_watchdog_tick()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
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
begin
  for w in select * from public.paper_watchdog where pending_request is not null loop
    select status_code, error_msg, timed_out into response from net._http_response where id = w.pending_request;
    if found then
      if response.status_code between 200 and 299 then
        update public.paper_watchdog set notified_state = w.pending_state, notified_detail = w.pending_detail, notified_at = now(),
          pending_request = null, pending_state = null, pending_detail = null, pending_at = null, last_mail_error = null where owner = w.owner;
      else
        update public.paper_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
          last_mail_error = coalesce('Resend ' || response.status_code, response.error_msg, '发信超时') where owner = w.owner;
      end if;
    elsif w.pending_at < now() - interval '3 minutes' then
      update public.paper_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
        last_mail_error = '发信结果未返回' where owner = w.owner;
    end if;
  end loop;

  if api_key is null or mail_from is null then return; end if;

  for w in select x.* from public.paper_watchdog x join watchdog_private.allowed_owner a on a.owner = x.owner
      where x.enabled and x.last_beat_at is not null and x.pending_request is null loop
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
        || case w.notified_state when 'down' then '失联' else coalesce(w.notified_detail, '异常') end end
      || E'\n\n' || '（模拟盘云端看门狗 paper-watchdog-v1，可在网页「实盘持仓」里关闭）';

    request := net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object('from', mail_from, 'to', jsonb_build_array(w.recipient), 'subject', subject, 'text', body),
      headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 15000);
    update public.paper_watchdog set pending_request = request, pending_state = state, pending_detail = detail, pending_at = now(),
      mails_today = case when mails_day = (now() at time zone 'Asia/Shanghai')::date then mails_today + 1 else 1 end,
      mails_day = (now() at time zone 'Asia/Shanghai')::date
    where owner = w.owner;
  end loop;
end $$;
revoke all on function public.paper_watchdog_tick() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'paper-watchdog';
select cron.schedule('paper-watchdog', '* * * * *', 'select public.paper_watchdog_tick()');
