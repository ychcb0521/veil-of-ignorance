-- Preserve historical outcomes, ownership and same-symbol exclusion.
create or replace function instant_seat_private.allocate(p_owner uuid,p_campaign text,p_symbol text,p_at bigint,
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
  else decision:='held'; end if;
  insert into public.instant_auto_seats values(p_owner,'paper',p_campaign,p_symbol,decision,ts,null,
    null,default,p_key,p_agent);
  return decision;
end $$;
