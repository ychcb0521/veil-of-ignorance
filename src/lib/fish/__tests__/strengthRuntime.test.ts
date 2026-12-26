import {collectFishReconstruction} from '../reconstruction';
import {qualityPlanVersions,freezeSavedPlans,planVersionChanges} from '../qualityPlanVersions';
import type {TradeSignal} from '../../signalLibrary';
import {mbiBars} from '../../deepDig/__tests__/fixtures/mbiBars';
import {MOMENTUM_ADX_DEFS,BSS_DEF,DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF,definitionKey} from '../../deepDig/features';
import {FishScanner} from '../../fishScanner';
import type {FishDataAdapter} from '../adapters';
import {createFishReconstructionLoader} from '../reconstructionLoader';
import {findQualityIntrabarExit} from '../qualityIntrabar';
import {findQualityAdditionTrigger} from '../qualityAdditionScan';
import {EVENT_MIRROR_MODE} from '../qualityMirror';
import {readQualityMetricAt} from '../qualityEntry';
import {describe,expect,it} from 'vitest';
import {classifyFishProgram,compileFishProgram,evaluateFishProgram} from '../algorithm';
import {fishFeatureDefinitions} from '../features';
import {makeStrengthDefinition,readStrength,strengthDefinition,STRENGTH_ID} from '../strengthDefinition';
import {qualityFilterMenuChoices,makeQualityBuyFilter} from '../qualityFilters';
import {makeQualitySellPlan} from '../qualitySellPlans';
import {qualityMetricPlan} from '../quality';
import type {ResearchBar} from '../../deepRsa/window';

const def = makeStrengthDefinition({...readStrength(strengthDefinition)!,source:{...strengthDefinition,id:'test-value',formula:'VALUE = C',interval:'5m'},metric:'VALUE',hours:1,compareHours:0.25});
const compile=(statistic:string,definition=def)=>compileFishProgram(definition,{statistic,direction:'>',threshold:1,constraints:[]});
const step=300000;
function bars(n:number,close=12): ResearchBar[] {
  return Array.from({length:n},(_,i)=>({openTime:i*step,open:close,high:close,low:close,close,volume:1,quoteVolume:close,takerBuyVolume:null}));
}
describe('累积强度在捕捞、安检与持仓中使用同一冻结指标',()=>{
  it('仅注册五个可组合读数，不暴露配置变量',()=>{
    expect(fishFeatureDefinitions([]).filter(d=>d.id===STRENGTH_ID)).toHaveLength(1);
    const menu=qualityFilterMenuChoices([DIRECTIONAL_TWO_ADX_DEF]).filter(c=>c.featureId===STRENGTH_ID);
    expect(menu.map(c=>c.metric)).toEqual(['STRENGTH','STRENGTH_RANK','STRENGTH_TOTAL','STRENGTH_PERCENTILE','STRENGTH_CHANGE']);
    for(const c of menu) {
      const filter=makeQualityBuyFilter(c.key,'>',1,true,[]);
      const sell=makeQualitySellPlan(c.key,'<',1,[]);
      expect(sell.snapshot.definitionKey).toBe(filter.snapshot.definitionKey);
      expect(qualityMetricPlan(sell.snapshot,c.metric).plan.strength).toBeDefined();
    }
  });
  it('两个不同窗口独立计算，行情缺口不能填补',()=>{
    const a=compile('STRENGTH'),b=compile('STRENGTH',makeStrengthDefinition({...readStrength(def)!,hours:2}));
    const sample=bars(b.N);
    expect(a.algorithmKey).not.toBe(b.algorithmKey);
    expect(evaluateFishProgram(sample,a).average.at(-1)).toBe(12);
    expect(evaluateFishProgram(sample,b).average.at(-1)).toBe(24);
    sample.splice(-5,1);
    expect(evaluateFishProgram(sample,a).condition.at(-1)).toBeNaN();
  });
});

const close=Date.UTC(2026,11,10),end=close+step*2,signal=new AbortController().signal;
const markets=['AAA','BBB','CCC','DDD','USDC'].map(base=>({base,symbol:base+'USDT',instrument:base+'USDT',multiplier:1}));
const row={symbol:markets[0].symbol,timeMs:end,exchange:'binance'} as TradeSignal;
const runtime=(future=1000)=>{
  const reads:string[]=[];
  const adapter:FishDataAdapter={
    exchange:'binance',list:async()=>markets,btc:()=>markets[0],taker:async(_,b)=>b,
    strengthHistory:async()=>[{at:0,markets:markets.filter(m=>m.base!=='DDD')},{at:close+step,markets}],
    candles:async(m,cut,_signal,q)=>{
      const period=q!.interval==='5m'?step:60000;
      reads.push(m.base);
      return Array.from({length:q!.count+1},(_,i)=>{
        const openTime=cut-(q!.count-i)*period;
        const value=period===60000?12:openTime>=close?future:
          m.base==='AAA'?(openTime===close-step?48:12):m.base==='BBB'?13:m.base==='CCC'?14:100;
        return {...bars(1,value)[0],openTime};
      });
    },
  };
  const load=createFishReconstructionLoader(new Map([['binance',adapter]]),async()=>end);
  return {load,adapter,reads};
};
describe('同一时点的全市场排名',()=>{
  it.each(MOMENTUM_ADX_DEFS)('$short 净累积按同期三标的排名，平盘并列',async source=>{
    const {load,adapter}=runtime();
    adapter.candles=async(m,cut,_signal,q)=>bars(q!.count,12).map((b,i)=>{
      const close=m.base==='AAA'?100+i:100;
      return {...b,openTime:cut-(q!.count-i)*step,high:close,low:close,close,volume:1+i};
    });
    const feature=makeStrengthDefinition({source,metric:source.chartCore!,mode:'net',hours:1,compareHours:1});
    const plan=compile('STRENGTH_CHANGE',feature);
    const sample=await load(row,close-plan.N*step,close,plan,signal);
    for(const [key,value] of Object.entries({STRENGTH_RANK:1,STRENGTH_TOTAL:3,STRENGTH_PERCENTILE:100,STRENGTH_CHANGE:0}))
      expect(evaluateFishProgram(sample,compile(key,feature)).value.at(-1)).toBe(value);
    const value=evaluateFishProgram(sample,compile('STRENGTH',feature)).value.at(-1)!;
    if(source===MOMENTUM_ADX_DEFS[0]||source===MOMENTUM_ADX_DEFS[1]) expect(value).toBeGreaterThan(0);
    else expect(value).toBe(0);
  });
  it('BSS 正负比按同一时点主动买卖成交额排名，保留并列与名次变化',async()=>{
    const {load,adapter}=runtime();
    adapter.candles=async(m,cut,_signal,q)=>mbiBars(q!.count,step).map((b,i)=>({
      ...b,openTime:cut-(q!.count-i)*step,
      takerBuyQuoteVolume:b.quoteVolume!*(m.base==='AAA'?0.75:0.25)
    }));
    const feature=makeStrengthDefinition({source:BSS_DEF,metric:'BSS',mode:'positiveRatio',hours:12,compareHours:1});
    const plan=compile('STRENGTH_CHANGE',feature);
    const sample=await load(row,close-plan.N*step,close,plan,signal);
    for(const [key,value] of Object.entries({STRENGTH_RANK:1,STRENGTH_TOTAL:3,STRENGTH_PERCENTILE:100,STRENGTH_CHANGE:0}))
      expect(evaluateFishProgram(sample,compile(key,feature)).value.at(-1)).toBe(value);
  });
  it('历史名单和已收盘 K 线逐时生效，未来价格不影响名次和变化',async()=>{
    for(const future of [2,1000]){
      const {load,reads}=runtime(future);
      const plan=compile('STRENGTH_CHANGE');
      const sample=await load(row,end-plan.N*step,end,plan,signal);
      for(const [statistic,expected] of Object.entries({STRENGTH_RANK:1,STRENGTH_CHANGE:2,STRENGTH_TOTAL:3,STRENGTH_PERCENTILE:100})){
        const p=compile(statistic),v=evaluateFishProgram(sample,p);
        expect(v.value.at(-3)).toBe(expected);
      }
      expect(evaluateFishProgram(sample,compile('STRENGTH_TOTAL')).value.at(-1)).toBe(4);
      expect(reads).not.toContain('USDC');
      const another=compile('STRENGTH_RANK',makeStrengthDefinition({...readStrength(def)!,hours:0.5}));
      expect(evaluateFishProgram(sample,another).value.at(-3)).toBeNaN();
    }
  });
  it('无历史名单时只允许单标的积分，断网不缩小分母',async()=>{
    const {load,adapter,reads}=runtime();
    delete adapter.strengthHistory;
    const p=compile('STRENGTH_RANK');
    const plain=compile('STRENGTH');
    expect(evaluateFishProgram(await load(row,close-p.N*step,close,plain,signal),plain).value.at(-1)).toBe(15);
    expect(reads).toEqual(['AAA']);
    await expect(load(row,close-p.N*step,close,p,signal)).rejects.toThrow(/名单/);
    adapter.strengthHistory=async()=>[{at:0,markets}];
    const old=adapter.candles;
    adapter.candles=async(m,...args)=>{if(m.base==='CCC')throw new Error('network unavailable');return old(m,...args);};
    await expect(load(row,close-p.N*step,close,p,signal)).rejects.toThrow(/network unavailable/);
  });
  it('正负比没有负值时跳过该信号，不能中断持仓监测',async()=>{
    const {load}=runtime();
    const plan=compile('STRENGTH',makeStrengthDefinition({...readStrength(def)!,mode:'positiveRatio'}));
    const r=await findQualityIntrabarExit({plan,load,row,signal,entry:close-step,since:close-step,end,resumed:false,scale:1,
      rule:{direction:'<',threshold:999}});
    expect(r.trigger).toBeUndefined();
  });
  it('卖出、加仓与镜像只在名次变化可知的收盘时刻触发',async()=>{
    const {load}=runtime();
    const metric='STRENGTH_CHANGE',plan=compile(metric);
    const threshold=1,direction='>' as const,rule={metric,threshold,direction};
    const {snapshot}=makeQualityBuyFilter(STRENGTH_ID+':'+metric,direction,threshold,true,[def]);
    expect(snapshot.definitionKey).toBe(definitionKey(def));
    const options={plan,load,row,signal,entry:close-step,since:close-step,end,resumed:false,scale:1};
    const entryReading=await readQualityMetricAt(row,snapshot,metric,close-60000,'intrabar',load,end,signal,'买入');
    expect(entryReading).toMatchObject({value:0,at:close-step});
    const exit=await findQualityIntrabarExit({...options,rule});
    expect(exit.trigger).toMatchObject({at:close,reading:2,barOpenTime:close-step});
    const add=await findQualityAdditionTrigger({...options,candidates:[{plan,scale:1,label:'名次变化',...rule}]});
    expect(add).toMatchObject({at:close,reading:2,price:12});
    const mirror=await findQualityIntrabarExit({...options,conditions:[{plan,scale:1,eventIndex:0,rule}],
      holding:{entry:10,peak:12,minimum:10,dynamic:0},
      vetoes:[{id:'dd',label:'回撤',direction:'>=',threshold:10,kind:'static-drawdown',enabled:true}],
      mirror:{enabled:true,gainPct:0,sellPct:0,mode:EVENT_MIRROR_MODE,
        event:{match:'any',stop:'static',feePct:0.05,indicators:[{snapshot,label:'名次变化',rule}]}}});
    expect(mirror.mirrorFill).toMatchObject({at:close,price:12});
  });
  it('捕捞只选一币时排名仍按完整市场计算，组合约束使用同一时刻名次和总数',async()=>{
    const {adapter,reads}=runtime();
    const candles=adapter.candles;
    adapter.candles=async(...args)=>(await candles(...args)).slice(0,-1);
    const scanner=new FishScanner(async()=>new Response(JSON.stringify({serverTime:end})),undefined,undefined,{binance:adapter});
    const hits:TradeSignal[]=[];
    await scanner.scan({signal,feature:def,algorithm:{statistic:'STRENGTH_CHANGE',threshold:1,direction:'>',
      constraints:[{id:'all',text:'STRENGTH_TOTAL > 2',enabled:true}]},
      anchorMs:close+60000,targetMarkets:new Set(['binance|crypto|AAAUSDT']),onProgress:()=>{},onSignal:s=>hits.push(s)});
    expect(reads).toContain('CCC');
    expect(hits.map(s=>s.timeMs)).toEqual([close]);
  });
});

it('版本只随新指标启用，改动窗口后不能冒充已冻结卖出和镜像',()=>{
  const choice=STRENGTH_ID+':STRENGTH_CHANGE';
  const a=makeQualitySellPlan(choice,'<',0,[def]);
  const b=makeQualitySellPlan(choice,'<',0,[makeStrengthDefinition({...readStrength(def)!,compareHours:5})]);
  const label=qualityPlanVersions(a).find(v=>v.key==='cumulative-strength');
  expect(label?.version).toContain(STRENGTH_ID);
  expect(label?.version).not.toBe(qualityPlanVersions(b).find(v=>v.key==='cumulative-strength')?.version);
  const frozen=freezeSavedPlans(undefined,[a])[0];
  expect(planVersionChanges(JSON.parse(JSON.stringify(frozen)))).toHaveLength(0);
  expect(planVersionChanges({...frozen,snapshot:b.snapshot})).not.toHaveLength(0);
  const old=makeQualitySellPlan('test-value:VALUE','<',1,[readStrength(def)!.source]);
  expect(qualityPlanVersions(old).some(v=>v.key==='cumulative-strength')).toBe(false);
  expect(qualityPlanVersions({...old,mirrorTakeProfit:{enabled:true,mode:EVENT_MIRROR_MODE,gainPct:0,sellPct:0,
    event:{match:'any',stop:'static',feePct:0.05,indicators:[{snapshot:a.snapshot,label:a.label,rule:a.rule!}]}}})
    .find(v=>v.key==='cumulative-strength')).toEqual(label);
});

it('排名组合同时检查百分位、绝对名次和升幅，复原扫描仍遵守附加条件',async()=>{
  const {load}=runtime();
  for(const min of [3,2]){
    const feature=makeStrengthDefinition({...readStrength(def)!,ranking:{
      percentile:{enabled:true,value:'95'},rank:{enabled:true,value:'1'},change:{enabled:true,value:String(min)}}});
    const plan=compileFishProgram(feature,{statistic:'STRENGTH_PERCENTILE',direction:'>',threshold:95,range:{min:95},constraints:[]});
    const sample=bars(plan.N).map((b,i)=>({...b,strengthRank:{key:plan.strength!.key,total:100,
      rank:i===plan.N-1?1:3,percentile:i===plan.N-1?100:98,value:12}}));
    expect(evaluateFishProgram(sample,plan).condition.at(-1)).toBe(min===2?1:0);
    sample[plan.N-4].strengthRank.key='missing';
    expect(evaluateFishProgram(sample,plan).condition.at(-1)).toBeNaN();
    const result=await collectFishReconstruction({plans:[plan],signals:[{...row,timeMs:close-step},{...row,timeMs:close}],
      signal,onProgress:()=>{}},load);
    expect(result.algorithms[0].perSignal.at(-1)?.current?.active).toBe(min===2);
  }
});

it('连续两次信号复原各自截断，不能回落为默认积分或跳过预热',async()=>{
  const {load}=runtime();
  const change=compile('STRENGTH_CHANGE');
  const result=await collectFishReconstruction({plans:[change],signals:[{...row,timeMs:close-step},{...row,timeMs:close}],
    signal,onProgress:()=>{}},load);
  expect(result.algorithms[0].statistic).toBe('STRENGTH_CHANGE');
  expect(result.algorithms[0].perSignal.map(s=>s.reading)).toEqual([0,2]);
});

it('只有当前名单时仅当根名次可用，不能凭空判定穿越或排名上升',async()=>{
  const {adapter,load}=runtime();
  const rank=compileFishProgram(def,{statistic:'STRENGTH_RANK',direction:'<',threshold:2,constraints:[]});
  adapter.strengthHistory=async()=>[{at:close,markets:markets.slice(0,3)}];
  const sample=await load(row,close-rank.N*step,close,rank,signal);
  const v=evaluateFishProgram(sample,rank);
  expect(v.value.at(-1)).toBe(1);
  expect(v.value.at(-2)).toBeNaN();
  expect(classifyFishProgram(row.symbol,sample,v,close,rank).outcome).toBe('unknown');
  expect(evaluateFishProgram(sample,compile('STRENGTH_CHANGE')).average.at(-1)).toBeNaN();
});

it('同批多个标的和读数共享排名，不跨交易所，限制并发',async()=>{
  const {adapter,reads,load}=runtime();
  const before=adapter.candles;
  let pending=0,max=0;
  adapter.candles=async(...args)=>{
    max=Math.max(max,++pending);
    try{return await before(...args);}finally{pending--;}
  };
  const rank=compile('STRENGTH_RANK'),total=compile('STRENGTH_TOTAL');
  const a=await load(row,close-rank.N*step,close,rank,signal);
  const b=await load({...row,symbol:'BBBUSDT'},close-rank.N*step,close,total,signal);
  expect(reads.filter(x=>x==='CCC')).toHaveLength(1);
  expect(max).toBeLessThanOrEqual(4);
  expect(evaluateFishProgram(a,rank).average.at(-1)).toBe(1);
  expect(evaluateFishProgram(b,total).average.at(-1)).toBe(3);
  const okx:FishDataAdapter={...adapter,exchange:'okx',strengthHistory:async()=>[{at:0,markets:markets.slice(0,1)}]};
  const multi=createFishReconstructionLoader(new Map([['binance',adapter],['okx',okx]]),async()=>end);
  const [same,other]=await Promise.all([multi(row,close-rank.N*step,close,total,signal),
    multi({...row,exchange:'okx'},close-rank.N*step,close,total,signal)]);
  expect([same,other].map(v=>evaluateFishProgram(v,total).average.at(-1))).toEqual([3,1]);
});

it('原值、AVG 与 AVG2 逐一使用真实的带方向双因素 ADX 公式，比较完整收盘读数',()=>{
  const inputs=bars(3000).map((b,i)=>{
    const value=15+Math.sin(i/20)+Math.sin(i/3)/3;
    return {...b,high:value+0.3,low:value-0.3,open:value-0.1,close:value,
      volume:50+Math.cos(i/10),quoteVolume:value*(50+Math.cos(i/10))};
  });
  const results=new Set<number>();
  for(const metric of ['DIRECTIONAL_TWO_ADX','avg_DIRECTIONAL_TWO_ADX','avg_DIRECTIONAL_TWO_ADX_2']){
    const s=readStrength(strengthDefinition)!;
    const plan=compile('STRENGTH',makeStrengthDefinition({...s,hours:1,metric}));
    const reference=compile(metric,s.source);
    const scores=evaluateFishProgram(inputs,reference).average;
    const expected=scores.slice(-12).reduce((sum,v)=>sum+v,0)/12;
    const actual=evaluateFishProgram(inputs,plan).average.at(-1)!;
    expect(actual).toBeCloseTo(expected,10);
    results.add(actual);
  }
  expect(results.size).toBe(3);
});

it('同一信号的原版和自制正负比排名分别加载可用市场，不串用净累积或另一来源的名次',async()=>{
  const {load,adapter}=runtime();
  adapter.candles=async(m,cut,_signal,q)=>Array.from({length:q!.count},(_,i)=>{
    const t=cut-(q!.count-i)*step;
    const n=markets.findIndex(peer=>peer.symbol===m.symbol);
    const c=100+Math.sin(t/step/7+n)*8;
    return {...bars(1,c)[0],openTime:t,high:c+1,low:c-1,volume:15+Math.sin(t/step+n)};
  });
  const plans=[DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF].map(source=>
    compile('STRENGTH_PERCENTILE',makeStrengthDefinition({...readStrength(def)!,source,metric:source.chartCore!,mode:'positiveRatio',hours:12})));
  for(const [i,plan] of plans.entries()){
    const data=await load(row,end-plan.warm*step,end,plan,signal);
    const percentile=evaluateFishProgram(data,plan).average.at(-1)!;
    expect(percentile).toBeGreaterThan(0);
    expect(percentile).toBeLessThanOrEqual(100);
    expect(evaluateFishProgram(data,plans[1-i]).average.at(-1)).toBeNaN();
  }
});
