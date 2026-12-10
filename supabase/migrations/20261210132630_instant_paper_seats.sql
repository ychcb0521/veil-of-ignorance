-- Account-wide paper reservations and immutable outcomes. No changes to existing tables.
create table public.instant_auto_seats (
  owner uuid not null default auth.uid(), book text not null check (book in ('paper','live')),
  campaign text not null, symbol text not null, outcome text not null check (outcome in ('held','released','full','occupied')),
  since_ms bigint not null, until_ms bigint, source jsonb, seq bigint generated always as identity, capture_key text, holder text,
  primary key (owner,book,campaign)
);
alter table public.instant_auto_seats enable row level security;
create policy own_seats on public.instant_auto_seats to authenticated
  using (owner=(select auth.uid())) with check (owner=(select auth.uid()));
revoke all on public.instant_auto_seats from public,anon,authenticated;
grant select on public.instant_auto_seats to authenticated;
-- Only the account-checked allocator may change reservations.
create schema instant_seat_private;
revoke all on schema instant_seat_private from public;
grant usage on schema instant_seat_private to authenticated;
create unique index instant_auto_seats_capture on public.instant_auto_seats(owner,book,capture_key) where capture_key is not null;
create index instant_auto_seats_receipts on public.instant_auto_seats(owner,book,seq) where outcome='full';
create index instant_auto_seats_active on public.instant_auto_seats(owner,symbol) where book='paper' and outcome='held';
create index instant_auto_seats_closed on public.instant_auto_seats(owner,until_ms) where book='paper' and outcome='released';

create function instant_seat_private.allocate(p_owner uuid,p_campaign text,p_symbol text,p_at bigint,
  p_action text,p_seed jsonb,p_source jsonb,p_key text default null,p_agent text default null) returns text language plpgsql security definer set search_path='' as $$
declare
  ts bigint;
  decision text;
begin
  if auth.uid() is null or auth.uid() is distinct from p_owner or nullif(p_campaign,'') is null or nullif(p_symbol,'') is null
    or p_at is null or p_at < 0 or p_action not in ('reserve','release','live-full','seed') or p_action is null then
    raise exception 'invalid seat request'; end if;
  perform pg_advisory_xact_lock(hashtextextended('instant-seat:'||p_owner::text,0));
  ts:=floor(extract(epoch from clock_timestamp())*1000);
  if p_action='live-full' then
    insert into public.instant_auto_seats values(p_owner,'live',p_campaign,p_symbol,'full',p_at,null,p_source) on conflict do nothing;
    return 'full';
  end if;
  if p_action='release' then
    insert into public.instant_auto_seats values(p_owner,'paper',p_campaign,p_symbol,'released',p_at,p_at,null)
      on conflict(owner,book,campaign) do update set outcome='released',until_ms=ts
      where instant_auto_seats.outcome='held';
    return 'released';
  end if;
  -- Import outstanding old-version jobs idempotently. A stale browser cannot resurrect a release.
  insert into public.instant_auto_seats(owner,book,campaign,symbol,outcome,since_ms)
    select p_owner,'paper',j.id,j.symbol,'held',j.at from jsonb_to_recordset(p_seed) as j(id text,symbol text,at bigint)
    where not exists(select 1 from public.user_sim_state s where s.user_id=p_owner and s.key='idb:instant-campaign-v1/'||j.id)
    on conflict do nothing;
  -- A compatible older page may archive the close before an upgraded tab reconciles.
  update public.instant_auto_seats t set outcome='released',until_ms=ts
    where t.owner=p_owner and t.book='paper' and t.outcome='held'
      and exists(select from public.user_sim_state s where s.user_id=p_owner and s.key='idb:instant-campaign-v1/'||t.campaign);
  if p_action='seed' then return 'seeded'; end if;
  select case when outcome='held' and holder is not null and holder is distinct from p_agent then 'other-device' else outcome end
    into decision from public.instant_auto_seats where owner=p_owner and book='paper' and campaign=p_campaign;
  if found then return decision; end if;
  select case when outcome='full' then 'full' else 'occupied' end into decision from public.instant_auto_seats
    where owner=p_owner and book='paper' and capture_key=p_key;
  if found then return decision; end if;
  if exists(select from public.instant_auto_seats where owner=p_owner and book='paper' and outcome='held' and symbol=p_symbol) then
    decision:='occupied';
  elsif (select count(distinct symbol) from public.instant_auto_seats where owner=p_owner and book='paper' and outcome='held')>=6
     or (select count(distinct symbol) from public.instant_auto_seats where owner=p_owner and book='paper'
       and outcome in ('held','released') and since_ms<=p_at and (until_ms is null or until_ms>p_at))>=6 then
    decision:='full';
  else decision:='held'; end if;
  insert into public.instant_auto_seats values(p_owner,'paper',p_campaign,p_symbol,decision,ts,null,
    case when decision='full' then p_source end,default,p_key,p_agent);
  return decision;
end $$;
revoke all on function instant_seat_private.allocate(uuid,text,text,bigint,text,jsonb,jsonb,text,text) from public,anon;
grant execute on function instant_seat_private.allocate(uuid,text,text,bigint,text,jsonb,jsonb,text,text) to authenticated;

create function public.instant_paper_seat(p_owner uuid,p_campaign text,p_symbol text,p_at bigint,
  p_action text,p_seed jsonb,p_source jsonb,p_key text default null,p_agent text default null)
  returns text language sql security invoker set search_path='' as $$
    select instant_seat_private.allocate(p_owner,p_campaign,p_symbol,p_at,p_action,p_seed,p_source,p_key,p_agent);
$$;
revoke all on function public.instant_paper_seat(uuid,text,text,bigint,text,jsonb,jsonb,text,text) from public,anon;
grant execute on function public.instant_paper_seat(uuid,text,text,bigint,text,jsonb,jsonb,text,text) to authenticated;
