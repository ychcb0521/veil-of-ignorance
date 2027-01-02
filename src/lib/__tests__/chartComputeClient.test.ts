import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { compileFeatureFormula } from '../deepDig/features';
const fake=vi.hoisted(()=>({worker:undefined as any,messages:[] as any[],frames:[] as FrameRequestCallback[]}));
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals()});
beforeEach(()=>{vi.useFakeTimers();vi.resetModules();fake.messages=[];fake.frames=[];vi.stubGlobal('requestAnimationFrame',(fn:FrameRequestCallback)=>{fake.frames.push(fn);return fake.frames.length});vi.stubGlobal('Worker',class{onmessage:any;onerror:any;terminate=vi.fn();constructor(){fake.worker=this}postMessage(data:any){fake.messages.push(data)}})});
const data=()=>[{timestamp:1000,open:1,high:2,low:1,close:1,volume:10,turnover:10,takerBuyTurnover:5},{timestamp:2000,open:1,high:3,low:1,close:2,volume:10,turnover:20,takerBuyTurnover:10}];
const request=(bars:ReturnType<typeof data>,signature:string)=>({data:bars,signature,compiled:compileFeatureFormula('X=C'),params:{interval:'5m' as const},variables:['X'],core:'X',def:{id:'test',formula:'X=C',scale:1} as any});
const reply=(job:any,first:number,last:number,values:number[])=>fake.worker.onmessage({data:{id:job.id,first,last,vars:{X:Float64Array.from(values)},packet:job.packet}});
it.each(['directional-adx-atr-vd-v1','directional-adx-atr-vd-a-v1','directional-adx-atr-vd-a-smooth-v1','directional-adx-atr-vd-smooth-v1','price-vadx-v1','directional-two-adx-v1','two-adx-return-v1'])('passes six-block inputs and recovers %s on worker failure',async source=>{
  const c=await import('../chartComputeClient'), r=await import('../researchIndicators');
  const defs=await import('../featureSource'), features=await import('../deepDig/features');
  const {mbiBars}=await import('../deepDig/__tests__/fixtures/mbiBars');
  const def=defs.accountFeatureDefs().find(d=>d.sixSourceId===source)!;
  const item=r.accountResearchIndicators().find(d=>d.featureId===def.id)!;
  const coins=source==='price-vadx-v1'||source==='directional-two-adx-v1'||source==='two-adx-return-v1';
  const two=!source.includes('vd-a');
  const sample=mbiBars(1000);
  const bars=sample.map(b=>({timestamp:b.openTime,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,
    ...(coins?{}:two?{volumeAdxQuote:b.quoteVolume}:{turnover:b.quoteVolume!,takerBuyTurnover:b.takerBuyQuoteVolume!})}));
  const expected=features.evaluateOnBars(sample,features.compileFeatureFormula(def.formula),def).last as Float64Array;
  const listener=vi.fn(), unsubscribe=c.subscribeChartComputation(listener);
  c.enableChartComputation(bars);
  const read=()=>r.researchChartSeries(bars,item,14,{fetchReference:false}).core.at(-1);
  expect(read()).toBeNull();
  const packet=new Float64Array(fake.messages[0].packet);
  const quote=packet[6],buy=packet[7];
  fake.worker.onerror(new Error('unavailable'));
  fake.frames.shift()!(0);
  expect(listener).toHaveBeenCalled();
  expect(c.isChartComputationEnabled(bars)).toBe(false);
  expect(read()).toBeCloseTo(expected.at(-1)!,9);
  expect(packet[5]).toBe(sample[0].volume);
  if(coins)expect(quote).toBeNaN();
  else expect(quote).toBe(sample[0].quoteVolume);
  if(two)expect(buy).toBeNaN();
  else expect(buy).toBe(sample[0].takerBuyQuoteVolume);
  unsubscribe();
});
it('keeps only the latest pending snapshot and repaints without blocking price updates',async()=>{
 const c=await import('../chartComputeClient'),bars=data();c.enableChartComputation(bars);expect(c.isChartComputationEnabled(bars)).toBe(true);
 expect(c.requestChartComputation('X',request(bars,'a'))).toBeNull();bars[1].close=2.1;c.requestChartComputation('X',request(bars,'b'));bars[1].close=2.2;c.requestChartComputation('X',request(bars,'c'));expect(fake.messages).toHaveLength(1);
 reply(fake.messages[0],1000,2000,[1,2]);expect(fake.messages).toHaveLength(2);expect(new Float64Array(fake.messages[1].packet)[14]).toBe(2.2);
 expect(c.requestChartComputation('X',request(bars,'c'))?.vars.get('X')).toEqual([1,2]);expect(fake.messages).toHaveLength(2);
 reply(fake.messages[1],1000,2000,[1,2.2]);expect(c.requestChartComputation('X',request(bars,'c'))?.vars.get('X')).toEqual([1,2.2]);expect(fake.frames).toHaveLength(1);fake.frames[0](0);expect(c.chartComputationVersion()).toBe(1);vi.unstubAllGlobals();
});
it('rejects future results after a rewind and results from a replaced history window',async()=>{
 const c=await import('../chartComputeClient'),bars=data();c.enableChartComputation(bars);c.requestChartComputation('X',request(bars,'a'));bars.pop();c.requestChartComputation('X',request(bars,'rewind'));reply(fake.messages[0],1000,2000,[1,2]);expect(c.requestChartComputation('X',request(bars,'rewind'))).toBeNull();reply(fake.messages[1],1000,1000,[1]);expect(c.requestChartComputation('X',request(bars,'rewind'))?.vars.get('X')).toEqual([1]);
 bars[0]={...bars[0],timestamp:3000,close:3};c.requestChartComputation('X',request(bars,'replace'));reply(fake.messages[2],1000,1000,[1]);expect(c.requestChartComputation('X',request(bars,'replace'))).toBeNull();vi.unstubAllGlobals();
});
it('keeps static analysis synchronous and falls back safely if worker initialization fails',async()=>{
 const c=await import('../chartComputeClient'),bars=data();expect(c.isChartComputationEnabled(bars)).toBe(false);vi.stubGlobal('Worker',class{constructor(){throw Error('unavailable')}});c.enableChartComputation(bars);c.requestChartComputation('X',request(bars,'a'));expect(c.isChartComputationEnabled(bars)).toBe(false);vi.unstubAllGlobals();
});
it('sends exact suffixes only for explicit mutations and resets for history or reference corrections',async()=>{
 const c=await import('../chartComputeClient'),bars=data();const changes:[number,number][]=[[1,0]];
 const r=(revision:number,referenceVersion=0)=>({...request(bars,String(revision)+':'+referenceVersion),delta:{revision,referenceVersion,changes}});
 c.requestChartComputation('X',r(1));expect(fake.messages[0].from).toBe(0);reply(fake.messages[0],1000,2000,[1,2]);
 bars[1].close=2.5;changes.push([2,1]);c.requestChartComputation('X',r(2));expect(fake.messages[1].from).toBe(1);expect(new Float64Array(fake.messages[1].packet)[4]).toBe(2.5);reply(fake.messages[1],1000,2000,[1,2.5]);
 bars[0].close=1.5;changes.push([3,0]);c.requestChartComputation('X',r(3));expect(fake.messages[2].from).toBe(0);reply(fake.messages[2],1000,2000,[1.5,2.5]);
 c.requestChartComputation('X',r(3,1));expect(fake.messages[3].from).toBe(0);vi.unstubAllGlobals();
});

it('recovers from a worker that never returns instead of freezing the display forever', async()=>{
 const c=await import('../chartComputeClient'),bars=data(),listener=vi.fn();const unsubscribe=c.subscribeChartComputation(listener);c.enableChartComputation(bars);
 c.requestChartComputation('X',request(bars,'a'));vi.advanceTimersByTime(14999);expect(c.isChartComputationEnabled(bars)).toBe(true);
 vi.advanceTimersByTime(1);expect(c.isChartComputationEnabled(bars)).toBe(false);expect(fake.worker.terminate).toHaveBeenCalledOnce();
 fake.frames.at(-1)!(0);expect(listener).toHaveBeenCalledOnce();unsubscribe();
});
it('cancels the watchdog on completion and when the chart unsubscribes', async()=>{
 const c=await import('../chartComputeClient'),bars=data();const unsubscribe=c.subscribeChartComputation(vi.fn());c.enableChartComputation(bars);
 c.requestChartComputation('X',request(bars,'a'));reply(fake.messages[0],1000,2000,[1,2]);vi.advanceTimersByTime(20000);expect(c.isChartComputationEnabled(bars)).toBe(true);
 c.requestChartComputation('X',request(bars,'b'));unsubscribe();expect(vi.getTimerCount()).toBe(0);
});
it('allows a full warmup to finish in the background without switching to a blocking replay at 15 seconds',async()=>{
 const c=await import('../chartComputeClient'),bars=Array.from({length:4000},(_,i)=>({...data()[0],timestamp:1000+i*300000})),unsubscribe=c.subscribeChartComputation(vi.fn());
 c.enableChartComputation(bars);c.requestChartComputation('large',request(bars,'initial'));vi.advanceTimersByTime(15001);expect(c.isChartComputationEnabled(bars)).toBe(true);expect(fake.worker.terminate).not.toHaveBeenCalled();
 reply(fake.messages[0],bars[0].timestamp,bars.at(-1)!.timestamp,bars.map(()=>1));expect(c.requestChartComputation('large',request(bars,'initial'))?.core).toHaveLength(4000);unsubscribe();
});
it('keeps completed curves after worker-state eviction and sends the full history on their next mutation',async()=>{
 const c=await import('../chartComputeClient'),bars=data(),changes:[number,number][]=[[1,0]];
 const r=(v:number)=>({...request(bars,String(v)),delta:{revision:v,referenceVersion:0,changes}});
 c.requestChartComputation('a',r(1));const first=fake.messages[0];reply(first,1000,2000,[1,2]);c.requestChartComputation('b',r(1));const second=fake.messages[1];fake.worker.onmessage({data:{id:second.id,evicted:[first.id],first:1000,last:2000,vars:{X:Float64Array.from([1,2])},packet:second.packet}});
 expect(c.requestChartComputation('a',r(1))?.core).toEqual([1,2]);changes.push([2,1]);bars[1].close=3;c.requestChartComputation('a',r(2));expect(fake.messages.at(-1).from).toBe(0);
});

it('seller retention workers receive no forming price or turnover and preserve closed history',async()=>{
 const c=await import('../chartComputeClient'),bars=data().map(b=>({...b,cba2Closed:true}));bars[1].cba2Closed=false;
 const r={...request(bars,'retained'),def:{...request(bars,'retained').def,retentionSourceId:'cdi2'}};c.requestChartComputation('retained',r);
 const packet=new Float64Array(fake.messages[0].packet);expect(packet[4]).toBe(1);for(const index of [14,15,16,17])expect(Number.isNaN(packet[index])).toBe(true);
});
it('background MBI and CTBA retain the same forming-bar masks as synchronous charts',async()=>{
 const c=await import('../chartComputeClient');
 for(const family of ['mbi','ctba','net-drawdown-v1','net-percentile-v1']){
  const bars=data().map((b,i)=>({...b,cba2Closed:i===0}));
  const def={...request(bars,family).def,id:family,chartTemplate:family,formula:family==='mbi'?'X=mbiz(C,25)':'X=C'};
  c.requestChartComputation(family,{...request(bars,family),def});const job=fake.messages.at(-1),packet=new Float64Array(job.packet);
  expect(packet[4]).toBe(1);expect(Number.isNaN(packet[14])).toBe(true);
  if(family==='ctba')for(const index of [15,16,17])expect(Number.isNaN(packet[index])).toBe(true);
  else expect(packet[16]).toBe(20);
  reply(job,1000,2000,[1,NaN]);
 }
});

it('classifies the formula once for an entire history packet', async () => {
 const rules = await import('../deepDig/features');
 const classify = vi.spyOn(rules, 'featureUsesMbiFamily');
 try {
  const c = await import('../chartComputeClient');
  const bars = Array.from({length:1000}, (_, i) => ({...data()[0], timestamp:i*300000, cba2Closed:i<999}));
  c.requestChartComputation('ordinary', request(bars, 'warmup'));
  expect(classify).toHaveBeenCalledTimes(1);
  const packet = new Float64Array(fake.messages[0].packet);
  expect(packet[9990+4]).toBe(1); // Ordinary price formulas can read forming bars.
  expect(packet[9990+9]).toBe(0);
 } finally { classify.mockRestore(); }
});
