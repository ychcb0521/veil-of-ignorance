import {firstVenuePaperTrade} from '../paperVenueTrade';
import {expect,it,vi} from 'vitest';
import {newPaperAdditionPolicy,paperActivationTrade,activationEstimate,assessPaperAdmission,estimatePaperMirror,firstBinancePaperTrade,paperRecord,preparePaperMirror,PAPER_RECOVERY_V3} from '../paperRecoveryPolicy';
import {mergePreEntryLibraries,type PreEntryRecord,type PreEntryRound} from '../preEntryMonitor';
import type {QualityResult} from '../quality';

it('derives shared sizing only for new v3 four-add A5-C admissions and never mutates the original',()=>{
 const settings=(version:string,maxRounds=4,paperExecution:string='paper-recovery-v3')=>({
   paperExecution,plan:{paperGap:{version:'paper-gap-v1',doubleVeto:{version,addition:{maxRounds,quantityMode:'calculator',enabled:true}}}}
 }) as unknown as NonNullable<PreEntryRound['instantMonitor']>;
 for(const version of ['a5c-double-raw4-v3','a5c-double-total3-v2']){
   const monitor=settings(version),original=structuredClone(monitor);
   expect(newPaperAdditionPolicy(monitor)).toBe('paper-add-auto-v1');
   expect(monitor).toEqual(original);
   expect(newPaperAdditionPolicy(settings(version,3))).toBeUndefined();
   expect(newPaperAdditionPolicy(settings(version,4,'other'))).toBeUndefined();
   expect(newPaperAdditionPolicy({...monitor,plan:{...monitor.plan,paperGap:undefined}})).toBeUndefined();
 }
 expect(newPaperAdditionPolicy(settings('a5c-double-v1'))).toBeUndefined();
});
const start=1700000100000, minute=60000, confirm=start+4*minute+3000,symbol='CAPUSDT';
const rec={id:'capture',roundId:'round',matchedAt:start,sample:{source:{symbol,timeMs:start,seatBooks:['paper','live']}},updatedAt:start} as PreEntryRecord;
const round={id:'round',updatedAt:confirm,liveConfirmedAt:confirm} as PreEntryRound;
const trade={symbol,tradeId:'52',at:confirm+21,price:8.4};
const evaluate=()=>Promise.resolve({status:'open',endTime:confirm-3000} as QualityResult);
const active=preparePaperMirror({id:'paper:tp',symbol,effectiveAt:start,entry:100,initial:20,gainPct:5,sellPct:50,priceTick:0.01,quantityStep:1,min:1,max:100})!;
it.each([[108,109,108,true],[102,108,105,false],[105,105,105,true]])('prices an active paper order from open %s and high %s',(open,high,price,atOpen)=>{
 const fill=estimatePaperMirror(active,{openTime:start+minute,open,high},false,7);
 expect(fill).toMatchObject({atOpen,price,fraction:0.35,estimate:{model:'contract-1m-no-slippage',orderId:'paper:tp',quantity:7,trigger:105}});
});
it('requires an active verifiable contract-price order and observed touch',()=>{
 for(const order of [{...active,type:'LIMIT'},{...active,source:'MARK_PRICE'},{...active,effectiveAt:start+1},{...active,version:'old'},{...active,quantity:NaN}]){
 expect(estimatePaperMirror(order as typeof active,{openTime:start,open:100,high:109},false,20)).toBeUndefined();}
 expect(estimatePaperMirror(active,{openTime:start,open:100,high:109},true,20)).toBeUndefined();
 expect(estimatePaperMirror(active,{openTime:start,open:100,high:104},false,20)).toBeUndefined();
});
it('rejects a historical theoretical exit before requesting any trade',async()=>{
 const quote=vi.fn();const evaluate=vi.fn(async()=>({status:'closed',endTime:start+minute,reason:'退出'} as QualityResult));
 const result=await assessPaperAdmission(rec,round,evaluate,quote);
 expect(result).toMatchObject({state:'strategy-exited',signalAt:start,confirmedAt:confirm,theoreticalExitAt:start+minute});
 expect(evaluate).toHaveBeenCalledWith(confirm-3000,undefined);expect(quote).not.toHaveBeenCalled();
});
it('uses the first post-confirmation contract trade with its id and keeps a distinct paper-only identity',async()=>{
 const quote=vi.fn(async()=>trade);const result=await assessPaperAdmission(rec,round,evaluate,quote);
 expect(result.trade).toEqual(trade);expect(quote).toHaveBeenCalledWith(confirm);
 expect(paperRecord(rec,result)).toMatchObject({id:'capture~paper-v3',matchedAt:trade.at,paperParentId:'capture',sample:{source:{seatBooks:['paper']}}});
 expect(rec.sample.source.seatBooks).toEqual(['paper','live']);
 const stored={...rec,status:'unmatched' as const,paperAdmission:result};
 const stale={...stored,updatedAt:confirm+minute,paperAdmission:{...result,state:'unverified' as const}};
 for(const [a,b] of [[stored,stale],[stale,stored]])expect(mergePreEntryLibraries({version:1,rounds:[],records:[a]},{version:1,rounds:[],records:[b]}).records[0].paperAdmission).toEqual(result);
});
it('does not use an old trade, mismatched symbol, or incomplete strategy checkpoint',async()=>{
 for(const bad of [{...trade,at:confirm-1},{...trade,symbol:'WRONG'},{...trade,price:NaN}])
 await expect(assessPaperAdmission(rec,round,evaluate,async()=>bad)).rejects.toThrow();
 const quote=vi.fn();await expect(assessPaperAdmission(rec,round,async()=>({status:'error'} as QualityResult),quote)).rejects.toThrow();
 expect(quote).not.toHaveBeenCalled();
});
it('requests the earliest aggregate contract trade in a bounded interval and rejects malformed results',async()=>{
 const req=vi.fn(async()=>new Response(JSON.stringify([{a:52,T:trade.at,p:'8.4',q:'1'}])));
 expect(await firstBinancePaperTrade(symbol,confirm,new AbortController().signal,req)).toEqual(trade);
 expect(req.mock.calls[0]).toBeDefined();
 const bad=vi.fn(async()=>new Response(JSON.stringify([{a:53,T:confirm-1,p:'9',q:'1'}])));
 await expect(firstBinancePaperTrade(symbol,confirm,new AbortController().signal,bad)).rejects.toThrow();
});
it('keeps on-time admission unchanged',async()=>{
 const quote=vi.fn(),check=vi.fn();expect(await assessPaperAdmission(rec,{...round,liveConfirmedAt:start},check,quote)).toMatchObject({state:'eligible',version:PAPER_RECOVERY_V3});
 expect(quote).not.toHaveBeenCalled();expect(check).not.toHaveBeenCalled();
});

it('resolves ambiguous activation-minute touches strictly after the order was active',async()=>{
 const effectiveAt=start+1234,order={...active,effectiveAt};
 const req=vi.fn(async()=>new Response(JSON.stringify([{T:effectiveAt,a:1,p:'99',q:'3'},{T:effectiveAt+15,a:2,p:'106',q:'1'}])));
 const hit=await paperActivationTrade(order,new AbortController().signal,req);
 expect(hit).toEqual({symbol,tradeId:'2',at:effectiveAt+15,price:106});
 expect(activationEstimate(order,hit!,5)).toMatchObject({price:106,fraction:0.25,estimate:{quantity:5,tradeId:'2',model:'contract-trade-no-slippage'}});
 const missing=async()=>new Response(JSON.stringify([{T:effectiveAt-1,a:0,p:'106',q:'2'}]));
 await expect(paperActivationTrade(order,new AbortController().signal,missing)).rejects.toThrow();
});

it.each(['okx','bitget','gate'] as const)('selects the first verifiable public futures trade for %s',async venue=>{
 const rows=[2,1].map(id=>venue==='okx'?{instId:'CAP-USDT-SWAP',tradeId:String(id),ts:String(confirm+id),side:'buy',sz:'1',px:String(100+id)}:
   venue==='bitget'?{symbol,tradeId:String(id),ts:String(confirm+id),side:'buy',size:'1',price:String(100+id)}:
   {contract:'CAP_USDT',id,create_time:(confirm+id)/1000,size:'1',price:String(100+id)});
 const read=vi.fn(async()=>venue==='gate'?rows:{code:venue==='bitget'?'00000':'0',data:rows});
 expect(await firstVenuePaperTrade(venue,symbol,confirm,new AbortController().signal,read)).toEqual({symbol,tradeId:'1',at:confirm+1,price:101});
});

it('merges an in-progress preemption receipt ahead of the original unchecked receipt', () => {
 const unverified = {...rec,paperAdmission:{version:PAPER_RECOVERY_V3,capturedAt:start,signalAt:start,confirmedAt:confirm,
   through:confirm,state:'unverified' as const}};
 const deferred = {...unverified,updatedAt:rec.updatedAt+1,paperAdmission:{...unverified.paperAdmission,verification:{
   firstAttemptAt:confirm,lastAttemptAt:confirm,attempts:1,preemption:{phase:'reading' as const,at:confirm+1000},
   retryUntil:confirm+30_000}}};
 const wrap = (record:PreEntryRecord) => ({version:1 as const,rounds:[],records:[record]});
 for (const [a,b] of [[unverified,deferred],[deferred,unverified]]) {
   expect(mergePreEntryLibraries(wrap(a),wrap(b)).records[0].paperAdmission).toEqual(deferred.paperAdmission);
 }
});
