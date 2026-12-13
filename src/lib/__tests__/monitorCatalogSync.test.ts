import { beforeEach, expect, it, vi } from 'vitest';
import { NEW_HOLDING_TEMPLATE_IDS_KEY } from '@/lib/qualityPlanCatalogMerge';
import { refreshMonitorCatalogs } from '@/lib/fish/monitorCatalogSync';
import { __resetSimStateSyncForTests, hydrateSimState, pushSimStateImmediately } from '@/lib/simStateSync';
import * as preferences from '@/lib/fish/fishPreferencesDb';
import { FISH_CAPTURE_TEMPLATES_KEY } from '@/lib/fish/accountSettings';
import { readPersistedStateRaw, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';

type Row = { user_id:string; key:string; value:unknown[]; updated_at:string };
const cloud = vi.hoisted(() => ({
  rows:new Map<string,Row>(), valuesRead:0, writes:0, onWrite:undefined as (()=>void) | undefined, discardCaptureWrite:false,
}));
vi.mock('@/integrations/supabase/client', () => ({
  supabase:{from:()=>{
    const filters = new Map<string,unknown>();
    let columns = '', write:Partial<Row> | undefined, insert = false;
    const results = () => [...cloud.rows.values()].filter(row => [...filters].every(([field,value]) =>
      Array.isArray(value) ? value.includes(row[field as keyof Row]) : row[field as keyof Row] === value));
    const query = {
      select(fields:string) { columns=fields; return query; },
      eq(field:string,value:unknown) { filters.set(field,value); return query; },
      in(field:string,values:string[]) { filters.set(field,values); return query; },
      not() { return query; },
      upsert(payload:Row) {write=payload;insert=true;return query;},
      update(payload:Partial<Row>) {write=payload;return query;},
      abortSignal() { return query; },
      async maybeSingle() {
        if (!write) {cloud.valuesRead++;return {error:null,data:results()[0] ?? null};}
        cloud.onWrite?.();cloud.onWrite=undefined;
        const row = insert ? write as Row : results()[0];
        if (!row) return {error:null,data:null};
        const id = row.user_id+row.key;
        if (insert && cloud.rows.has(id)) return {error:null,data:null};
        const committed = {...row,...write};
        if (cloud.discardCaptureWrite) return {error:null,data:{...committed,value:[]}};
        cloud.rows.set(id,committed);cloud.writes++;
        return {error:null,data:columns.includes('value') ? committed : {updated_at:write.updated_at}};
      },
      then(resolve:(r:unknown)=>void) {
        if (columns.includes('value')) cloud.valuesRead++;
        return Promise.resolve({error:null,data:results()}).then(resolve);
      },
    };
    return query;
  }},
}));
const owner='monitor-A', key='quality_sell_plans_v1', fullKey=getUserPrefix(owner)+key;
const login=(id:string)=>localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id}}));
const plan=(id:string,version:number)=>({id,updatedAt:version,position:0,plan:{id,frozenVersions:{test:'v1'},snapshot:{threshold:version}}});
const remote=(value:unknown[],revision='2026-11-20T00:00:00.000Z')=>cloud.rows.set(owner+key,{user_id:owner,key,value,updated_at:revision});
beforeEach(()=>{localStorage.clear();__resetSimStateSyncForTests();login(owner);cloud.rows.clear();cloud.writes=0;cloud.valuesRead=0;cloud.onWrite=undefined;});

it('resumes a capture template from IndexedDB after reload even when the account has no catalog row', async () => {
  const captureKey = FISH_CAPTURE_TEMPLATES_KEY;
  const full = getUserPrefix(owner) + captureKey;
  const entries = [plan('captured', 2), {id:'old', updatedAt:4, deleted:true}];
  const read = vi.spyOn(preferences, 'readFishPreferences').mockResolvedValue([entries]);
  vi.useFakeTimers();
  try {
    expect(localStorage.getItem(full)).toBeNull();
    await hydrateSimState(owner, [captureKey]);
    expect(read).toHaveBeenCalledWith([full]);
    expect(JSON.parse(readPersistedStateRaw(full)!)).toEqual(entries);
    // A second device creates the first account row while the restored write is queued.
    const other = plan('other', 3);
    cloud.onWrite = () => cloud.rows.set(owner+captureKey, {user_id:owner, key:captureKey, value:[other,plan('old',1)], updated_at:new Date().toISOString()});
    await vi.advanceTimersByTimeAsync(2000);
    const saved = cloud.rows.get(owner+captureKey)?.value;
    expect(saved).toHaveLength(3);
    expect(saved).toEqual(expect.arrayContaining([...entries, other]));
  } finally { read.mockRestore(); vi.useRealTimers(); }
});

it('does not acknowledge a capture save when the returned catalog omits the submitted template', async () => {
  vi.useFakeTimers();
  cloud.discardCaptureWrite = true;
  try {
    const save = pushSimStateImmediately(owner, FISH_CAPTURE_TEMPLATES_KEY, [plan('lost',2)], {preference:true,waitForRetry:true});
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await save).toBe(false);
    expect(cloud.writes).toBe(0);
  } finally { cloud.discardCaptureWrite = false; vi.useRealTimers(); }
});

it.each([true,false])('preserves concurrent cloud edits and deletion markers on first insert or update (%s)',async(first)=>{
  const local=plan('local',2), other=plan('other',3), removed={...plan('old',4),deleted:true};
  if (!first) remote([plan('old',1)]);
  cloud.onWrite=()=>remote([other,removed],'2026-11-21T00:00:00.000Z');
  const submitted=[local,plan('old',1)];
  writePersistedStateRaw(fullKey,JSON.stringify(submitted));
  expect(await pushSimStateImmediately(owner,key,submitted,{preference:true,waitForRetry:true})).toBe(true);
  const synced=cloud.rows.get(owner+key)!.value;
  expect(synced).toHaveLength(3);
  expect(synced).toEqual(expect.arrayContaining([local,other,removed]));
  expect(JSON.parse(readPersistedStateRaw(fullKey)!)).toEqual(synced);
  expect(cloud.writes).toBe(1);
});
it('preserves a cloud catalog containing an unreadable legacy entry',async()=>{
  const original=[plan('old',2),{id:'legacy',snapshot:{threshold:5}}];
  remote(original);
  expect(await pushSimStateImmediately(owner,key,[plan('new',3)],{preference:true,waitForRetry:true})).toBe(false);
  expect(cloud.writes).toBe(0);
  expect(cloud.rows.get(owner+key)!.value).toEqual(original);
});
it('restores exact snapshots, checks only revisions on repeat, and ignores a logged-out owner',async()=>{
  const revisions=new Map<string,string|null>(), cancel=new AbortController();
  remote([plan('account',1)]);
  await refreshMonitorCatalogs(owner,revisions,cancel.signal);
  expect(JSON.parse(readPersistedStateRaw(fullKey)!)).toEqual([plan('account',1)]);
  const reads=cloud.valuesRead;
  await refreshMonitorCatalogs(owner,revisions,cancel.signal);
  expect(cloud.valuesRead).toBe(reads);
  remote([plan('account',2)],'2026-11-21T00:00:00.000Z');
  await refreshMonitorCatalogs(owner,revisions,cancel.signal);
  expect(JSON.parse(readPersistedStateRaw(fullKey)!)).toEqual([plan('account',2)]);
  login('monitor-B');
  await refreshMonitorCatalogs(owner,revisions,cancel.signal);
  expect(readPersistedStateRaw(getUserPrefix()+key)).toBeNull();
  expect(cloud.writes).toBe(0);
});

it('hydrates the account edition index without writing it back or touching template bodies', async () => {
  const name = NEW_HOLDING_TEMPLATE_IDS_KEY;
  cloud.rows.set(owner+name,{user_id:owner,key:name,value:['B','C'],updated_at:'2026-12-13T12:00:00.000Z'});
  const signal=new AbortController().signal, revisions = new Map<string,string|null>();
  await refreshMonitorCatalogs(owner,revisions,signal);
  expect(JSON.parse(readPersistedStateRaw(getUserPrefix(owner)+name)!)).toEqual(['B','C']);
  expect(readPersistedStateRaw(getUserPrefix('other')+name)).toBeNull();
  expect(readPersistedStateRaw(getUserPrefix(owner)+'quality_plan_templates_v1')).toBeNull();
  expect(cloud.writes).toBe(0);
  const n=cloud.valuesRead;
  await refreshMonitorCatalogs(owner,revisions,signal);
  expect(cloud.valuesRead).toBe(n);
});
