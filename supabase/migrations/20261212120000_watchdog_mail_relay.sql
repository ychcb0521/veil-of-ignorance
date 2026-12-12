-- watchdog-mail-relay-v1（2026-12-12 用户：「工程师去修」）
--
-- 现象：watchdog_mail_status_v1 两个看门狗都是 configProblem = missing_api_key、state = not_attempted——
-- Supabase Vault 里没有 resend_api_key，两个 tick 函数每分钟在发信前直接 return，从未发信。
-- 本站服务器（Vercel api/send-mail.ts）早已配好 RESEND_API_KEY 和 MAIL_FROM。
--
-- 修法：Vault 有完整 Resend 配置时照旧直发（行为与 20261211093729 相同）；没有时改由本站服务器代发：
--   1. tick 把这封信（收件人、标题、正文）写进 watchdog_private.mail_outbox，配一个一次性随机令牌（244 位）；
--   2. 经 pg_net 把令牌 POST 到 https://www.veilofignorance.tech/api/watchdog-mail；
--   3. 本站接口用令牌调 watchdog_mail_claim_v1 领取这封信（5 分钟内、只能领一次），再用本站的 Resend 密钥发出，
--      回执里的 HTTP 状态和 Resend 编号照旧记进看门狗表。
-- 不新增任何机密，也不需要把 Resend 密钥再存进 Supabase。收件人和正文只由数据库决定，令牌泄露最多让同一封信再发一次给原收件人。
--
-- 只做增量：新增表、列和函数，替换两个 tick 与回执函数的实现（入参、cron 名称、判定、限频、恢复语义不变）；
-- 回执新增 transport / directConfigProblem / lastTransport 字段，旧页面忽略即可。

alter table public.executor_watchdog add column if not exists pending_transport text,
  add column if not exists last_mail_transport text;
alter table public.paper_watchdog add column if not exists pending_transport text,
  add column if not exists last_mail_transport text;

create table if not exists watchdog_private.mail_outbox (
  token text primary key check (token ~ '^[0-9a-f]{64}$'),
  book text not null check (book in ('live', 'paper')),
  owner uuid not null,
  recipient text not null,
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz
);
revoke all on table watchdog_private.mail_outbox from public, anon, authenticated;

-- 中转地址可在 Vault 用 watchdog_relay_url 覆盖（不填即正式站）。
create or replace function watchdog_private.relay_url()
returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(btrim((select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_relay_url' limit 1)), ''),
                  'https://www.veilofignorance.tech/api/watchdog-mail')
$$;
revoke all on function watchdog_private.relay_url() from public, anon, authenticated;

create or replace function watchdog_private.mail_transport(api_key text, mail_from text)
returns text language sql immutable set search_path = '' as $$
  select case when watchdog_private.mail_problem(api_key, mail_from) is null then 'direct' else 'relay' end
$$;
revoke all on function watchdog_private.mail_transport(text, text) from public, anon, authenticated;

create or replace function watchdog_private.mail_error(transport text, status integer, content text, error_msg text)
returns text language plpgsql immutable set search_path = '' as $$
declare detail text;
begin
  if status is null then return coalesce(error_msg, '发信超时'); end if;
  if transport = 'relay' then
    begin detail := left(content::jsonb ->> 'error', 200); exception when others then detail := null; end;
    return '本站中转 ' || status || coalesce('：' || detail, '');
  end if;
  return 'Resend ' || status;
end
$$;
revoke all on function watchdog_private.mail_error(text, integer, text, text) from public, anon, authenticated;

create or replace function watchdog_private.send_mail(transport text, p_book text, p_owner uuid, p_recipient text,
  p_subject text, p_body text, api_key text, mail_from text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare token text;
begin
  if transport = 'direct' then
    return net.http_post(
      url := 'https://api.resend.com/emails',
      body := jsonb_build_object('from', mail_from, 'to', jsonb_build_array(p_recipient), 'subject', p_subject, 'text', p_body),
      headers := jsonb_build_object('Authorization', 'Bearer ' || api_key, 'Content-Type', 'application/json'),
      timeout_milliseconds := 15000);
  end if;
  -- 两个 gen_random_uuid（PG13+ 内置，不依赖 pgcrypto 所在模式）拼成 64 位十六进制，共 244 位随机。
  token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into watchdog_private.mail_outbox (token, book, owner, recipient, subject, body)
    values (token, p_book, p_owner, p_recipient, p_subject, p_body);
  return net.http_post(
    url := watchdog_private.relay_url(),
    body := jsonb_build_object('token', token),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 20000);
end
$$;
revoke all on function watchdog_private.send_mail(text, text, uuid, text, text, text, text, text) from public, anon, authenticated;

-- 本站中转用一次性令牌领取一封信：5 分钟内有效、只能领一次。猜不到令牌就领不到任何内容。
create or replace function public.watchdog_mail_claim_v1(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare mail jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  update watchdog_private.mail_outbox set claimed_at = now()
    where token = p_token and claimed_at is null and created_at > now() - interval '5 minutes'
    returning jsonb_build_object('to', recipient, 'subject', subject, 'text', body) into mail;
  return mail;
end
$$;
revoke all on function public.watchdog_mail_claim_v1(text) from public;
grant execute on function public.watchdog_mail_claim_v1(text) to anon, authenticated;

create or replace function public.watchdog_mail_status_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  me uuid := auth.uid();
begin
  if me is null or not exists (select 1 from watchdog_private.allowed_owner where owner = me) then
    raise exception '当前账号未开通云端看门狗' using errcode = '42501';
  end if;
  select jsonb_object_agg(m.book, jsonb_build_object(
    -- 有中转后，缺 Vault 密钥不再阻止发信：configProblem 只在两条通道都不可用时出现（目前中转恒可用，故为 null）。
    'configProblem', null,
    'transport', watchdog_private.mail_transport(
      (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1),
      (select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_mail_from' limit 1)),
    'directConfigProblem', watchdog_private.mail_problem(
      (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1),
      (select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_mail_from' limit 1)),
    'lastTransport', m.last_mail_transport,
    'cronObservedProblem', o.problem,
    'cronObservedAt', o.changed_at,
    'state', case when not m.enabled then 'disabled' when m.pending_request is not null then 'pending'
                  when m.last_mail_error is not null then 'failed' when m.notified_at is not null then 'accepted'
                  else 'not_attempted' end,
    'attemptedAt', m.last_mail_attempt_at, 'acceptedAt', m.notified_at,
    'providerId', m.last_resend_id, 'error', m.last_mail_error
  )) into result
  from (
    select 'live' as book, enabled, pending_request, last_mail_error, notified_at, last_mail_attempt_at, last_resend_id, last_mail_transport
      from public.executor_watchdog where owner = me
    union all
    select 'paper', enabled, pending_request, last_mail_error, notified_at, last_mail_attempt_at, last_resend_id, last_mail_transport
      from public.paper_watchdog where owner = me
  ) m left join watchdog_private.mail_config_observation o on o.book = m.book;
  return coalesce(result, '{}'::jsonb);
end
$$;
revoke all on function public.watchdog_mail_status_v1() from public, anon;
grant execute on function public.watchdog_mail_status_v1() to authenticated;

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
  problem text;
  transport text;
begin
  for w in select * from public.executor_watchdog where pending_request is not null loop
    select status_code, error_msg, timed_out, content into response from net._http_response where id = w.pending_request;
    if found then
      if response.status_code between 200 and 299 then
        update public.executor_watchdog set notified_state = w.pending_state, notified_detail = w.pending_detail, notified_at = now(),
          pending_request = null, pending_state = null, pending_detail = null, pending_at = null, last_mail_error = null,
          last_resend_id = watchdog_private.resend_id(response.content), last_mail_transport = w.pending_transport where owner = w.owner;
      else
        update public.executor_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
          last_mail_error = watchdog_private.mail_error(w.pending_transport, response.status_code, response.content, response.error_msg),
          last_mail_transport = w.pending_transport where owner = w.owner;
      end if;
    elsif w.pending_at < now() - interval '3 minutes' then
      update public.executor_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
        last_mail_error = '发信结果未返回', last_mail_transport = w.pending_transport where owner = w.owner;
    end if;
  end loop;

  -- Vault 里有完整的 Resend 配置就照旧直发；否则交本站服务器代发（watchdog-mail-relay-v1），不再因缺密钥整轮跳过。
  transport := watchdog_private.mail_transport(api_key, mail_from);
  problem := null;
  perform watchdog_private.note_mail_config('live', problem);
  delete from watchdog_private.mail_outbox where created_at < now() - interval '1 day';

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

    request := watchdog_private.send_mail(transport, 'live', w.owner, w.recipient, subject, body, api_key, mail_from);
    update public.executor_watchdog set pending_request = request, pending_state = state, pending_detail = detail, pending_at = now(), pending_transport = transport,
      last_mail_attempt_at = now(),
      mails_today = case when mails_day = (now() at time zone 'Asia/Shanghai')::date then mails_today + 1 else 1 end,
      mails_day = (now() at time zone 'Asia/Shanghai')::date
    where owner = w.owner;
  end loop;
end $$;
revoke all on function public.executor_watchdog_tick() from public, anon, authenticated;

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
  problem text;
  transport text;
begin
  for w in select * from public.paper_watchdog where pending_request is not null loop
    select status_code, error_msg, timed_out, content into response from net._http_response where id = w.pending_request;
    if found then
      if response.status_code between 200 and 299 then
        update public.paper_watchdog set notified_state = w.pending_state, notified_detail = w.pending_detail, notified_at = now(),
          pending_request = null, pending_state = null, pending_detail = null, pending_at = null, last_mail_error = null,
          last_resend_id = watchdog_private.resend_id(response.content), last_mail_transport = w.pending_transport where owner = w.owner;
      else
        update public.paper_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
          last_mail_error = watchdog_private.mail_error(w.pending_transport, response.status_code, response.content, response.error_msg),
          last_mail_transport = w.pending_transport where owner = w.owner;
      end if;
    elsif w.pending_at < now() - interval '3 minutes' then
      update public.paper_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
        last_mail_error = '发信结果未返回', last_mail_transport = w.pending_transport where owner = w.owner;
    end if;
  end loop;

  -- Vault 里有完整的 Resend 配置就照旧直发；否则交本站服务器代发（watchdog-mail-relay-v1），不再因缺密钥整轮跳过。
  transport := watchdog_private.mail_transport(api_key, mail_from);
  problem := null;
  perform watchdog_private.note_mail_config('paper', problem);
  delete from watchdog_private.mail_outbox where created_at < now() - interval '1 day';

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

    request := watchdog_private.send_mail(transport, 'paper', w.owner, w.recipient, subject, body, api_key, mail_from);
    update public.paper_watchdog set pending_request = request, pending_state = state, pending_detail = detail, pending_at = now(), pending_transport = transport,
      last_mail_attempt_at = now(),
      mails_today = case when mails_day = (now() at time zone 'Asia/Shanghai')::date then mails_today + 1 else 1 end,
      mails_day = (now() at time zone 'Asia/Shanghai')::date
    where owner = w.owner;
  end loop;
end $$;
revoke all on function public.paper_watchdog_tick() from public, anon, authenticated;
