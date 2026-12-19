import type { FishProgram } from './algorithm';
import type { FishMarket,FishExchange } from './exchanges';
import type { FishReconstructionLoader } from './reconstruction';
import { createCaptureExclusionCheck,type CaptureWindow } from './captureExclusionCheck';
import { validateCaptureExclusions } from './captureExclusions';
import { captureSymbolAllowed } from './captureBlacklist';
import { CandidateHistory } from './captureFlowCheck';
import { FLOW_BARS,FLOW_STEP,flowPlan,captureFlowReadings } from './turingFlow';
import { findFishDownwardWick,fishWickWindowBars } from './downwardWick';
import { gateLabels,isStarGate,rejects } from './razorLimits';
import { STAR_BARS, STAR_MINUTE, starReadings, rejectsStar } from './starRazor';
import { FishError,fishTurnoverCheck } from './shared';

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
  const crowds=gates.map((g,i)=>g.kind==='crowd'?(history??new CandidateHistory()).branch(JSON.stringify([plan.algorithmKey,i])):undefined);
  return async (exchange:FishExchange, market:FishMarket, anchor:number, hit:number, indicatorTime:number, window?:CaptureWindow)=>{
    const source={exchange,symbol:market.symbol,market:market.market,base:market.base,underlying:market.underlying};
    const row={...source,timeMs:anchor,id:'razor:'+market.symbol,timeLabel:'',fallbackZone:''};
    // Count raw observations once per route, independently of the order of the vetoes.
    const counts=gates.map((g,i)=>g.kind==='crowd'?crowds[i]?.observe(source,hit,g.window,anchor,lookback):undefined);
    let flow:ReturnType<typeof captureFlowReadings>;
    let star:ReturnType<typeof starReadings>|undefined;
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
      if(isStarGate(g)){
        if(!star){
          const cut=Math.floor(hit/STAR_MINUTE)*STAR_MINUTE;
          const bars=window?.step===STAR_MINUTE&&window.cut===cut&&window.count>=STAR_BARS
            ?(await window.bars).slice(-STAR_BARS)
            :await load({...row,timeMs:hit},cut-STAR_BARS*STAR_MINUTE,cut,{
              ...price,step:STAR_MINUTE,N:STAR_BARS,def:{...price.def,interval:'1m'},
              usesTaker:false,compiled:{...price.compiled,usesAmounts:false},
            },signal);
          if(signal.aborted)throw new DOMException('捕捞已取消','AbortError');
          star=starReadings(bars,cut);
        }
        const value=star[g.kind];
        if(rejectsStar(g.limit,value))return gateLabels[g.kind]+' · '+value+'%';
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
