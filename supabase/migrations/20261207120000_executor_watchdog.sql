-- executor-watchdog-v1（2026-12-07 用户选择方案 B：用自家 Supabase + Resend 做云端看门狗）
--
-- 本机执行端每分钟把心跳和自查结果写进 executor_watchdog（凭网页下发的令牌，库里只存它的 SHA-256）。
-- 数据库每分钟检查一次（pg_cron），执行端超过 3 分钟没有心跳、或心跳里报告了异常，就直接经 pg_net 调 Resend 发邮件；
-- 恢复后再发一封「已恢复」。同一账号两封邮件至少间隔 5 分钟，每天最多 40 封。不依赖网页、Vercel 或用户电脑。
--
-- 只新增表、函数和定时任务，不改动已有对象（向后兼容）。Resend 密钥和发件人由用户本人另行写入 Vault，见
-- docs/executor-watchdog-setup.md；本文件不含任何密钥。

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists watchdog_private;
revoke all on schema watchdog_private from public, anon, authenticated;

-- 允许使用看门狗发信的账号（防止注册用户借本站额度给任意地址发信）。
create table if not exists watchdog_private.allowed_owner (owner uuid primary key);

create table if not exists public.executor_watchdog (
  owner uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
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
alter table public.executor_watchdog enable row level security;
drop policy if exists "Owners read executor watchdog" on public.executor_watchdog;
create policy "Owners read executor watchdog" on public.executor_watchdog for select to authenticated using (auth.uid() = owner);
revoke insert, update, delete on public.executor_watchdog from anon, authenticated;
-- 令牌摘要不对外：网页只读状态列。
revoke select on public.executor_watchdog from anon, authenticated;
grant select (owner, enabled, recipient, last_beat_at, beat, notified_state, notified_detail, notified_at, last_mail_error, updated_at)
  on public.executor_watchdog to authenticated;

-- 网页（已登录）开启／关闭看门狗，并换新令牌摘要。
create or replace function public.executor_watchdog_register(p_token_hash text, p_recipient text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception '请先登录'; end if;
  if not exists (select 1 from watchdog_private.allowed_owner where owner = me) then raise exception '当前账号未开通云端看门狗'; end if;
  insert into public.executor_watchdog as w (owner, enabled, token_hash, recipient)
  values (me, p_enabled, p_token_hash, p_recipient)
  on conflict (owner) do update set enabled = excluded.enabled, token_hash = excluded.token_hash, recipient = excluded.recipient,
    -- 换新令牌后从第一次心跳重新计时，不拿旧心跳判失联。
    last_beat_at = null, beat = null, notified_state = 'ok', notified_detail = null,
    updated_at = now();
end $$;
revoke all on function public.executor_watchdog_register(text, text, boolean) from public, anon;
grant execute on function public.executor_watchdog_register(text, text, boolean) to authenticated;

-- 本机执行端上报心跳（凭令牌，不需要登录）。令牌不对返回 false。
create or replace function public.executor_watchdog_beat(p_owner uuid, p_token text, p_beat jsonb)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare updated integer;
begin
  if p_token is null or length(p_token) <> 64 or p_beat is null or pg_column_size(p_beat) > 16000
    or jsonb_typeof(p_beat -> 'incidents') is distinct from 'array' then return false; end if;
  update public.executor_watchdog set last_beat_at = now(), beat = p_beat, updated_at = now()
  where owner = p_owner and enabled and token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  get diagnostics updated = row_count;
  return updated = 1;
end $$;
revoke all on function public.executor_watchdog_beat(uuid, text, jsonb) from public;
grant execute on function public.executor_watchdog_beat(uuid, text, jsonb) to anon, authenticated;

-- 每分钟：先核对上一轮发信结果，再判断每个账号的状态，需要时发信。
create or replace function public.executor_watchdog_tick()
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  w record;
  response record;
  state text;
  detail text;
  subject text;
  body text;
  request bigint;
  api_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1);
  mail_from text := (select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_mail_from' limit 1);
  beijing text;
begin
  for w in select * from public.executor_watchdog where pending_request is not null loop
    select status_code, error_msg, timed_out into response from net._http_response where id = w.pending_request;
    if found then
      if response.status_code between 200 and 299 then
        update public.executor_watchdog set notified_state = w.pending_state, notified_detail = w.pending_detail, notified_at = now(),
          pending_request = null, pending_state = null, pending_detail = null, pending_at = null, last_mail_error = null where owner = w.owner;
      else
        update public.executor_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
          last_mail_error = coalesce('Resend ' || response.status_code, response.error_msg, '发信超时') where owner = w.owner;
      end if;
    elsif w.pending_at < now() - interval '3 minutes' then
      update public.executor_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
        last_mail_error = '发信结果未返回' where owner = w.owner;
    end if;
  end loop;

  if api_key is null or mail_from is null then return; end if;

  for w in select x.* from public.executor_watchdog x join watchdog_private.allowed_owner a on a.owner = x.owner
      where x.enabled and x.last_beat_at is not null and x.pending_request is null loop
    if w.last_beat_at < now() - interval '3 minutes' then
      state := 'down';
      detail := '执行端失联';
    elsif jsonb_array_length(w.beat -> 'incidents') > 0 then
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
      when 'down' then '⚠️ 无知之幕执行端失联'
      when 'fault' then '⚠️ 无知之幕执行端异常 · ' || left(detail, 80)
      else '✅ 无知之幕执行端已恢复' end;
    body := case state
      when 'down' then '执行端最后一次心跳在 ' || beijing || '（北京时间），已超过 3 分钟没有消息。' || E'\n'
        || '可能是电脑断电、断网、睡眠、重启或执行端进程退出。币安上已挂的止损单仍然有效；需要网页收盘判定的退出、加仓和新开仓都已停止。'
      when 'fault' then '执行端自查发现：' || E'\n' || replace(detail, '；', E'\n') || E'\n\n' || '最后心跳：' || beijing || '（北京时间）'
      else '执行端恢复正常，最后心跳：' || beijing || '（北京时间）。之前的状态：'
        || case w.notified_state when 'down' then '失联' else coalesce(w.notified_detail, '异常') end end
      || E'\n\n' || '（云端看门狗 executor-watchdog-v1，可在网页「实盘持仓」里关闭）';

    request := net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object('from', mail_from, 'to', jsonb_build_array(w.recipient), 'subject', subject, 'text', body),
      headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 15000);
    update public.executor_watchdog set pending_request = request, pending_state = state, pending_detail = detail, pending_at = now(),
      mails_today = case when mails_day = (now() at time zone 'Asia/Shanghai')::date then mails_today + 1 else 1 end,
      mails_day = (now() at time zone 'Asia/Shanghai')::date
    where owner = w.owner;
  end loop;
end $$;
revoke all on function public.executor_watchdog_tick() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'executor-watchdog';
select cron.schedule('executor-watchdog', '* * * * *', 'select public.executor_watchdog_tick()');
