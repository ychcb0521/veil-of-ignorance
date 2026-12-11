import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyPreEntryLibrary, type PreEntryLibrary } from '../preEntryMonitor';
import { indexExistingScreenSnapshot,readScreenCatalog,readScreenPage,readOpenAdmissionCheckpoints, readAutomaticPreEntryCheckpoint, readPreEntrySnapshot, writePreEntrySnapshot, readPreEntryTableClears, writePreEntryTableClears, readPreEntryReadModel, readPreEntryCacheRevision, cachePreEntryReadModel, removePublishedPreEntryDrafts } from '../preEntryPersistence';
import { withPreEntryTableClears } from '../preEntryTableClears';
import { qualityScreeningResults } from '../qualityScreeningResults';
import { persistPreEntrySnapshot } from '../preEntryPersistenceClient';
import { encodeStoredPreEntry } from '../preEntryBackupEncoding';
import { prepareStoredPreEntry } from '../preEntryBackup';
import { prepareAccountBlobEncoding } from '@/lib/accountBlobCodec';
import {serializeArchiveWork} from '@/lib/serializeArchiveWork';

const disk = new Map<string, unknown>();
const reads: string[] = [], puts: string[] = [];
let fail = false,failCanonical=false;
beforeEach(() => {
 disk.clear(); reads.length=0; puts.length=0; fail=false;failCanonical=false;
 vi.stubGlobal('IDBKeyRange',{bound:(lower:string,upper:string)=>({lower,upper})});
 const db={close:vi.fn(),createObjectStore:vi.fn(),transaction(){
  const staged=new Map<string,unknown>(),deleted=new Set<string>();let timer:ReturnType<typeof setTimeout>,aborted=false;
  const complete=()=>{clearTimeout(timer);timer=setTimeout(()=>{if(aborted)return;if(fail&&staged.size||failCanonical&&[...staged.keys()].some(k=>k.startsWith('incremental:'))){tx.onabort?.();return;}for(const key of deleted)disk.delete(key);for(const [k,v]of staged)disk.set(k,v);tx.oncomplete?.();},0);};
  const tx={oncomplete:undefined as (()=>void)|undefined,onabort:undefined as (()=>void)|undefined,abort(){aborted=true;clearTimeout(timer);queueMicrotask(()=>tx.onabort?.());},objectStore:()=>({
   get(key:string){reads.push(key);const request:{result?:unknown;onsuccess?:()=>void}={};queueMicrotask(()=>{request.result=structuredClone(disk.get(key));request.onsuccess?.();complete();});return request;},
   put(value:unknown,key:string){puts.push(key);staged.set(key,structuredClone(value));const request:{onsuccess?:()=>void}={};queueMicrotask(()=>{request.onsuccess?.();complete();});complete();return request;},
   delete(key:string){deleted.add(key);complete();},
   count(key:string){const request:{result?:number;onsuccess?:()=>void}={};queueMicrotask(()=>{request.result=Number(disk.has(key));request.onsuccess?.();complete();});return request;},
   openKeyCursor(range:{lower:string;upper:string}){const keys=[...disk.keys()].filter(k=>k>=range.lower&&k<=range.upper).sort();const request:{result?:unknown;onsuccess?:()=>void}={};let i=0;const step=()=>queueMicrotask(()=>{const key=keys[i++];request.result=key?{primaryKey:key,continue:step}:null;request.onsuccess?.();complete();});step();return request;},
   openCursor(range:{lower:string;upper:string}){const entries=[...disk].filter(([k])=>k>=range.lower&&k<=range.upper).sort(([a],[b])=>a.localeCompare(b));const request:{result?:unknown;onsuccess?:()=>void}={};let i=0;const step=()=>queueMicrotask(()=>{const item=entries[i++];request.result=item?{value:structuredClone(item[1]),continue:step}:null;request.onsuccess?.();complete();});step();return request;}
  })};return tx;
 }};
 vi.stubGlobal('indexedDB',{open(){const request:{result?:typeof db;onsuccess?:()=>void}={};queueMicrotask(()=>{request.result=db;request.onsuccess?.();});return request;}});
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
function fixture():PreEntryLibrary{return {...emptyPreEntryLibrary(),settings:{updatedAt:1,plans:[],hours:48},rounds:[{id:'r',state:'paused',startedAt:1,updatedAt:1,filters:[],hours:48}],records:[{id:'a',roundId:'r',status:'paused',startTime:1,cursor:2,updatedAt:2,readings:[],sample:{id:'a',source:{id:'a',symbol:'TESTUSDT',timeMs:1,timeLabel:'',fallbackZone:''},groups:[],importedAt:1,enteredAt:1,basis:'signal'},exclusionProcess:{version:1,startedAt:1,entries:[{kind:'observation',from:1,through:2,count:1,reason:'锁定',status:'blocked'}]}}]};}
it('restores only requested open admissions, rejects an incomplete checkpoint and isolates accounts', async () => {
  const input = fixture();
  const round = { ...input.rounds[0], instantTrading: true as const, state: 'complete' as const, plans: [{ id: 'p' } as never] };
  const record = { ...input.records[0], id: 'r:0:p', status: 'matched' as const, matchedAt: 3 };
  await writePreEntrySnapshot('alice', { version: 1, rounds: [round], records: [record] }, true);
  reads.length = 0;
  expect(await readOpenAdmissionCheckpoints('alice', [record.id, record.id])).toEqual({ version: 1, rounds: [round], records: [record] });
  expect(reads).toEqual(['incremental:user:alice:meta', 'incremental:user:alice:record:r:0:p']);
  await expect(readOpenAdmissionCheckpoints('bob', [record.id])).rejects.toThrow('入选记录待恢复');
  disk.delete('incremental:user:alice:record:r:0:p');
  await expect(readAutomaticPreEntryCheckpoint('alice', 'r', true)).rejects.toThrow('原始进度不完整');
  expect(await readAutomaticPreEntryCheckpoint('alice', 'new', true)).toBeUndefined();
});

it('restores the AKE virtual paper ID from its exact parent and reads a shared parent only once',async()=>{
  const input=fixture(), signal=1796994900000, confirm=1796994919289;
  const round={...input.rounds[0],state:'complete' as const,instantTrading:true as const};
  const id='pre-entry-auto-AKEUSDT%401796994900000:0:instant-direct';
  const paperId=id+'~paper-v3';
  const record={...input.records[0],id,status:'unmatched' as const,liveOnlyMatchedAt:signal,
    paperAdmission:{version:'paper-recovery-v3' as const,state:'eligible' as const,signalAt:signal,through:signal,
      capturedAt:1796994907477,confirmedAt:confirm,trade:{symbol:'AKEUSDT',at:1796994919663,price:.0006041,tradeId:'303018599'}}};
  await writePreEntrySnapshot('alice',{version:1,rounds:[round],records:[record]},true);
  reads.length=0;puts.length=0;
  const restored={version:1,rounds:[round],records:[record]};
  expect(await readOpenAdmissionCheckpoints('alice',[paperId])).toEqual(restored);
  expect(await readOpenAdmissionCheckpoints('alice',[paperId,id,paperId])).toEqual(restored);
  expect(reads.filter(k=>k.endsWith(':record:'+id))).toHaveLength(2);
  expect(puts).toEqual([]);
  await expect(readOpenAdmissionCheckpoints('bob',[paperId])).rejects.toThrow('入选记录待恢复');
  const key='incremental:user:alice:record:'+id;
  disk.set(key,{...record,paperAdmission:{...record.paperAdmission,state:'unverified'}});
  await expect(readOpenAdmissionCheckpoints('alice',[paperId])).rejects.toThrow('入选记录待恢复');
  disk.set(key,record);
  const literal={...record,id:paperId,status:'matched',matchedAt:signal,paperAdmission:undefined};
  disk.set('incremental:user:alice:record:'+paperId,literal);
  expect((await readOpenAdmissionCheckpoints('alice',[paperId])).records).toEqual([literal]);
});

it('removes only retired v6 browse pages and preserves raw records on index rebuild',async()=>{
 const {retireScreenDirectory}=await import('../preEntryPersistence');
 const lib=fixture();lib.records[0].status='matched';
 await writePreEntrySnapshot('alice',lib);await cachePreEntryReadModel('alice',lib);
 await writePreEntrySnapshot('bob',lib);await cachePreEntryReadModel('bob',lib);
 const old=(await readScreenCatalog('alice'))!;
 await retireScreenDirectory('alice',['r']);await retireScreenDirectory('alice',['r']);
 expect((await readScreenCatalog('alice'))!.groups).toEqual([]);
 await expect(readScreenPage('alice',old.id,old.groups[0].pages[0])).rejects.toThrow();
 await indexExistingScreenSnapshot('alice');expect((await readScreenCatalog('alice'))!.groups).toEqual([]);
 expect((await readPreEntrySnapshot('alice'))!.records[0].id).toBe(lib.records[0].id);
 expect((await readScreenCatalog('bob'))!.groups).toHaveLength(1);
});

it('reads only the v6 directory and selected page, including display clears and revision changes',async()=>{
 const library=fixture();
 library.records[0].status='matched';
 await writePreEntrySnapshot('alice',library);
 await cachePreEntryReadModel('alice',library);
 reads.length=0;
 const directory=await readScreenCatalog('alice');
 expect(directory?.groups.map(group=>group.id)).toEqual(['r']);
 expect(reads).not.toContain('read-model:user:alice');
 expect(reads.some(key=>key.includes('page:')||key.includes(':record:'))).toBe(false);
 await writePreEntryTableClears('alice',{a:7});
 expect((await readScreenPage('alice',directory!.id,directory!.groups[0].pages[0]))[0][2]).toContain('组合表已清除');
 expect(await readScreenCatalog('bob')).toBeUndefined();
 disk.delete('browse-v1:"alice":header');
 const canonical=structuredClone(disk.get('read-model:user:alice'));
 await indexExistingScreenSnapshot('alice');
 expect((await readScreenCatalog('alice'))?.groups).toEqual(directory!.groups);
 expect(disk.get('read-model:user:alice')).toEqual(canonical);
 await expect(indexExistingScreenSnapshot('bob')).rejects.toThrow('本机没有');
 await writePreEntrySnapshot('alice',{...library,records:[]},true);
 await expect(readScreenPage('alice',directory!.id,directory!.groups[0].pages[0])).rejects.toThrow('更新');
});

it('checkpoints only changed rows without reading or rewriting the legacy library or unrelated records',async()=>{
 const initial=fixture(),legacy=structuredClone(initial);disk.set('user:alice',legacy);
 await writePreEntrySnapshot('alice',initial);reads.length=0;puts.length=0;
 const updated={...initial.records[0],cursor:4,updatedAt:4};await writePreEntrySnapshot('alice',{version:1,rounds:[],records:[updated]});
 expect(reads.filter(key=>!key.startsWith('read-model:'))).toEqual(['incremental:user:alice:meta','incremental:user:alice:record:a','incremental:user:alice:meta']);expect(puts.filter(key=>!key.startsWith('read-model:'))).toEqual(['incremental:user:alice:meta','incremental:user:alice:record:a']);expect(disk.get('user:alice')).toBe(legacy);expect((await readPreEntrySnapshot('alice'))!.records).toEqual([updated]);
 // An old tab can still update its original payload; the newer durable row wins.
 disk.set('user:alice',initial);expect((await readPreEntrySnapshot('alice'))!.records).toEqual([updated]);
});
it('erases with metadata only, survives stale old-page saves, and keeps all evidence and settings exact',async()=>{
 const initial=fixture();await writePreEntrySnapshot('alice',initial);const original=disk.get('incremental:user:alice:record:a');reads.length=0;puts.length=0;
 await writePreEntryTableClears('alice',{a:10,snapshot:10});
 expect(reads).toEqual(['table-clears:user:alice']);expect(puts).toEqual(['table-clears:user:alice']);expect(disk.get('incremental:user:alice:record:a')).toBe(original);
 let loaded=(await readPreEntrySnapshot('alice'))!;expect(loaded).toEqual(withPreEntryTableClears(initial,{a:10,snapshot:10}));expect(qualityScreeningResults({},loaded)).toEqual([]);expect(qualityScreeningResults({},loaded,true)).toHaveLength(1);
 await writePreEntrySnapshot('alice',initial);await writePreEntryTableClears('alice',{a:3});loaded=(await readPreEntrySnapshot('alice'))!;expect(loaded.records[0].tableClearedAt).toBe(10);expect(loaded.records[0].exclusionProcess).toEqual(initial.records[0].exclusionProcess);expect(loaded.settings).toEqual(initial.settings);
 const renewed={...initial,records:[{...initial.records[0],updatedAt:11,cursor:11}]};await writePreEntrySnapshot('alice',renewed);loaded=(await readPreEntrySnapshot('alice'))!;expect(qualityScreeningResults({},loaded)).toHaveLength(1);
 expect(await readPreEntryTableClears('bob')).toEqual({});expect(initial.records[0].tableClearedAt).toBeUndefined();
});
it('does not clear on failed metadata writes and rejects malformed marks without touching history',async()=>{
 const initial=fixture();await writePreEntrySnapshot('alice',initial);fail=true;
 await expect(writePreEntryTableClears('alice',{a:10})).rejects.toThrow();expect((await readPreEntrySnapshot('alice'))!.records[0].tableClearedAt).toBeUndefined();
 fail=false;await expect(writePreEntryTableClears('alice',{a:NaN})).rejects.toThrow('格式无效');expect(await readPreEntrySnapshot('alice')).toEqual(initial);
});
it('masks frozen table snapshots using persisted marks while retaining them for historical entry-time lookup',()=>{
 const library=fixture(),record={...library.records[0],id:'snapshot'},study={screeningResults:[record],screeningRounds:library.rounds};
 const marked=withPreEntryTableClears(library,{a:10,snapshot:10});expect(qualityScreeningResults(study,marked)).toEqual([]);expect(qualityScreeningResults(study,marked,true)).toHaveLength(2);expect(study.screeningResults[0]).toBe(record);
});
it('keeps the exact existing database payload readable by old pages and merges deltas with stale writes',async()=>{
 const initial=fixture(),snapshot=structuredClone(initial);await writePreEntrySnapshot('alice',initial);
 const updated={...initial.records[0],status:'matched' as const,cursor:4,matchedAt:4,updatedAt:4,exclusionProcess:{...initial.records[0].exclusionProcess!,entries:[...initial.records[0].exclusionProcess!.entries,{kind:'matched' as const,from:4,through:4,count:1,reason:'首次满足'}]}};
 await writePreEntrySnapshot('alice',{version:1,rounds:[],records:[updated]});
 await writePreEntrySnapshot('alice',snapshot);
 expect(await readPreEntrySnapshot('alice')).toEqual({...initial,records:[updated]});
 expect(disk.has('user:alice')).toBe(false);
 expect(await readPreEntrySnapshot('bob')).toBeUndefined();expect(initial).toEqual(snapshot);
});
it('does not replace durable history on transaction failure or malformed stored data',async()=>{
 const initial=fixture();await writePreEntrySnapshot('alice',initial);fail=true;
 await expect(writePreEntrySnapshot('alice',{...initial,records:[]})).rejects.toThrow();expect(await readPreEntrySnapshot('alice')).toEqual(initial);
 fail=false;disk.set('user:broken',{version:99});await expect(readPreEntrySnapshot('broken')).rejects.toThrow('格式无效');expect(disk.get('user:broken')).toEqual({version:99});
});
it('writes in a dedicated worker and returns only an acknowledgement, releasing worker memory',async()=>{
 const stopped=vi.fn(),posted:unknown[]=[],urls:URL[]=[];
 class Writer{onmessage:(event:unknown)=>void;onerror:()=>void;onmessageerror:()=>void;constructor(url:URL){urls.push(url);}terminate(){stopped();}postMessage(body:{owner?:string;delta:PreEntryLibrary}){posted.push(body);queueMicrotask(async()=>{await writePreEntrySnapshot(body.owner,body.delta);this.onmessage({data:{ok:true}});});}}
 vi.stubGlobal('Worker',Writer);const value=fixture();await persistPreEntrySnapshot('alice',value);
 expect(urls[0].pathname).toMatch(/preEntryPersistence.worker.ts$/);expect(posted).toEqual([{owner:'alice',delta:value}]);expect(stopped).toHaveBeenCalledOnce();expect(await readPreEntrySnapshot('alice')).toEqual(value);
});
it('commits a live round and row while a background archive owns the shared archive queue', async () => {
  let release!: () => void;
  const archive = serializeArchiveWork(() => new Promise<void>(resolve => { release = resolve; }));
  await Promise.resolve();
  try {
    const value = fixture();
    await persistPreEntrySnapshot('live-owner', value, true);
    expect(await readPreEntrySnapshot('live-owner')).toEqual(value);
  } finally {
    release();
    await archive;
  }
});

it('reports worker failures without retrying a large write on the UI thread',async()=>{
 const stopped=vi.fn();class Writer{onerror:()=>void;terminate(){stopped();}postMessage(){queueMicrotask(()=>this.onerror());}}
 vi.stubGlobal('Worker',Writer);await expect(persistPreEntrySnapshot('alice',fixture())).rejects.toThrow('后台保存失败');expect(stopped).toHaveBeenCalledOnce();expect(disk.size).toBe(0);
});
it('encodes the durable library in a worker using only its owner key and the unchanged wire fingerprint',async()=>{
 const value=fixture();await writePreEntrySnapshot('alice',value);
 const expected=await prepareAccountBlobEncoding(await readPreEntrySnapshot('alice')),posted:unknown[]=[],stopped=vi.fn();
 class Encoder{onmessage:(event:unknown)=>void;terminate=stopped;postMessage(body:{owner:string;knownHash?:string}){posted.push(body);queueMicrotask(async()=>this.onmessage({data:{ok:true,result:await encodeStoredPreEntry(body.owner,body.knownHash)}}));}}
 vi.stubGlobal('Worker',Encoder);
 expect(await prepareStoredPreEntry('alice')).toEqual(expected);
 expect(await prepareStoredPreEntry('alice',expected.hash)).toEqual({hash:expected.hash});
 expect(await prepareStoredPreEntry('bob')).toBeUndefined();
 expect(posted).toEqual([{owner:'alice',knownHash:undefined},{owner:'alice',knownHash:expected.hash},{owner:'bob',knownHash:undefined}]);expect(stopped).toHaveBeenCalledTimes(3);expect(await readPreEntrySnapshot('alice')).toEqual(value);
});
it('allows checkpoints after a bounded immutable backup snapshot is ready, before cloud encoding finishes',async()=>{
 const workers:Encoder[]=[];
 class Encoder{onmessage:(e:unknown)=>void;terminate=vi.fn();constructor(){workers.push(this);}postMessage(){queueMicrotask(()=>this.onmessage({data:{snapshotReady:true}}));}}
 vi.stubGlobal('Worker',Encoder);
 let finished=false;const backup=prepareStoredPreEntry('alice').then(value=>{finished=true;return value;});
 await serializeArchiveWork(async()=>{expect(finished).toBe(false);await writePreEntrySnapshot('alice',fixture());});
 expect((await readPreEntrySnapshot('alice'))!.records).toHaveLength(1);
 workers[0].onmessage({data:{ok:true,result:{hash:'frozen-snapshot'}}});expect(await backup).toEqual({hash:'frozen-snapshot'});expect(workers[0].terminate).toHaveBeenCalledOnce();
});
it('rejects a stale read index after an older page changes metadata or an overlapping checkpoint finishes',async()=>{
 const initial=fixture();await writePreEntrySnapshot('alice',initial);
 const revision=await readPreEntryCacheRevision('alice');await cachePreEntryReadModel('alice',initial,true,false,revision);
 expect(await readPreEntryReadModel('alice')).toEqual(initial);
 disk.set('incremental:user:alice:meta',{...initial,records:[],settings:{...initial.settings!,updatedAt:20,hours:24}});
 expect(await readPreEntryReadModel('alice')).toBeUndefined();
 const updated={...initial,records:[{...initial.records[0],updatedAt:30,cursor:30}]};await writePreEntrySnapshot('alice',updated);
 await cachePreEntryReadModel('alice',initial,true,false,revision);
 expect(await readPreEntryReadModel('alice')).toBeUndefined();
 expect((await readPreEntrySnapshot('alice'))!.records[0].cursor).toBe(30);
});
it('stages projected histories one row at a time and commits their complete public records atomically',async()=>{
 const initial=fixture();await writePreEntrySnapshot('alice',initial);
 const process={...initial.records[0].exclusionProcess!,entries:Array.from({length:100},(_,i)=>({...initial.records[0].exclusionProcess!.entries[0],through:i+1,reason:'Original '+i}))};
 disk.set('body-a',process);disk.set('body-b',process);
 const rows=['a','b'].map(id=>({...initial.records[0],id,updatedAt:200,cursor:200,processRef:{key:'body-'+id,entries:100},exclusionProcess:{...process,entries:process.entries.slice(-1)}}));
 const next={...initial,rounds:initial.rounds.map(r=>({...r,updatedAt:200})),records:rows};
 await writePreEntrySnapshot('alice',next);
 const stored=(await readPreEntrySnapshot('alice'))!;
 expect(stored.records).toEqual(rows.map(({processRef,...row})=>({...row,exclusionProcess:process})));
 expect(stored.rounds).toEqual(next.rounds);expect([...disk.keys()].filter(k=>k.startsWith('staging:'))).toEqual([]);
 expect(rows.every(r=>r.processRef&&r.exclusionProcess.entries.length===1)).toBe(true);
});
it('keeps the entire old checkpoint when a later body is missing or the atomic commit fails, and cleans only its private staging keys',async()=>{
 const initial=fixture();await writePreEntrySnapshot('alice',initial);
 const body=initial.records[0].exclusionProcess!;disk.set('body-a',body);
 const next={...initial,settings:{...initial.settings!,updatedAt:10,hours:24},records:['a','b'].map(id=>({...initial.records[0],id,updatedAt:20,processRef:{key:'body-'+id,entries:body.entries.length}}))};
 await expect(writePreEntrySnapshot('alice',next)).rejects.toThrow('正文');
 expect(await readPreEntrySnapshot('alice')).toEqual(initial);expect([...disk.keys()].filter(k=>k.startsWith('staging:'))).toEqual([]);expect(disk.get('body-a')).toEqual(body);
 disk.set('body-b',body);failCanonical=true;
 await expect(writePreEntrySnapshot('alice',next)).rejects.toThrow();failCanonical=false;
 expect(await readPreEntrySnapshot('alice')).toEqual(initial);expect([...disk.keys()].filter(k=>k.startsWith('staging:'))).toEqual([]);expect(disk.get('body-b')).toEqual(body);
});

it('cleans exact published draft history without touching the saved result or reviving a stale cached copy', async () => {
 const draftOwner='quality-workspace-draft:alice', value=fixture();
 const draft:PreEntryLibrary={version:1,rounds:[{...value.rounds[0],state:'complete',workspaceDraft:true}],records:[{...value.records[0],id:'r:0:plan',status:'matched'}]};
 const {workspaceDraft,...round}=draft.rounds[0];
 const published:PreEntryLibrary={...draft,rounds:[{...round,workspaceSaved:true,updatedAt:20}]};
 await writePreEntrySnapshot(draftOwner,draft);
 await writePreEntrySnapshot('alice',published);
 const staleRevision=await readPreEntryCacheRevision(draftOwner);
 await removePublishedPreEntryDrafts(draftOwner,'alice',['r']);
 await cachePreEntryReadModel(draftOwner,draft,true,false,staleRevision);
 expect((await readPreEntrySnapshot(draftOwner))?.records).toEqual([]);
 expect((await readPreEntrySnapshot(draftOwner))?.rounds).toEqual([]);
 expect(await readPreEntryReadModel(draftOwner)).toBeUndefined();
 expect(await readPreEntrySnapshot('alice')).toEqual(published);
});
it('keeps the entire draft if a newer row, new row, or unfinished round has no exact official copy', async () => {
 const draftOwner='quality-workspace-draft:alice', value=fixture();
 const draft:PreEntryLibrary={version:1,rounds:[{...value.rounds[0],state:'complete',workspaceDraft:true}],records:[0,1].map(i=>({...value.records[0],id:`r:${i}:plan`,status:'matched'}))};
 const {workspaceDraft,...round}=draft.rounds[0];
 const published:PreEntryLibrary={...draft,rounds:[{...round,workspaceSaved:true,updatedAt:20}]};
 await writePreEntrySnapshot(draftOwner,draft);
 await writePreEntrySnapshot('alice',{...published,records:published.records.slice(0,1)});
 await removePublishedPreEntryDrafts(draftOwner,'alice',['r']);
 expect(await readPreEntrySnapshot(draftOwner)).toEqual(draft);
 await writePreEntrySnapshot('alice',published);
 const newer={...draft,records:[draft.records[0],{...draft.records[1],updatedAt:11,cursor:11}]};
 await writePreEntrySnapshot(draftOwner,newer);
 await removePublishedPreEntryDrafts(draftOwner,'alice',['r']);
 expect(await readPreEntrySnapshot(draftOwner)).toEqual(newer);
 const paused={...newer,rounds:[{...newer.rounds[0],state:'paused' as const,updatedAt:12}]};
 await writePreEntrySnapshot(draftOwner,paused);
 await writePreEntrySnapshot('alice',{...published,records:newer.records});
 await removePublishedPreEntryDrafts(draftOwner,'alice',['r']);
 expect(await readPreEntrySnapshot(draftOwner)).toEqual(paused);
});

it('recovers a direct admission checkpoint with no screening plan',async()=>{
  const lib=fixture();
  const round={...lib.rounds[0],instantTrading:true as const,directAdmission:true as const};
  const record={...lib.records[0],id:'r:0:instant-direct'};
  const checkpoint={version:1 as const,rounds:[round],records:[record]};
  await writePreEntrySnapshot('direct',checkpoint,true);
  expect(await readAutomaticPreEntryCheckpoint('direct','r',true)).toEqual(checkpoint);
});
