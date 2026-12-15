import {it,expect,vi} from 'vitest';
import {FishAdapter} from '@/lib/fish/adapters';
import {FishScanner} from '@/lib/fishScanner';
import {compileFishProgram} from '@/lib/fish/algorithm';
import {sharedFishAdapters,intersectFishResults,fishCombinationKey} from '@/lib/fish/intersection';
import {fishDedupKey,mergeFishSignals} from '@/lib/fish/records';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {intervalMs} from '@/lib/deepRsa/marketData';
import type {FishDataAdapter} from '@/lib/fish/adapters';
const cut=Date.UTC(2026,9,19,3),signal=new AbortController().signal;
const def={...CBI2_DEF,id:'price',short:'C',formula:'P = C\nM = avg(C,0.25)\nC',scale:1,unit:'USDT'};
const a={statistic:'结果',direction:'>' as const,threshold:100,constraints:[]};
const b={...a,statistic:'M',threshold:100.5,constraints:[{id:'long',text:'avg(C,120)>0',enabled:true}]};
const plan=compileFishProgram(def,a),planB=compileFishProgram(def,b);
const market={symbol:'AAAUSDT',instrument:'AAAUSDT',base:'AAA',multiplier:1};
function setup(){const candles=vi.fn(async(m,c,_s,q)=>Array.from({length:q.count},(_,i)=>{const step=intervalMs(q.interval),t=c-(q.count-i)*step;const close=t<cut-5*300000?99:101;return {openTime:t,open:close,close,high:close+1,low:close-1,volume:10,quoteVolume:1000,takerBuyQuoteVolume:600,takerBuyVolume:null};}));const adapter:FishDataAdapter={exchange:'binance',list:vi.fn(async()=>[market]),btc:()=>({...market,symbol:'BTCUSDT',instrument:'BTCUSDT',base:'BTC'}),candles,taker:vi.fn(async(_m,b)=>b)};const scanner=new FishScanner(vi.fn(async()=>new Response(JSON.stringify({serverTime:cut+600000}))) as typeof fetch,undefined,undefined,{binance:adapter,bitget:adapter});return {scanner,candles,adapter};}
async function scan(f:ReturnType<typeof setup>,algorithms?:any[],algorithm=a,feature=def){const hits:any[]=[];const progress=await f.scanner.scan({feature,algorithm,algorithms,anchorMs:cut+123456,signal,onProgress:()=>{},onSignal:s=>hits.push(s)});return {hits,progress};}
it('executes all 50 rules with shared history and rejects 51 before fetching', async () => {
 const algorithms=Array.from({length:50},(_,i)=>({feature:def,algorithm:{...a,threshold:100+i/100}}));
 const f=setup(),result=await scan(f,algorithms);
 expect(result.progress.status).toBe('complete');
 expect(result.progress.algorithmHits).toEqual(Array(50).fill(1));
 expect(result.hits).toHaveLength(1);
 expect(result.hits[0].fish.algorithms).toHaveLength(50);
 expect(result.hits[0].fish.algorithms[49].threshold).toBe(100.49);
 expect(f.candles).toHaveBeenCalledTimes(1);
 const overflow=setup(),rejected=await scan(overflow,[...algorithms,algorithms[0]]);
 expect(rejected.progress).toMatchObject({status:'aborted',error:'最多 50 个算法'});
 expect(overflow.candles).not.toHaveBeenCalled();
});
it('单算法入口逐位保留结果、id、快照和去重键',async()=>{const one=await scan(setup()),list=await scan(setup(),[{feature:def,algorithm:a}]);expect(list).toEqual(one);expect(fishDedupKey(list.hits[0])).toBe(fishDedupKey(one.hits[0]));});
it('双算法与分别扫描逐位一致；同周期最大N只取一次，每个快照使用各自N',async()=>{const x=await scan(setup()),y=await scan(setup(),undefined,b),f=setup(),both=await scan(f,[{feature:def,algorithm:a},{feature:def,algorithm:b}]);expect(both.progress.counts.hit).toBe(1);expect(both.progress.algorithmHits).toEqual([1,1]);expect(both.hits[0].timeMs).toBe(Math.max(x.hits[0].timeMs,y.hits[0].timeMs));expect(both.hits[0].fish.algorithms).toEqual([x.hits[0].fish,y.hits[0].fish]);expect(f.candles).toHaveBeenCalledTimes(1);expect(planB.N).toBeGreaterThan(plan.N);expect(both.hits[0].timeMs).toBeGreaterThan(x.hits[0].timeMs);expect(f.candles.mock.calls[0][3].count).toBe(Math.max(plan.N,planB.N));});
it('5m + 15m 在共同锚点各自截止取整且独立N',async()=>{const f=setup(),fifteen={...def,interval:'15m' as const};const anchorMs=cut+7*60000;await f.scanner.scan({algorithms:[{feature:def,algorithm:a},{feature:fifteen,algorithm:b}],anchorMs,signal,onProgress:()=>{},onSignal:()=>{}});expect(f.candles).toHaveBeenCalledTimes(2);for(const call of f.candles.mock.calls){const step=intervalMs(call[3].interval);expect(call[1]).toBe(Math.floor(anchorMs/step)*step);expect(call[3].count).toBe(compileFishProgram(call[3].interval==='15m'?fifteen:def,call[3].interval==='15m'?b:a).N);}});
it('CB参考与标的按周期共享、主动成交也只取一次',async()=>{const f=setup(),cb={...def,formula:def.formula+'\nC + CB * 0 + B * 0'};const result=await scan(f,[{feature:cb,algorithm:a},{feature:cb,algorithm:b}]);expect(result.progress.status).toBe('complete');expect(f.candles.mock.calls.map(c=>c[0].symbol).sort()).toEqual(['AAAUSDT','BTCUSDT']);expect(f.adapter.taker).toHaveBeenCalledTimes(1);});
it('任一算法below或blocked排除交集',async()=>{for(const algorithm of [{...b,threshold:1000},{...b,constraints:[{id:'x',text:'X < 0',enabled:true}]}]){const result=await scan(setup(),[{feature:def,algorithm:a},{feature:def,algorithm}]);expect(result.hits).toEqual([]);expect(result.progress.algorithmHits).toEqual([1,0]);}});
it('组合顺序不影响id与去重，不同组合互不覆盖，加载不重写组合键',async()=>{const inputs=[{feature:def,algorithm:a},{feature:def,algorithm:b}];const x=await scan(setup(),inputs),y=await scan(setup(),[...inputs].reverse()),z=await scan(setup(),[{feature:def,algorithm:a},{feature:def,algorithm:{...b,threshold:100.1}}]);expect(x.hits[0].id).toBe(y.hits[0].id);expect(fishDedupKey(x.hits[0])).toBe(fishDedupKey(y.hits[0]));expect(mergeFishSignals(x.hits,y.hits)).toHaveLength(1);expect(mergeFishSignals(x.hits,z.hits)).toHaveLength(2);expect(mergeFishSignals([],x.hits)[0]).toEqual(x.hits[0]);expect(x.hits[0].fish.algorithmKey).toBe(fishCombinationKey([plan,planB]));});
it('起点不明的算法不算命中：unknown + hit 不进交集（单扫那个算法也不出这条鱼），全部unknown起点不明',async()=>{const {hits}=await scan(setup());const hit={outcome:'hit',signal:hits[0]},t=hits[0].timeMs;for(const w of [t-1,t,t+1]){const r=intersectFishResults([{outcome:'unknown',boundaryMs:w,snapshot:hits[0].fish},hit],[plan,planB]);expect(r.outcome).toBe('unknown');expect(r.signal).toBeUndefined();}expect(intersectFishResults([{outcome:'unknown',boundaryMs:1},{outcome:'unknown',boundaryMs:2}],[plan,planB]).outcome).toBe('unknown');expect(intersectFishResults([hit,hit],[plan,planB]).signal?.timeMs).toBe(t);});
it.each(['below','blocked','readings','gap','history','failed'])('%s 永不进入交集',async outcome=>{const {hits}=await scan(setup());expect(intersectFishResults([{outcome,signal:undefined},{outcome:'hit',signal:hits[0]}],[plan,planB]).signal).toBeUndefined();});
it('单个算法超出整家保留期则全部跳过且写原因',async()=>{const f=setup(),long={...def,interval:'1h' as const};const progress=await f.scanner.scan({exchanges:['bitget'],algorithms:[{feature:def,algorithm:a},{feature:long,algorithm:{...b,constraints:[{id:'t',text:'B > 0 and avg(C,2400)>0',enabled:true}]}}],anchorMs:cut,signal,onProgress:()=>{},onSignal:()=>{}});expect(progress.venues?.bitget?.status).toBe('skipped');expect(progress.venues?.bitget?.skippedReason).toContain('算法 2');expect(f.candles).not.toHaveBeenCalled();});
it('查单个币逐项列出与单扫相同的结论及最终交集',async()=>{const f=setup();const result=await f.scanner.diagnose({symbol:'AAA',anchorMs:cut,signal,algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}]});expect(result.outcome).toBe('hit');expect(result.lines.some(l=>l.startsWith('算法 1：'))).toBe(true);expect(result.lines.some(l=>l.startsWith('算法 2：'))).toBe(true);expect(result.lines.at(-1)).toContain('交集命中');expect(f.candles).toHaveBeenCalledTimes(1);});

it('实际适配器的共享长窗口历史不足时，短算法仍与独扫一致',async()=>{
 const available=plan.N,adapter=new FishAdapter('binance',async path=>{const u=new URL(path,'https://test/');const begin=Math.max(Number(u.searchParams.get('startTime')),cut-available*300000),end=Number(u.searchParams.get('endTime'));return Array.from({length:Math.max(0,Math.floor((end-begin)/300000)+1)},(_,i)=>{const t=begin+i*300000,c=t<cut-5*300000?99:101;return [t,c,c+1,c-1,c,10,t+299999,1000,1,5,500];});});
 adapter.list=async()=>[market];const f=setup();const scanner=new FishScanner(async()=>new Response(JSON.stringify({serverTime:cut+600000})),undefined,undefined,{binance:adapter});
 const out=await scanner.scan({algorithms:[{feature:def,algorithm:a},{feature:def,algorithm:b}],anchorMs:cut,signal,onProgress:()=>{},onSignal:()=>{throw Error('历史不足不进交集');}});expect(out.algorithmHits).toEqual([1,0]);
});
// 【用户要求】2026-10-22「交集之下能捕捉到的标的，应该意味着在每个算法之下都能被捕捉到」：算法 1 单扫 0 条（起点不明），交集也必须是 0
it('算法起点不明（单扫不出鱼）时交集也不出：交集命中 ≤ 每个算法单独的命中',async()=>{const f=setup(),result=await scan(f,[{feature:def,algorithm:{...a,threshold:98}},{feature:def,algorithm:b}]);expect(result.progress.algorithmHits).toEqual([0,1]);expect(result.hits).toHaveLength(0);expect(result.progress.counts.hit).toBe(0);expect(result.progress.counts.unknown).toBe(1);});

it('shared candle windows are round-, venue-, instrument-, interval-, cutoff- and count-specific',async()=>{
  const {adapter}=setup();
  const create=(enabled=true)=>sharedFishAdapters(new Map([['binance',adapter],['bitget',{...adapter,exchange:'bitget'}]]),[plan,compileFishProgram({...def,interval:'1m'},a)],cut,undefined,0,enabled);
  for(const reuse of [true,false]){
    const current=create(reuse);
    const seen=new Set<unknown>();
    for(const venue of ['binance','bitget'] as const) for(const instrument of ['A','B'])
      for(const interval of ['5m','1m'] as const) for(const count of [1,3,8]) for(const at of [cut,cut-300000]){
        const read=(map:ReturnType<typeof create>)=>map[venue]!.candles({...market,instrument},at,signal,{count,interval});
        const [a,b]=await Promise.all([read(current),read(current)]);
        expect(a===b).toBe(reuse);
        expect(a).toEqual(b);
        expect(a).toHaveLength(count);
        expect(seen.has(a)).toBe(false);
        seen.add(a);
        expect(await read(create())).not.toBe(a);
      }
  }
});
