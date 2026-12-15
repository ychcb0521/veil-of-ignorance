import {LIVE_ENTRY_V2_MAX_CONFIRM_MS} from '../usdtLiveEntry';
import {markSeatExpired} from '../instantSeat';
import {expect,it} from 'vitest';
import type {TradeSignal} from '../../signalLibrary';
import {attemptKey,nextSeatCapture,markSeatFull,pendingSeatCatches} from '../instantSeat';
import {archiveFishForNextRound,collapseVisibleFish} from '../records';
import {groupFishCabin} from '../cabinRows';
import {instantPositionInput} from '../instantCampaign';
import {hasAutomaticSeat} from '../../../../scripts/usdt-seat-quantity';
import type {UsdtCampaignLedger} from '../../../../scripts/usdt-follow-store';

const a:TradeSignal={id:'a',symbol:'AUSDT',timeMs:1,timeLabel:'',fallbackZone:'',caughtAt:100,instantCapture:{page:'p',at:100}};
it('retains both catches of one market signal and never changes the identity of a redelivery',()=>{
  let cabin=markSeatFull([a],a,'paper');
  const original=structuredClone(cabin[0]);
  expect(cabin[0]).toMatchObject({seatFull:['paper'],freshCatch:undefined});
  expect(markSeatFull(cabin,a,'paper')).toBe(cabin);
  expect(attemptKey(original)).toBe(attemptKey(a));
  const next={...nextSeatCapture(cabin,a)!,caughtAt:106,instantCapture:{page:'p',at:106}};
  expect(next.seatBooks).toEqual(['paper']);expect(attemptKey(next)).not.toBe(attemptKey(a));
  expect(nextSeatCapture([...cabin,next],a)).toBeUndefined();
  cabin=markSeatFull(cabin,a,'live');
  expect(nextSeatCapture(cabin,a)?.seatBooks?.sort()).toEqual(['live','paper']);
  expect(nextSeatCapture([...cabin,next],a)?.seatBooks).toEqual(['live']); // live's late receipt survives the paper-only retry
  const both=collapseVisibleFish([...cabin,...archiveFishForNextRound([next],112)]);
  expect(groupFishCabin(both)).toHaveLength(2);
  expect(groupFishCabin(markSeatFull(both,next,'paper'))).toHaveLength(2);
});
it('a real-only admission cannot open, archive or advertise a paper fill',()=>{
  const r={id:'r',roundId:'round',status:'matched',matchedAt:1,liveOnlyMatchedAt:1,sample:{source:a}};
  const round={id:'round',state:'complete',instantTrading:true};
  expect(instantPositionInput(r as never,round as never)).toBeUndefined();
  expect(instantPositionInput(r as never,round as never,'live')?.recordId).toBe('r');
});
it('tracks automatic quantities independently of a same-coin manual wallet balance',()=>{
  const order=(side:string,quantity:number,at:number)=>({side,terminal:true,fills:[{quantity,at,id:''+at}]});
  const row={campaign:{liveEntry:{}},status:{state:'tracking',quantity:999},orders:{open:order('BUY',100,1),'binance:2':order('BUY',999,2),mirror:order('SELL',50,3)}} as unknown as UsdtCampaignLedger;
  expect(hasAutomaticSeat(row)).toBe(true);
  row.orders.close=order('SELL',50,4) as never;expect(hasAutomaticSeat(row)).toBe(false);
  delete row.orders.close;row.managed={} as never;expect(hasAutomaticSeat(row)).toBe(false);
  delete row.managed;row.orders.open={terminal:false,fills:[]} as never;expect(hasAutomaticSeat(row)).toBe(true);
  row.orders.open.terminal=true;expect(hasAutomaticSeat(row)).toBe(false);
});


it.each(['paper','live'] as const)('keeps the actual second scan timestamp when the %s full receipt arrives late',book=>{
  const waiting=pendingSeatCatches(), cab=markSeatFull([a],a,book);
  expect(waiting.take(cab,a,105)).toBeUndefined(); // room opened, no scanner callback
  const raw={...a,caughtAt:undefined,instantCapture:undefined};
  waiting.observe(raw,106,'scanner',106);
  waiting.observe(raw,106,'scanner',106);
  const retry=waiting.take(cab,a,109)!;
  expect(retry).toMatchObject({seatAttempt:1,seatBooks:[book],instantCapture:{page:'scanner',at:106}});
  expect(waiting.take(cab,a,110)).toBeUndefined();
  waiting.observe(cab[0],111,'replay',111);
  expect(waiting.take(cab,a,112)).toBeUndefined();
  waiting.observe(raw,120,'scanner',120);
  expect(waiting.take(cab,a,120+31*60_000)).toBeUndefined();
});

it('an unknown-seat expiry annotates only its original capture without granting a scanner retry',()=>{
 const next={...a,instantCapture:{page:'p',at:106},seatAttempt:1};
 const list=markSeatExpired([a,next],a);
 expect(list[0].liveSeatExpired).toBe(true);expect(list[0].seatFull).toBeUndefined();expect(list[1]).toBe(next);
 expect(markSeatExpired(list,a)).toBe(list);expect(nextSeatCapture(list,a)).toBeUndefined();expect(markSeatExpired([],a)).toEqual([]);
});

const signal:TradeSignal={id:'k',symbol:'TSTUSDT',timeMs:1,timeLabel:'',fallbackZone:''};
it('1986a034 ac2271ef 623d07b3: expiry, pause and cooldown annotate only the exact attempt and capture',()=>{
 for (const flag of ['liveSeatExpired','liveLossPaused','liveCooldownSkipped'] as const) {
  for(let attempt=0;attempt<12;attempt++) for(const field of ['instantCapture','fishLiveCaughtAt','caughtAt'] as const){
   const at = 200 + attempt;
   const row = (at:number,seatAttempt=attempt):TradeSignal => ({...signal,seatAttempt,
     ...(field==='instantCapture'?{instantCapture:{at,page:'p'}}:{[field]:at})});
   const before = [row(at),row(at-1),row(at,attempt+1),row(at+1)];
   const after = markSeatExpired(before,before[0],flag);
   expect(after[0][flag]).toBe(true);
   expect(before[0][flag]).toBeUndefined();
   expect(after.slice(1)).toEqual(before.slice(1));
   expect(markSeatExpired(after,before[0],flag)).toBe(after);
   expect(nextSeatCapture(after,signal)).toBeUndefined();
  }
 }
});
it('41f3663d: a full response consumes only a later independent callback, once and only within its deadline',()=>{
 for(const book of ['paper','live'] as const) for(const dt of [-1,0,1,50]) for(const age of [0,LIVE_ENTRY_V2_MAX_CONFIRM_MS,LIVE_ENTRY_V2_MAX_CONFIRM_MS+1]){
  const at=100, hit=at+dt, q=pendingSeatCatches(), receipt={...signal,instantCapture:{at,page:'old'}};
  const rows=markSeatFull([receipt],receipt,book);
  q.observe(signal,hit,'new',hit); q.observe(signal,hit,'copy',hit);
  const next=q.take(rows,receipt,hit+age);
  if(dt>0 && age<=LIVE_ENTRY_V2_MAX_CONFIRM_MS)expect(next).toMatchObject({seatBooks:[book],instantCapture:{at:hit,page:'new'}});
  else expect(next).toBeUndefined();
  expect(q.take(rows,receipt,hit+age)).toBeUndefined();
 }
});

it('2ee47f86 / 41f3663d: grouping conserves capture identities, full-seat attempts and newest-first order', () => {
  for (let seed=1; seed<=24; seed++) {
    const rows: TradeSignal[] = Array.from({length:seed*3},(_,i)=>({
      ...a, id:String(i), timeMs:1+(i%seed), caughtAt:1+(seed*i)%23,
      ...(i%3 ? {} : {seatFull:['paper'] as 'paper'[],seatAttempt:i%4}),
    }));
    const copy=structuredClone(rows);
    const grouped=groupFishCabin(rows);
    expect(grouped.flatMap(g=>g.captures.map(c=>c.id)).sort()).toEqual(rows.map(c=>c.id).sort());
    for (const g of grouped) {
      const first=g.captures[0];
      expect(g.captures).toEqual(rows.filter(c=>c.timeMs===first.timeMs && c.seatAttempt===first.seatAttempt)
        .sort((x,y)=>y.caughtAt!-x.caughtAt!));
      expect(g.algorithms).toEqual(['CBI-2']);
    }
    expect(rows).toEqual(copy);
  }
});
