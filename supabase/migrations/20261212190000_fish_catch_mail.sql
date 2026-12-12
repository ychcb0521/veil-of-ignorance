-- new-fish-mail-v1：「已入选发到邮箱」改为新鱼进入列表即发，每个信号只发一次（跨设备、跨标签）。
-- 【用户要求】2026-12-12「进入新鱼之后，立马发邮件。一个信号只发一次。」
-- 只做增量：新增表与两个函数，不改旧表、旧函数。catch_key = 信号身份（交易所:合约@信号时间，signalDedupKey）。
-- 抢占规则：没有记录 → 抢到；有记录但未发出且抢占超过 2 分钟（抢到的页面中途关闭）→ 允许重抢；已发出 → 永不再发。

create table if not exists public.fish_catch_mail (
  owner uuid not null references auth.users(id) on delete cascade,
  catch_key text not null check (char_length(catch_key) between 1 and 200),
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (owner, catch_key)
);
alter table public.fish_catch_mail enable row level security;
revoke all on public.fish_catch_mail from anon, authenticated;
grant select on public.fish_catch_mail to authenticated;
drop policy if exists fish_catch_mail_owner_read on public.fish_catch_mail;
create policy fish_catch_mail_owner_read on public.fish_catch_mail for select to authenticated using (owner = auth.uid());

create or replace function public.fish_catch_mail_claim_v1(p_catch_key text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_owner uuid := auth.uid(); v_claimed boolean;
begin
  if v_owner is null then raise exception 'not authenticated'; end if;
  if p_catch_key is null or char_length(p_catch_key) not between 1 and 200 then raise exception 'invalid catch key'; end if;
  insert into public.fish_catch_mail as m (owner, catch_key) values (v_owner, p_catch_key)
  on conflict (owner, catch_key) do update set claimed_at = now()
    where m.sent_at is null and m.claimed_at < now() - interval '2 minutes'
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end $$;

create or replace function public.fish_catch_mail_sent_v1(p_catch_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  update public.fish_catch_mail set sent_at = coalesce(sent_at, now()) where owner = auth.uid() and catch_key = p_catch_key;
end $$;

revoke all on function public.fish_catch_mail_claim_v1(text) from public, anon;
revoke all on function public.fish_catch_mail_sent_v1(text) from public, anon;
grant execute on function public.fish_catch_mail_claim_v1(text) to authenticated;
grant execute on function public.fish_catch_mail_sent_v1(text) to authenticated;
