-- Keep the latest mail receipt separate from heartbeat health.
alter table public.executor_watchdog add column if not exists last_mail_attempt_at timestamptz,
  add column if not exists last_resend_id text;
alter table public.paper_watchdog add column if not exists last_mail_attempt_at timestamptz,
  add column if not exists last_resend_id text;

create table if not exists watchdog_private.mail_config_observation (
  book text primary key check (book in ('live', 'paper')),
  problem text,
  changed_at timestamptz not null default now()
);
revoke all on table watchdog_private.mail_config_observation from public, anon, authenticated;

create or replace function watchdog_private.mail_problem(api_key text, mail_from text)
returns text language sql immutable set search_path = '' as $$
  select case when nullif(btrim(api_key), '') is null then 'missing_api_key'
              when nullif(btrim(mail_from), '') is null or strpos(mail_from, '@') = 0 then 'missing_sender'
         end
$$;
revoke all on function watchdog_private.mail_problem(text, text) from public, anon, authenticated;

create or replace function watchdog_private.note_mail_config(p_book text, p_problem text)
returns void language sql set search_path = '' as $$
  insert into watchdog_private.mail_config_observation as prior (book, problem) values (p_book, p_problem)
  on conflict (book) do update set problem = excluded.problem, changed_at = now()
  where prior.problem is distinct from excluded.problem
$$;
revoke all on function watchdog_private.note_mail_config(text, text) from public, anon, authenticated;

create or replace function watchdog_private.resend_id(body text)
returns text language plpgsql immutable set search_path = '' as $$
declare id text;
begin
  id := body::jsonb ->> 'id';
  return case when id ~ '^[[:alnum:]-]{1,80}$' then id end;
exception when invalid_text_representation then
  return null;
end
$$;
revoke all on function watchdog_private.resend_id(text) from public, anon, authenticated;

-- Only the signed-in, enabled-for-use account can read its own mail receipts.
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
    'configProblem', watchdog_private.mail_problem(
      (select decrypted_secret from vault.decrypted_secrets where name = 'resend_api_key' limit 1),
      (select decrypted_secret from vault.decrypted_secrets where name = 'watchdog_mail_from' limit 1)),
    'cronObservedProblem', o.problem,
    'cronObservedAt', o.changed_at,
    'state', case when not m.enabled then 'disabled' when m.pending_request is not null then 'pending'
                  when m.last_mail_error is not null then 'failed' when m.notified_at is not null then 'accepted'
                  else 'not_attempted' end,
    'attemptedAt', m.last_mail_attempt_at, 'acceptedAt', m.notified_at,
    'providerId', m.last_resend_id, 'error', m.last_mail_error
  )) into result
  from (
    select 'live' as book, enabled, pending_request, last_mail_error, notified_at, last_mail_attempt_at, last_resend_id
      from public.executor_watchdog where owner = me
    union all
    select 'paper', enabled, pending_request, last_mail_error, notified_at, last_mail_attempt_at, last_resend_id
      from public.paper_watchdog where owner = me
  ) m left join watchdog_private.mail_config_observation o on o.book = m.book;
  return coalesce(result, '{}'::jsonb);
end
$$;
revoke all on function public.watchdog_mail_status_v1() from public, anon;
grant execute on function public.watchdog_mail_status_v1() to authenticated;

-- Cron names, recipients, fault decisions, rate limits, and recovery semantics stay unchanged.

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
begin
  for w in select * from public.executor_watchdog where pending_request is not null loop
    select status_code, error_msg, timed_out, content into response from net._http_response where id = w.pending_request;
    if found then
      if response.status_code between 200 and 299 then
        update public.executor_watchdog set notified_state = w.pending_state, notified_detail = w.pending_detail, notified_at = now(),
          pending_request = null, pending_state = null, pending_detail = null, pending_at = null, last_mail_error = null,
          last_resend_id = watchdog_private.resend_id(response.content) where owner = w.owner;
      else
        update public.executor_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
          last_mail_error = coalesce('Resend ' || response.status_code, response.error_msg, '发信超时') where owner = w.owner;
      end if;
    elsif w.pending_at < now() - interval '3 minutes' then
      update public.executor_watchdog set pending_request = null, pending_state = null, pending_detail = null, pending_at = null,
        last_mail_error = '发信结果未返回' where owner = w.owner;
    end if;
  end loop;

  problem := watchdog_private.mail_problem(api_key, mail_from);
  perform watchdog_private.note_mail_config('live', problem);
  if problem is not null then return; end if;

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
      last_mail_attempt_at = now(),
      mails_today = case when mails_day = (now() at time zone 'Asia/Shanghai')::date then mails_today + 1 else 1 end,
      mails_day = (now() at time zone 'Asia/Shanghai')::date
    where owner = w.owner;
  end loop;
end $$;
revoke all on function public.paper_watchdog_tick() from public, anon, authenticated;
