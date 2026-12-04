// 【用户要求】2026-10-19「多重选择除了交集，再增加一种并集（即，只要符合其中一个算法的，都留下）」
import {it,expect,vi} from 'vitest';
import {FishScanner} from '@/lib/fishScanner';
import {compileFishProgram} from '@/lib/fish/algorithm';
import {unionFishResults,fishCombinationKey} from '@/lib/fish/intersection';
import {fishAlgorithmShort,fishDedupKey,mergeFishSignals} from '@/lib/fish/records';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {intervalMs} from '@/lib/deepRsa/marketData';
import type {FishDataAdapter} from '@/lib/fish/adapters';
import {withMetricSnapshotTime} from '@/lib/fish/qualityAdditionMetric';
import {makeQualityBuyFilter} from '@/lib/fish/qualityFilters';
import {INDICATOR_ENTRY_VETO_VERSION} from '@/lib/fish/qualityAdditionVeto';
import {type CaptureExclusions} from '@/lib/fish/captureExclusions';
import {combineFishRound, type FishCombinationRound, type FishScanCheckpoint} from '@/lib/fishScanner';
const cut=Date.UTC(2026,9,19,3),signal=new AbortController().signal;
const def={...CBI2_DEF,id:'price',short:'C',formula:'P = C\nM = avg(C,0.25)\nC',scale:1,unit:'USDT'};
const a={statistic:'结果',direction:'>' as const,threshold:100,constraints:[]};
const b={...a,statistic:'M',threshold:100.5};
const never={...a,threshold:1000};
const plan=compileFishProgram(def,a),planB=compileFishProgram(def,b);
const market={symbol:'AAAUSDT',instrument:'AAAUSDT',base:'AAA',multiplier:1};
function setup(){const candles=vi.fn(async(_m:any,c:number,_s:AbortSignal,q:any)=>Array.from({length:q.count},(_,i)=>{const step=intervalMs(q.interval),t=c-(q.count-i)*step;const close=t<cut-5*300000?99:101;return {openTime:t,open:close,close,high:close+1,low:close-1,volume:10,quoteVolume:1000,takerBuyQuoteVolume:600,takerBuyVolume:null};}));const adapter:FishDataAdapter={exchange:'binance',list:vi.fn(async()=>[market]),btc:()=>({...market,symbol:'BTCUSDT',instrument:'BTCUSDT',base:'BTC'}),candles,taker:vi.fn(async(_m,b)=>b)};const scanner=new FishScanner(vi.fn(async()=>new Response(JSON.stringify({serverTime:cut+600000}))) as typeof fetch,undefined,undefined,{binance:adapter,bitget:adapter});return {scanner,candles};}
async function scan(algorithms:any[],combination?:'and'|'or',f=setup()){const hits:any[]=[];const progress=await f.scanner.scan({algorithms,combination,anchorMs:cut+123456,signal,onProgress:()=>{},onSignal:s=>hits.push(s)});return {hits,progress,f};}
const single=async(algorithm:any)=>(await scan([{feature:def,algorithm}])).hits;

it('checks the coin blacklist only for hits and rechecks checkpoint hits before admission', async () => {
  const {scanner} = setup();
  const allowHit = vi.fn(async () => true);
  const onSignal = vi.fn();
  const checkpoint:FishScanCheckpoint = new Map();
  const options = {feature:def,anchorMs:cut,signal,onProgress:()=>{},onSignal,allowHit,checkpoint};
  await scanner.scan({...options,algorithm:never});
  expect(allowHit).not.toHaveBeenCalled();
  await scanner.scan({...options,algorithm:a});
  expect(onSignal).toHaveBeenCalledTimes(1);
  allowHit.mockResolvedValue(false);
  const rejected = await scanner.scan({...options,algorithm:a});
  expect(rejected.counts.hit).toBe(0);
  expect(onSignal).toHaveBeenCalledTimes(1);
  allowHit.mockResolvedValue(true);
  await scanner.scan({...options,algorithm:a});
  expect(onSignal).toHaveBeenCalledTimes(2);
});

it('does no account or indicator checks for misses, out-of-window signals, or a hit on an unselected card',async()=>{
  const {scanner,candles}=setup();
  const loadExclusions=vi.fn(async()=>[]);
  const allowHit=vi.fn(async()=>true);
  const onSignal=vi.fn();
  const run={anchorMs:cut,signal,onProgress:()=>{},onSignal,allowHit,loadExclusions};
  await scanner.scan({...run,feature:def,algorithm:never});
  await scanner.scan({...run,feature:def,algorithm:a,lookbackHours:1/60});
  const algorithms=[{feature:def,algorithm:never},{feature:def,algorithm:a}];
  await scanner.scan({...run,algorithms,combination:'and'});
  await scanner.scan({...run,algorithms,combination:'or',retainMembers:true,displayAlgorithmKeys:[compileFishProgram(def,never).algorithmKey]});
  await scanner.scan({...run,algorithms:[algorithms[1]],retainMembers:true,displayAlgorithmKeys:[]});
  expect(allowHit).not.toHaveBeenCalled();
  expect(loadExclusions).not.toHaveBeenCalled();
  expect(candles.mock.calls.some(call=>call[3].beforeCutoff)).toBe(false);
  expect(onSignal).not.toHaveBeenCalled();
});

it('only checks the matching symbol when a scan includes both hits and misses',async()=>{
  const {candles}=setup();
  const makeBars=candles.getMockImplementation()!;
  const miss={...market,symbol:'OTHERUSDT',instrument:'OTHERUSDT',base:'OTHER'};
  const venue:FishDataAdapter={exchange:'binance',list:async()=>[miss,market],btc:()=>market,
    taker:async(_market,bars)=>bars,candles:async(m,cutoff,cancel,query)=>{
      const bars=await makeBars(m,cutoff,cancel,query);
      return m.symbol===miss.symbol ? bars.map(bar=>({...bar,close:90})) : bars;
    }};
  const mixed=new FishScanner(async()=>new Response(JSON.stringify({serverTime:cut})),undefined,undefined,{binance:venue});
  const allowHit=vi.fn(async(source:{symbol:string})=>source.symbol!==market.symbol);
  const loadExclusions=vi.fn(async()=>[]);
  const progress=await mixed.scan({feature:def,algorithm:a,anchorMs:cut,signal,allowHit,loadExclusions,onSignal:vi.fn(),onProgress:()=>{}});
  expect(progress.done).toBe(2);
  expect(progress.counts.below).toBe(1);
  expect(allowHit.mock.calls.map(([row])=>row.symbol)).toEqual(['AAAUSDT']);
  expect(loadExclusions).not.toHaveBeenCalled();
  expect(progress.exclusionDetails?.map(row=>row.symbol)).toEqual(['AAAUSDT']);
});

it('checks one combined candidate once and stops at its blacklist match before loading indicator rules',async()=>{
  const {scanner}=setup();
  const loadExclusions=vi.fn(async()=>[]);
  const allowHit=vi.fn(async()=>false);
  const onSignal=vi.fn();
  const algorithms=[{feature:def,algorithm:a},{feature:def,algorithm:b}];
  const run={anchorMs:cut,signal,onProgress:()=>{},onSignal,allowHit,loadExclusions,algorithms,combination:'or' as const};
  const rejected=await scanner.scan(run);
  expect(allowHit).toHaveBeenCalledTimes(1);
  expect(allowHit.mock.calls[0]).toEqual([expect.objectContaining({symbol:'AAAUSDT',base:'AAA'}),signal]);
  expect(loadExclusions).not.toHaveBeenCalled();
  expect(rejected.exclusionDetails).toEqual([{exchange:'binance',symbol:'AAAUSDT',reason:'币种黑名单'}]);
  expect(onSignal).not.toHaveBeenCalled();
  allowHit.mockResolvedValue(true);
  await scanner.scan(run);
  expect(loadExclusions).toHaveBeenCalledOnce();
  expect(onSignal).toHaveBeenCalledOnce();
});

it('checks a newly qualifying combination at the original anchor before releasing its stored hit',async()=>{
  const {scanner}=setup();
  const allowHit=vi.fn(async()=>true);
  let round!:FishCombinationRound;
  await scanner.scan({algorithms:[{feature:def,algorithm:never},{feature:def,algorithm:a}],combination:'and',
    anchorMs:cut,signal,onProgress:()=>{},onSignal:()=>{},allowHit,onRound:data=>{round=data;}});
  expect(allowHit).not.toHaveBeenCalled();
  const selected=combineFishRound(round,'or');
  expect(selected.signals).toEqual([]);
  expect(selected.pending).toHaveLength(1);
  await scanner.confirmRoundCandidates(round,selected.pending,{allowHit},signal);
  expect(allowHit).toHaveBeenCalledOnce();
  expect(combineFishRound(round,'or').signals).toHaveLength(1);
});

it('freezes the last closed veto reading for both cards; equality blocks every emission and checkpoint replay', async () => {
  const {scanner,candles}=setup();
  const {snapshot,label,metric}=withMetricSnapshotTime(makeQualityBuyFilter('price:P','>',101,true,[def]), {interval:'1m'});
  const rules:CaptureExclusions=[{kind:'indicator',enabled:true,indicator:{
    version:INDICATOR_ENTRY_VETO_VERSION,snapshot,label,metric,direction:'>=',threshold:101,
  }}];
  const checkpoint:FishScanCheckpoint = new Map();
  const onSignal=vi.fn();
  let round:FishCombinationRound;
  const options={algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],anchorMs:cut+123456,
    combination:'or' as const, checkpoint,signal,onProgress:()=>{},onSignal,onRound:(r:FishCombinationRound)=>{round=r;}};
  const active=await scanner.scan({...options,exclusions:rules});
  expect(active.exclusionDetails).toHaveLength(1);
  expect(active.exclusionDetails![0].reason).toContain('已收盘读数 101');
  expect(candles.mock.calls.filter(call=>call[3].beforeCutoff).map(call=>call[1])).toEqual([cut+120000]);
  expect(onSignal).not.toHaveBeenCalled();
  for (const mode of ['or','and'] as const) expect(combineFishRound(round!,mode).signals).toEqual([]);
  await scanner.scan({...options,exclusions:[{...rules[0],enabled:false}]});
  expect(onSignal).toHaveBeenCalledTimes(1);
  expect(candles.mock.calls.filter(call=>call[3].beforeCutoff)).toHaveLength(1);
  onSignal.mockClear();
  await scanner.scan({...options,exclusions:rules});
  expect(onSignal).not.toHaveBeenCalled();
  expect(candles.mock.calls.filter(call=>call[3].beforeCutoff)).toHaveLength(1);
});

it('withholds new fish when exclusion history is incomplete, and admits a positive hit when all exclusions clear',async()=>{
  const {scanner,candles}=setup();
  const source=candles.getMockImplementation()!;
  let missing=true;
  candles.mockImplementation(async(m,c,s,q)=>q.beforeCutoff && missing ? [] : source(m,c,s,q));
  const {snapshot,label,metric}=withMetricSnapshotTime(makeQualityBuyFilter('price:P','>',101,true,[def]), {interval:'1m'});
  const exclusions:CaptureExclusions=[{kind:'indicator',enabled:true,indicator:{
    version:INDICATOR_ENTRY_VETO_VERSION,snapshot,label,metric,direction:'>',threshold:101,
  }}];
  const onSignal=vi.fn();
  const options={feature:def,algorithm:a,anchorMs:cut,exclusions,signal,onSignal,onProgress:()=>{}};
  const failed=await scanner.scan(options);
  expect(failed.counts.readings).toBe(1);
  expect(failed.venues?.binance?.failures?.readings[0]?.reason).toContain('捕捞排除');
  expect(onSignal).not.toHaveBeenCalled();
  missing=false;
  const admitted=await scanner.scan(options);
  expect(admitted.counts.hit).toBe(1);
  expect(onSignal).toHaveBeenCalledOnce();
});

it('reuses sufficient same-period OHLC from capture for the exclusion without fetching a second window', async()=>{
  const {scanner,candles}=setup();
  const {snapshot,label,metric}=makeQualityBuyFilter('price:P','<',101,true,[def]);
  const exclusions:CaptureExclusions=[{kind:'indicator',enabled:true,indicator:{
    version:INDICATOR_ENTRY_VETO_VERSION,snapshot,label,metric,direction:'<=',threshold:101,
  }}];
  const onSignal=vi.fn();
  const result=await scanner.scan({feature:def,algorithm:a,anchorMs:cut,signal,onProgress:()=>{},onSignal,exclusions});
  expect(result.exclusionDetails?.[0].reason).toContain('已收盘读数 101');
  expect(onSignal).not.toHaveBeenCalled();
  expect(candles.mock.calls.filter(call=>call[0].symbol===market.symbol)).toHaveLength(1);
});

it('只要一个算法命中就留下：另一个未达标时交集为空、并集保留，起点 = 该算法自己的起点',async()=>{
 const inputs=[{feature:def,algorithm:a},{feature:def,algorithm:never}];
 expect((await scan(inputs,'and')).hits).toEqual([]);
 const or=await scan(inputs,'or'),alone=await single(a);
 expect(or.hits).toHaveLength(1);expect(or.hits[0].timeMs).toBe(alone[0].timeMs);expect(or.hits[0].fish).toMatchObject({combination:'or',hitAlgorithms:[1],unionStart:alone[0].timeMs});
 expect(or.progress.counts.hit).toBe(1);expect(or.progress.algorithmHits).toEqual([1,0]);expect(or.progress.rule).toContain(' 或 ');
 expect(or.hits[0].fish.algorithms[1]).toMatchObject({featureShort:'C',statistic:'结果',definitionKey:expect.any(String),direction:'>',threshold:1000});expect(fishAlgorithmShort(or.hits[0])).toBe('C 原值 ∪ C 原值');
});
it('都命中时只留一条，起点取命中算法里最早的那个；与分别单扫一致',async()=>{
 const x=await single(a),y=await single(b),or=await scan([{feature:def,algorithm:a},{feature:def,algorithm:b}],'or');
 expect(or.hits).toHaveLength(1);expect(or.hits[0].timeMs).toBe(Math.min(x[0].timeMs,y[0].timeMs));expect(or.hits[0].fish.hitAlgorithms).toEqual([1,2]);expect(or.hits[0].fish.algorithms).toEqual([x[0].fish,y[0].fish]);
 expect(or.f.candles).toHaveBeenCalledTimes(1);
});
it('都没命中不留；起点不明的算法不算命中（与单算法规则一致），有别的算法命中仍留下',async()=>{
 const {hits}=await scan([{feature:def,algorithm:a}]),hit={outcome:'hit',signal:hits[0]};
 expect(unionFishResults([{outcome:'below'},{outcome:'blocked'}],[plan,planB]).signal).toBeUndefined();
 expect(unionFishResults([{outcome:'unknown',boundaryMs:1},{outcome:'below'}],[plan,planB])).toEqual({outcome:'unknown'});
 expect(unionFishResults([{outcome:'unknown',boundaryMs:1},hit],[plan,planB]).signal?.timeMs).toBe(hits[0].timeMs);
 expect(unionFishResults([undefined,hit],[plan,planB]).signal?.fish?.hitAlgorithms).toEqual([2]);
});
it('并集键与顺序无关、与交集键不同；两种口径的记录互不覆盖',async()=>{
 const inputs=[{feature:def,algorithm:a},{feature:def,algorithm:b}];
 const x=await scan(inputs,'or'),y=await scan([...inputs].reverse(),'or'),and=await scan(inputs,'and');
 expect(x.hits[0].id).toBe(y.hits[0].id);expect(fishDedupKey(x.hits[0])).toBe(fishDedupKey(y.hits[0]));expect(mergeFishSignals(x.hits,y.hits)).toHaveLength(1);
 expect(x.hits[0].fish.algorithmKey).toBe(fishCombinationKey([plan,planB],'or'));expect(fishCombinationKey([plan,planB],'or')).not.toBe(fishCombinationKey([plan,planB]));
 expect(mergeFishSignals(x.hits,and.hits)).toHaveLength(2);expect(mergeFishSignals([],x.hits)[0]).toEqual(x.hits[0]);
});
it('并集里某个算法超出该家保留期：那家不整家跳过，其余算法照常扫',async()=>{
 const f=setup(),long={...def,interval:'1h' as const};
 const progress=await f.scanner.scan({exchanges:['bitget'],includeDuplicates:true,combination:'or',algorithms:[{feature:def,algorithm:a},{feature:long,algorithm:{...b,constraints:[{id:'t',text:'B > 0 and avg(C,2400)>0',enabled:true}]}}],anchorMs:cut,signal,onProgress:()=>{},onSignal:()=>{}});
 expect(progress.venues?.bitget?.status).not.toBe('skipped');expect(f.candles).toHaveBeenCalled();expect(progress.counts.hit).toBe(1);
});
it('查单个币写出各算法结论与并集结论',async()=>{
 const f=setup(),r=await f.scanner.diagnose({symbol:'AAA',anchorMs:cut,signal,combination:'or',algorithms:[{feature:def,algorithm:never},{feature:def,algorithm:a}]});
 expect(r.outcome).toBe('hit');expect(r.lines.at(-1)).toContain('并集命中（算法 2）');
 const none=await setup().scanner.diagnose({symbol:'AAA',anchorMs:cut,signal,combination:'or',algorithms:[{feature:def,algorithm:never},{feature:def,algorithm:never}]});
 expect(none.lines.at(-1)).toContain('没有一个算法命中');
});
