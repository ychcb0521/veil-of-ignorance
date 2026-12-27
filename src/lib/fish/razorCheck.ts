import type { FishProgram } from './algorithm';
import type { FishMarket,FishExchange } from './exchanges';
import type { FishReconstructionLoader } from './reconstruction';
import { createCaptureExclusionCheck,type CaptureWindow } from './captureExclusionCheck';
import { validateCaptureExclusions } from './captureExclusions';
import { captureSymbolAllowed } from './captureBlacklist';
import { CandidateHistory } from './captureFlowCheck';
import { FLOW_BARS,FLOW_STEP,flowPlan,captureFlowReadings } from './turingFlow';
import { findFishDownwardWick,fishWickWindowBars } from './downwardWick';
import {signedAdx} from '../signedAdx';
import {signedAdxAtrReturn} from '../signedAdxAtrReturn';
import {adxRazorScores} from './adxRazorScores';
import {hourlyAdxRaw,HOUR_MS,HOURLY_ADX_BARS} from './hourlyAdxRazor';
import {signalAtrPct} from './signalAtrPct';
import {momentumSeries} from '../directionalTwoAdx';
import { MEMORY5,ATR5_HIGH,ATR5,ATR15,HOURLY_BELOW_GATE,HOURLY_ADX_GATE,LONG_UPPER_GATE,DECAY_GATE,isFallingKind,isRangeKind,isStudyKind,ADX_ATR_RAZOR,ADX_RAZOR,gateLabels,isMinuteGate,isWindowMddGate,rejects,validateGate } from './razorLimits';
import { STAR_BARS, STAR_MINUTE, minuteGateReader, rejectsStar } from './starRazor';
import { FishError,fishTurnoverCheck,validateFishBars } from './shared';

// 两个相邻的 30 分钟窗口，12 个五分钟收益率共用边界收盘价。
export function volatilityDecay(bars:Awaited<ReturnType<FishReconstructionLoader>>) {
  const logs=bars.map(b=>{
    if(!Number.isFinite(b.close)||b.close<=0)throw new FishError('价格波动衰退缺少有效收盘价','readings');
    return Math.log(b.close);
  });
  const returns=logs.slice(1).map((log,i)=>100*(log-logs[i]));
  function deviation(values:number[]) {
    const mean=values.reduce((sum,x)=>sum+x,0)/values.length;
    return Math.sqrt(values.reduce((sum,x)=>sum+(x-mean)**2,0)/values.length);
  }
  const prior=deviation(returns.slice(0,6));
  return prior>0?deviation(returns.slice(6))/prior:null;
}

// 信号前六根完整 5m。前段振幅或区间为零时该比值无定义，沿用回放的放行规则。
export function shortRangeScores(bars:Awaited<ReturnType<FishReconstructionLoader>>){
  let prior=0,recent=0,high=-Infinity,low=Infinity;
  for(const [i,b] of bars.entries()){
    if(![b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)
      || b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close))
      throw new FishError('短期剃刀 5 分钟价格异常','readings');
    const amplitude=(b.high-b.low)/b.open;
    if(i<3)prior+=amplitude;
    else recent+=amplitude;
    high=Math.max(high,b.high);
    low=Math.min(low,b.low);
  }
  let streak=0;
  for(let i=bars.length-1;i>0&&bars[i].close<bars[i-1].close;i--)streak++;
  return {
    'upper-third-streak-5m-v1':high>low && bars[5].close>=low+(high-low)*2/3 ? streak : null,
    'falling-streak-5m-v1':streak,
    'amplitude-ratio-15m-v1':prior?recent/prior:null,
    'price-position-30m-v1':high>low?(bars[5].close-low)/(high-low)*100:null,
  };
}

export function routeCrowd(settings:{algorithm?:FishProgram['settings'];algorithms?:{algorithm:FishProgram['settings']}[]}) {
  const active=(s?:FishProgram['settings'])=>s?.razor?.gates?.some(g=>g.enabled&&g.kind==='crowd');
  return active(settings.algorithm)||settings.algorithms?.some(a=>active(a.algorithm));
}

export function createRazorCheck(plan:FishProgram,load:FishReconstructionLoader,signal:AbortSignal,history?:CandidateHistory,lookback=24) {
  const razor=plan.settings.razor;
  if(!razor) return;
  const gates=razor.gates?.filter(g=>g.enabled)??[];
  const indicators=razor.rules.some(r=>r.enabled)
    ? createCaptureExclusionCheck(validateCaptureExclusions(razor.rules),load,signal,razor.bands) : undefined;
  if(!gates.length&&!indicators) return;
  // 按本方案启用的分钟条件只申请一次最长窗口，仍按原顺序逐条判断。
  const rangeCount=gates.some(g=>g.kind===LONG_UPPER_GATE)?30:gates.some(g=>g.kind===DECAY_GATE)?13:6;
  const minuteCount=gates.filter(isMinuteGate).reduce((count,g)=>{
    if(!isWindowMddGate(g))return STAR_BARS;
    validateGate(g);
    return Math.max(count,g.window*60);
  },0);
  const crowds=gates.map((g,i)=>g.kind==='crowd'?(history??new CandidateHistory()).branch(JSON.stringify([plan.algorithmKey,i])):undefined);
  return async (exchange:FishExchange, market:FishMarket, anchor:number, hit:number, indicatorTime:number, window?:CaptureWindow)=>{
    const source={exchange,symbol:market.symbol,market:market.market,base:market.base,underlying:market.underlying};
    const row={...source,timeMs:anchor,id:'razor:'+market.symbol,timeLabel:'',fallbackZone:''};
    // Count raw observations once per route, independently of the order of the vetoes.
    const counts=gates.map((g,i)=>g.kind==='crowd'?crowds[i]?.observe(source,hit,g.window,anchor,lookback):undefined);
    let flow:ReturnType<typeof captureFlowReadings>;
    let adxBars:Awaited<ReturnType<typeof load>>|undefined;
    let atrRows:Awaited<ReturnType<typeof load>>|undefined;
    let hourly:number|undefined;
    let study:ReturnType<typeof adxRazorScores>|undefined;
    let rangeBars:Awaited<ReturnType<typeof load>>|undefined;
    let decay:number|null|undefined;
    let ranges:ReturnType<typeof shortRangeScores>|undefined;
    const scores=new Map<string,number>();
    let readMinute:ReturnType<typeof minuteGateReader>|undefined;
    const five=Math.floor(anchor/FLOW_STEP)*FLOW_STEP;
    // Reuse the exact closed core window for turnover. Wick uses fixed 5m bars.
    const price=flowPlan();
    const fetchBars=async(cut:number,count:number,step:number,amounts:boolean)=>{
      const from=cut-count*step;
      if(window?.step===step&&cut<=window.cut&&from>=window.cut-window.count*step){
        const bars=(await window.bars).filter(b=>b.openTime>=from&&b.openTime<cut);
        if(bars.length===count && (!amounts||bars.every(b=>Number.isFinite(b.quoteVolume)))) return bars;
      }
      return load(row,from,cut,{...price,N:count,step,def:amounts?plan.def:price.def,usesTaker:false,
        compiled:{...price.compiled,usesAmounts:amounts}},signal);
    };
    for(const [i,g] of gates.entries()){
      if(signal.aborted)throw new DOMException('捕捞已取消','AbortError');
      if(g.kind===MEMORY5||g.kind===ATR5_HIGH||g.kind===ATR5||g.kind===ATR15){
        validateGate(g);
        const step=300000,cut=Math.floor(hit/step)*step;
        const count=gates.some(x=>x.kind===ATR15)?1500+(cut/step)%3:500;
        atrRows??=await load({...row,timeMs:hit},cut-count*step,cut,{
          ...price,atrPctWarmup:true,step,N:count,def:{...price.def,interval:'5m'},
          usesTaker:false,compiled:{...price.compiled,usesAmounts:false},
        },signal);
        if(signal.aborted)throw new DOMException('捕捞已取消','AbortError');
        if(g.kind===MEMORY5){
          const bars=atrRows.filter(b=>b.openTime<cut).slice(-500);
          const times=bars.map(b=>b.openTime);
          if(!times.length||times.some((t,i)=>t!==cut-(bars.length-i)*step))
            throw new FishError(gateLabels[g.kind]+' 已收盘行情不连续','history');
          const value=momentumSeries(8,bars.map(b=>b.high),bars.map(b=>b.low),bars.map(b=>b.close),
            bars.map(b=>b.volume),14,3,times,step,1.5,0.7,1,7).at(-1);
          if(value==null||!Number.isFinite(value))throw new FishError(gateLabels[g.kind]+' 缺少有效读数','history');
          if(value<g.upperExclusive)return gateLabels[g.kind]+' · '+value+' < '+g.upperExclusive;
          continue;
        }
        const pct=signalAtrPct(atrRows,hit,g.kind===ATR15?3:1);
        if(pct===null)throw new FishError(gateLabels[g.kind]+' 缺少已收盘行情','history');
        if(g.kind===ATR5_HIGH){
          if(pct>g.lowerExclusive)return gateLabels[g.kind]+' · '+pct+'% > '+g.lowerExclusive+'%';
        } else if(pct<g.upperExclusive)return gateLabels[g.kind]+' · '+pct+'% < '+g.upperExclusive+'%';
      } else if(g.kind===HOURLY_ADX_GATE||g.kind===HOURLY_BELOW_GATE){
        validateGate(g);
        if(hourly===undefined){
          const cut=Math.floor(hit/HOUR_MS)*HOUR_MS;
          const bars=await load({...row,timeMs:hit},cut-HOURLY_ADX_BARS*HOUR_MS,cut,{
            ...price,hourlyAdxWarmup:true,step:HOUR_MS,N:HOURLY_ADX_BARS,def:{...price.def,interval:'1h'},
            usesTaker:false,compiled:{...price.compiled,usesAmounts:false},
          },signal);
          if(signal.aborted)throw new DOMException('捕捞已取消','AbortError');
          const value=hourlyAdxRaw(bars,hit);
          if(value===null)throw new FishError('1 小时原版 ADX 原值尚未预热','history');
          hourly=value;
        }
        if(g.kind===HOURLY_BELOW_GATE){
          if(hourly<g.upperExclusive)return gateLabels[g.kind]+' · '+hourly+' < '+g.upperExclusive;
        } else if(hourly>=g.lower && hourly<g.upperExclusive)
          return gateLabels[g.kind]+' · '+g.lower+' ≤ '+hourly+' < '+g.upperExclusive;
      } else if('limit' in g && isRangeKind(g.kind)){
        validateGate(g);
        const cut=Math.floor(hit/FLOW_STEP)*FLOW_STEP;
        if(!rangeBars){
          rangeBars=adxBars?.slice(-rangeCount)??await fetchBars(cut,rangeCount,FLOW_STEP,false);
          validateFishBars(rangeBars,cut,rangeCount,FLOW_STEP);
        }
        let score:number|null;
        if(g.kind===DECAY_GATE){
          if(decay===undefined)decay=volatilityDecay(rangeBars.slice(-13));
          score=decay;
        }else{
          ranges??=shortRangeScores(rangeBars.slice(-6));
          if(g.kind===LONG_UPPER_GATE){
            let high=-Infinity,low=Infinity;
            for(const b of rangeBars){
              if(!Number.isFinite(b.high)||!Number.isFinite(b.low)||b.low<=0||b.high<b.low)
                throw new FishError('150 分钟区间高低价异常','readings');
              high=Math.max(high,b.high);
              low=Math.min(low,b.low);
            }
            score=high>low && rangeBars.at(-1)!.close>=low+(high-low)*2/3
              ? ranges['falling-streak-5m-v1'] : null;
          }else score=ranges[g.kind];
        }
        if(score!==null&&rejects(g.limit,score)){
          if(isFallingKind(g.kind))return gateLabels[g.kind]+' · 最近至少 '+score+' 次 ≥ '+g.limit.lower+' 次';
          const limit='upper' in g.limit
            ? (g.limit.mode==='inside'?'区间内':'区间外')+' ['+g.limit.lower+', '+g.limit.upper+']'
            : g.limit.mode+' '+g.limit.lower;
          return gateLabels[g.kind]+' · '+score+' '+limit+(g.kind==='price-position-30m-v1'?'%':'');
        }
      } else if('limit' in g && isStudyKind(g.kind)){
        validateGate(g);
        if(!study){
          const cut=Math.floor(hit/STAR_MINUTE)*STAR_MINUTE,count=2880;
          const bars=await load({...row,timeMs:hit},cut-count*STAR_MINUTE,cut,{
            ...price,step:STAR_MINUTE,N:count,def:{...price.def,interval:'1m'},
            usesTaker:false,compiled:{...price.compiled,usesAmounts:false},
          },signal);
          validateFishBars(bars,cut,count,STAR_MINUTE);
          if(bars.some(b=>![b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(b.volume)||b.volume<0))
            throw new FishError('ADX 剃刀分钟行情不完整','readings');
          study=adxRazorScores(bars);
        }
        const score=study[g.kind];
        if(score!=null&&Number.isFinite(score)&&rejects(g.limit,score))
          return gateLabels[g.kind]+' · '+score+' '+g.limit.mode+' '+g.limit.lower;
      } else if(g.kind===ADX_RAZOR||g.kind===ADX_ATR_RAZOR){
        validateGate(g);
        const label=gateLabels[g.kind];
        let score=scores.get(g.kind);
        if(score===undefined){
          if(!adxBars){
            // Both formulas use the same closed 5m window, never each other's score.
            const count=628, cut=Math.floor(hit/FLOW_STEP)*FLOW_STEP;
            adxBars=await fetchBars(cut,count,FLOW_STEP,false);
            validateFishBars(adxBars,cut,count,FLOW_STEP);
            if(adxBars.some(b=>![b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)))
              throw new FishError(label+' · 缺少完整的 5 分钟价格','readings');
          }
          const calculate=g.kind===ADX_ATR_RAZOR?signedAdxAtrReturn:signedAdx;
          score=calculate(adxBars.map(b=>b.high),adxBars.map(b=>b.low),adxBars.map(b=>b.close),14,10).at(-1);
          if(score===undefined||!Number.isFinite(score))throw new FishError(label+'读数不完整','readings');
          scores.set(g.kind,score);
        }
        if(score<g.limit.lower)return label+' · '+score+' < '+g.limit.lower;
      } else if(isMinuteGate(g)){
        if(!readMinute){
          const cut=Math.floor(hit/STAR_MINUTE)*STAR_MINUTE;
          const minuteBars=window?.step===STAR_MINUTE&&window.cut===cut&&window.count>=minuteCount
            ?(await window.bars).slice(-minuteCount)
            :await load({...row,timeMs:hit},cut-minuteCount*STAR_MINUTE,cut,{
              ...price,step:STAR_MINUTE,N:minuteCount,def:{...price.def,interval:'1m'},
              usesTaker:false,compiled:{...price.compiled,usesAmounts:false},
            },signal);
          if(signal.aborted)throw new DOMException('捕捞已取消','AbortError');
          readMinute=minuteGateReader(minuteBars,cut,minuteCount);
        }
        const value=readMinute(g);
        const label=isWindowMddGate(g)?g.window+' 小时最大回撤':gateLabels[g.kind];
        if(rejectsStar(g.limit,value))return label+' · '+value+'%';
      } else if(g.kind==='blacklist'){
        if(!captureSymbolAllowed(source,g.bases))return '币种黑名单';
      } else if(g.kind==='crowd'){
        if(rejects(g.limit,counts[i]!))return '市场拥挤度 · 其他候选 '+counts[i]+' 币';
      } else if(g.kind==='turnover'){
        const count=Math.ceil(g.window*3600000/plan.step);
        // 证据角色可能由另一周期的卡完成补齐，只用当前周期已经收盘的成交额。
        const signalCut=plan.settings.trendEvidence?Math.floor(hit/plan.step)*plan.step:hit;
        for(const at of new Set([Math.floor(anchor/plan.step)*plan.step,signalCut])){
          const bars=await fetchBars(at,count,plan.step,true);
          const value=fishTurnoverCheck(bars,at,plan.step,[{hours:g.window,min:0}])?.[0]?.value;
          if(value==null)throw new FishError('成交额读数不完整','readings');
          if(rejects(g.limit,value))return g.window+' 小时成交额 · '+value+' USDT';
        }
      } else if(g.kind==='wick'){
        const bars=await fetchBars(five,fishWickWindowBars(g.window)+15,FLOW_STEP,false);
        const found=findFishDownwardWick(bars,five,{enabled:true,hours:g.window,atrMultiple:1},
          (drop,atr)=>atr>0?rejects(g.limit,drop/atr):drop>0&&rejects(g.limit,Number.MAX_VALUE));
        if(found)return '向下插针 · '+g.window+' 小时';
      } else {
        const cut=Math.floor(hit/FLOW_STEP)*FLOW_STEP;
        if(!flow){
          const bars=await load({...row,timeMs:hit},cut-FLOW_BARS*FLOW_STEP,cut,price,signal);
          flow=captureFlowReadings(bars,cut,'protect',true);
        }
        const weak=g.kind==='short'?flow?.short?.weak:g.kind==='joint'?flow?.reject:flow?.trend?.weak;
        if(weak==null)throw new FishError(gateLabels[g.kind]+' 读数不完整','readings');
        if(weak)return gateLabels[g.kind]+' 偏弱';
      }
    }
    return indicators?.(exchange,market,indicatorTime,window,anchor-lookback*3600000);
  };
}
