// Runs only against a fresh local embedded Postgres cluster. No production URL is accepted.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
const {default:Embedded}=await import(process.env.EMBEDDED_POSTGRES_MODULE || 'embedded-postgres');
const databaseDir=await mkdtemp(join(process.env.SEAT_TEST_TMP || tmpdir(),'seat-db-')),port=Number(process.env.SEAT_TEST_PORT || 59486);
const pgCtl=process.env.SEAT_TEST_PG_CTL;
const pg=new Embedded({databaseDir,port,password:randomUUID(),persistent:false,postgresFlags:['-c','listen_addresses=127.0.0.1']});
const clients=[];
try {
  await pg.initialise();
  if(pgCtl) execFileSync(pgCtl,['-D',databaseDir,'-l',join(databaseDir,'postgres.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start'],{windowsHide:true,stdio:'ignore'});
  else await pg.start();
  const connect=async()=>{const c=pg.getPgClient();await c.connect();clients.push(c);return c;};
  const admin=await connect();
  await admin.query(`create role anon;create role authenticated;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.uid',true)::uuid$$;
    grant usage on schema auth to authenticated;
    create table public.user_sim_state(user_id uuid,key text,value jsonb,primary key(user_id,key));
    grant select on public.user_sim_state to authenticated;`);
  await admin.query(await readFile(new URL('../supabase/migrations/20261210143438_instant_paper_seats.sql',import.meta.url),'utf8'));
  const owner=randomUUID(),other=randomUUID(),p1=await connect(),p2=await connect(),p3=await connect();
  for(const [p,id] of [[p1,owner],[p2,owner],[p3,other]]) {await p.query('set role authenticated');await p.query("select set_config('test.uid',$1,false)",[id]);}
  const call=async(p,id,sym,action='reserve',seed=[],at=null,capture=id,agent='device-1')=>(await p.query('select public.instant_paper_seat(auth.uid(),$1,$2,coalesce($3,floor(extract(epoch from clock_timestamp())*1000)::bigint),$4,$5,$6,$7,$8) as result',[id,sym,at,action,JSON.stringify(seed),JSON.stringify({id,symbol:sym}),capture,agent])).rows[0].result;
  const count=async p=>Number((await p.query("select count(distinct symbol) as n from public.instant_auto_seats where book='paper' and outcome='held'")).rows[0].n);
  const seed=Array.from({length:7},(_,i)=>({id:'old'+i,symbol:'OLD'+i,at:1}));
  assert.equal(await call(p1,'s','S','seed',seed),'seeded');assert.equal(await count(p1),7);
  assert.equal(await call(p1,'A-0900','A'),'full'); assert.equal(await call(p1,'old6','OLD6','release'),'released');
  for(const s of ['B','C','D']) assert.equal(await call(p1,s,s),'full');
  const delayed=Number((await p1.query('select floor(extract(epoch from clock_timestamp())*1000) as ms')).rows[0].ms);await new Promise(r=>setTimeout(r,12));
  await call(p1,'old5','OLD5','release');assert.equal(await count(p1),5);
  assert.equal(await call(p2,'late','L','reserve',[],delayed),'full');
  assert.equal(await call(p2,'A-0900','A','reserve',seed),'full');
  assert.equal(await call(p2,'different-plan-same-capture','A','reserve',[],Date.now(),'A-0900'),'full'); assert.equal(await count(p1),5);
  const [a,b]=await Promise.all([call(p1,'A-0906','A'),call(p2,'X','X')]);assert.deepEqual([a,b].sort(),['full','held']);
  const winner=a==='held'?['A-0906','A']:['X','X'];const loser=a==='held'?['X','X']:['A-0906','A'];
  assert.equal(await call(p2,...winner,'reserve',[],Date.now(),winner[0],'other-device'),'other-device');
  await assert.rejects(p1.query("update public.instant_auto_seats set outcome='released' where owner=auth.uid()"),/permission denied/);
  assert.equal(await count(p1),6);assert.equal(await call(p3,'A-0900','A'),'held');
  assert.equal(await call(p1,'live-A','A','live-full'),'full');assert.equal(await count(p1),6);
  await call(p2,...winner,'release');assert.equal(await call(p1,...loser),'full');assert.equal(await count(p1),5);
  assert.equal(await call(p2,'A-0907','A'),'held');assert.equal(await count(p1),6);
  assert.equal(await call(p3,'same','A'),'occupied');assert.equal(await count(p3),1);
  await admin.query('insert into public.user_sim_state values($1,$2,$3)',[other,'idb:instant-campaign-v1/A-0900','{}']);
  assert.equal(await call(p3,'after-cloud-close','B'),'held');
  assert.equal(await count(p3),1); // cloud archive can release the original even when its seat RPC was lost

  await assert.rejects(p3.query("select public.instant_paper_seat($1,'id','A',1,'reserve','[]','{}')",[owner]));
  assert.equal((await p3.query('select count(*) as n from public.instant_auto_seats where owner=$1',[owner])).rows[0].n,'0');
  const migrations = new URL('../supabase/migrations/', import.meta.url);
  const migration = (await readdir(migrations)).find(name => name.endsWith('_uncap_instant_paper_symbols.sql'));
  assert.ok(migration);
  await admin.query(await readFile(new URL(migration, migrations), 'utf8'));
  assert.equal(await call(p1, ...loser), 'full'); // original capture stays terminal
  const results = await Promise.all([call(p1, 'new-7', 'NEW7'), call(p2, 'new-8', 'NEW8')]);
  assert.deepEqual(results, ['held', 'held']);
  assert.equal(await count(p1), 8);
  assert.equal(await call(p1, 'past-cap', 'NEW9', 'reserve', [], delayed), 'held');
  assert.equal(await call(p2, 'duplicate-symbol', 'NEW7'), 'occupied');
  assert.equal(await call(p2, 'new-7', 'NEW7', 'reserve', [], Date.now(), 'new-7', 'other-device'), 'other-device');
  assert.equal(await call(p2, 'live-limit', 'NEW8', 'live-full'), 'full');
  console.log('PASS uncapped paper admissions, delayed capture, historical skips, symbol ownership and live receipts');
  console.log('PASS postgres: grandfathering, B/C/D, delayed capture, replay, concurrent sessions, release, independent books/accounts and RLS');
} finally {await Promise.all(clients.map(c=>c.end())); if(pgCtl)execFileSync(pgCtl,['-D',databaseDir,'-m','fast','-w','stop'],{windowsHide:true,stdio:'ignore'});else await pg.stop();}
