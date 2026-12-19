import { freezeFishCaptureTemplate,validateFishCaptureTemplate,captureTemplateVersion } from '../captureTemplates';
import { expect,it } from 'vitest';
import { bar, warm, impulse, STEP, START } from '../../__tests__/fixtures/dbl5GuardPlusBars';
import { fishFeatureDefinitions } from '../features';
import { compileFishPreference } from '../scanPlan';
import { classifyFishProgram, evaluateFishProgram } from '../algorithm';
import { freezeCaptureDefinition, captureCardDefinition } from '../captureDefinition';
import { intersectFishResults } from '../intersection';
import { DIRECTIONAL_ADX_DEF } from '../../deepDig/features';

const defs=fishFeatureDefinitions([DIRECTIONAL_ADX_DEF]);
const fixture=[...Array.from({length:300},(_,i)=>bar(i-300,100,100.5,99.5,100)),...warm(),impulse(),bar(21,101.4,102,101.2,101.9)]
 .map(b=>({...b,quoteVolume:100,takerBuyQuoteVolume:50}));
const pref={statistic:'结果',direction:'>' as const,threshold:'0',constraints:[]};
it.each([['DBL-5支撑线',20],['DBL-5急拉线',21]] as const)('%s 仅在原算法确认的收盘触发，可与 ADX 组合', (name,index)=>{
 const def=defs.find(d=>d.short===name);
 expect(def).toBeDefined();
 const frozen=freezeCaptureDefinition(def!);
 const p=compileFishPreference(captureCardDefinition({featureId:def!.id,frozen:JSON.parse(JSON.stringify(frozen))})!,pref);
 const cut=START+index*STEP;
 const scan=(at:number)=>{
   const bars=fixture.filter(b=>b.openTime<at);
   const values=evaluateFishProgram(bars,p);
   const selected=values.DBL5_details!.map(r=>Number(r.new_confirmations.some(c=>c.selected)));
   const expected=index===20?selected:values.DBL5P_details!.map(r=>Number(!!r.early_impulse_event));
   expect(Array.from(values.average)).toEqual(expected);
   return classifyFishProgram('AAA',bars,values,at,p);
 };
 expect(scan(cut-STEP).outcome).toBe('below');
 const hit=scan(cut);
 expect(hit.signal?.timeMs).toBe(cut);
 expect(scan(cut+STEP).outcome).toBe('below');
 const adx=compileFishPreference(DIRECTIONAL_ADX_DEF,{...pref,threshold:'40'});
 expect(intersectFishResults([hit,{outcome:'below'}],[p,adx]).signal).toBeUndefined();
 expect(intersectFishResults([hit,{outcome:'hit',signal:{...hit.signal!,timeMs:cut-STEP,fish:{...hit.signal!.fish!,featureId:adx.def.id,average:45}}}],[p,adx]).signal?.timeMs).toBe(cut);
});

it.each([['DBL-5支撑线',20],['DBL-5急拉线',21]] as const)('%s 完整扫描与单币诊断都加载交易对精度并排除未收盘数据',async(name,index)=>{
 const {FishScanner}=await import('../../fishScanner');
 const feature=defs.find(d=>d.short===name)!;
 const cut=START+index*STEP;
 let serverTime=cut+60000;
 const request:typeof fetch=async input=>{
   const url=new URL(String(input));
   if(url.pathname.endsWith('/time'))return Response.json({serverTime});
   if(url.pathname.endsWith('/exchangeInfo'))return Response.json({symbols:[{symbol:'AAAUSDT',baseAsset:'AAA',contractType:'PERPETUAL',quoteAsset:'USDT',status:'TRADING',filters:[{filterType:'PRICE_FILTER',tickSize:'0.01'}]}]});
   if(!url.pathname.endsWith('/klines'))throw Error('unexpected '+url.pathname);
   const rows=[];
   for(let t=Number(url.searchParams.get('startTime'));t<=Number(url.searchParams.get('endTime'));t+=STEP){
     const b=fixture.find(b=>b.openTime===t)??bar(0,100,100.5,99.5,100);
     rows.push([t,b.open,b.high,b.low,b.close,b.volume,t+STEP-1,10000,12,60,6000,0]);
   }
   return Response.json(rows);
 };
 const scanner=new FishScanner(request);
 const algorithm=compileFishPreference(feature,pref).settings;
 const signal=new AbortController().signal;
 const opts={signal,feature,algorithm,lookbackHours:1};
 const result=await scanner.diagnose({...opts,symbol:'AAAUSDT'});
 expect(result.outcome,result.lines.join(' ')).toBe('hit');
 const found:number[]=[];
 const run=await scanner.scan({...opts,onProgress:()=>{},onSignal:s=>{found.push(s.timeMs);}});
 expect(found,JSON.stringify(run).slice(0,450)).toEqual([cut]);
 // 已确认的同一根可续时，下一根无新线则不续。两个时点都不能重新派发。
 const renewed:number[]=[];
 const rescan=()=>scanner.scan({...opts,lookbackHours:2/60,onProgress:()=>{},onSignal:s=>{found.push(s.timeMs);},
   renewal:{from:new Map([['binance|crypto|AAAUSDT',cut]]),onHit:s=>renewed.push(s.timeMs)}});
 serverTime=cut+240000;
 expect((await rescan()).status).toBe('complete');
 expect(renewed).toEqual([cut]);
 serverTime=cut+STEP;
 expect((await rescan()).status).toBe('complete');
 expect(renewed).toEqual([cut]);
 expect(found).toEqual([cut]);
});

it('真实带方向的 ADX > 40 先达标，支撑线确认收盘时补齐',()=>{
 const cut=START+20*STEP;
 const bars=Array.from({length:1500},(_,i)=>{
   const index=i-1480;
   const b=index>=0?warm()[index]:bar(index,100,100.5,99.5,100);
   const delta=Math.max(-20,Math.min(index-14,0)*.8);
   return {...b,open:b.open+delta,close:b.close+delta,high:b.high+delta,low:b.low+delta,quoteVolume:100,takerBuyQuoteVolume:50};
 });
 const support=compileFishPreference(defs.find(d=>d.short==='DBL-5支撑线')!,pref);
 const adx=compileFishPreference(DIRECTIONAL_ADX_DEF,{...pref,statistic:'DIRECTIONAL_ADX',threshold:'40'});
 const plans=[support,adx];
 const rows=plans.map(p=>classifyFishProgram('AAA',bars,evaluateFishProgram(bars,p),cut,p));
 expect(rows[1].outcome).toBe('hit');
 expect(rows[1].signal?.fish?.average).toBeGreaterThan(40);
 expect(rows[1].signal?.timeMs).toBeLessThan(cut);
 expect(intersectFishResults(rows,plans).signal?.timeMs).toBe(cut);
});

it('模板保存两个独立事件和次数，禁止改用未确认的周期',()=>{
 const cards=defs.filter(d=>d.short.startsWith('DBL-5')).map(d=>({id:d.id,featureId:d.id,enabled:true,pref:{...pref,count:'2'}}));
 expect(cards).toHaveLength(2);
 const frozen=freezeFishCaptureTemplate({cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:1,followsInterval:false}},defs);
 const copy=JSON.parse(JSON.stringify(frozen));
 expect(captureTemplateVersion(copy)).toBe(17);
 validateFishCaptureTemplate(copy);
 expect(copy.cards[0].pref.count).toBe('2');
 copy.cards[0].frozen.definition.interval='1m';
 expect(()=>validateFishCaptureTemplate(copy)).toThrow();
});
