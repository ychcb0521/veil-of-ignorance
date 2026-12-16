import {it,expect} from 'vitest'
import { FishScanner,combineFishRound,selectFishRound,fishSelectionKey } from '@/lib/fishScanner';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {compileFishProgram} from '@/lib/fish/algorithm';
import {buildFishScanSettings} from '@/lib/fish/scanPlan';

const T=Date.UTC(2026,9,28),H=3600000;
const feature={...CBI2_DEF,id:'test-close',formula:'X = C\nX',scale:1,unit:'',interval:'5m' as const};
const algorithm={statistic:'结果',direction:'>' as const,threshold:1,constraints:[]};
const A={feature,algorithm},B={feature:{...feature,id:'test-hour',interval:'1h' as const},algorithm};
const key=({feature,algorithm}:any)=>fishSelectionKey(compileFishProgram(feature,algorithm));
const coin={symbol:'ABCUSDT',instrument:'ABCUSDT',base:'ABC',multiplier:1}
async function run(algorithms:any[],opts:any={}){
 const {fail='',exchange='binance',age=1,combination='and',selected=algorithms}=opts
 const adapter={exchange,list:async()=>[coin],btc:()=>coin,taker:async(_m:any,b:any)=>b,candles:async(m:any,cut:number,_s:any,q:any)=>{
  if(q.interval===fail)throw Error('simulated network interruption');
  const step=q.interval==='1h'?H:300000;
  return Array.from({length:q.count},(_,i)=>{
   const close=i===q.count-1?2:0.5;
   return {openTime:cut-(q.count-i)*step,open:close,high:close,low:close,close,volume:100,quoteVolume:1e9,takerBuyVolume:50,takerBuyQuoteVolume:5e8};
  });
 }};
 const scanner=new FishScanner((async()=>new Response(JSON.stringify({serverTime:T+age}))) as typeof fetch,undefined,undefined,{[exchange]:adapter,binance:adapter} as any);
 const hits:any[]=[];let round:any;const displayAlgorithmKeys=selected.map(key);
 const p=await scanner.scan({algorithms,combination,anchorMs:T,includeDuplicates:true,exchanges:[exchange],saveSummary:false,retainMembers:true,displayAlgorithmKeys,signal:new AbortController().signal,onProgress:()=>{},onSignal:s=>hits.push(s),onRound:r=>{round=r;}});
 const summary={status:p.status,failed:p.counts.failed,below:p.counts.below,hits:hits.length,round:round?.complete,details:round&&[...round.results.values()].map((m:any)=>[...m.keys()].sort().map((k:any)=>m.get(k).outcome)),rebuilt:round&&combineFishRound(selectFishRound(round,displayAlgorithmKeys)!,'and').signals.length,error:p.error}
 return {p,hits,summary}
}
it('second AND member failure reaches the summary and the mining retry guard',async()=>{
 const good=await run([A,B]);expect(good.hits).toHaveLength(1);
 const broken=await run([A,B],{fail:'1h'});expect(broken.summary).toMatchObject({status:'complete',failed:1,hits:0,round:true,details:[['hit','failed']]})
 expect(Object.values(broken.p.venues!).some(v=>v.status==='aborted')).toBe(false)
 expect(broken.p.failedRequests).toBe(1)
})
it('skipped disabled card does not suppress an initial 1h hit',async()=>{
 const opts={exchange:'gate',age:45*24*H,selected:[B]};
 const good=await run([B],opts);expect(good.hits).toHaveLength(1)
 const broken=await run([B,A],opts);expect(broken.summary).toMatchObject({status:'complete',hits:1,rebuilt:1})
})
it('mixed OR counts one market once', async()=>{
 const r=await run([{feature,algorithm:{...algorithm,threshold:3}},B],{combination:'or'});
 expect(r.summary).toMatchObject({status:'complete',hits:1,below:0});expect(r.p.total).toBe(1)
})
it('an unselected oversized window does not block an active card',()=>{
 const cards=[B,A].map(({feature},i)=>({id:feature.id,featureId:feature.id,enabled:i===0,pref:{...algorithm,threshold:'1'}}));
 const config={defs:[B.feature,A.feature],selection:{exchanges:['binance' as const],includeDuplicates:true},time:'',combination:'and' as const,lookbackHours:1000};
 expect(buildFishScanSettings({...config,cards:cards.slice(0,1)}).error).toBeUndefined();
 const mixed=buildFishScanSettings({...config,cards});expect(mixed.settings?.algorithms).toHaveLength(1);
 cards[1].enabled=true;expect(buildFishScanSettings({...config,cards}).error).toContain('12000')
})
