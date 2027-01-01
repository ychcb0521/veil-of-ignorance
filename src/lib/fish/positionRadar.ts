import {cachedRank} from './radarCache';
import {fishCardPlans} from './scanPlan';
import {fishFeatureDefinitions} from './features';
import {mergeFeatureDefs} from '../deepDig/features';
import {compileFishProgram,evaluateFishProgram,type FishProgram} from './algorithm';
import {withinCaptureLimit} from './thresholdRange';
import {appendSignalIntrabar} from './signalIntrabar';
import type {DoubleVeto} from './paperDoubleVeto';
import type {FishReconstructionLoader} from './reconstruction';
import {flowPlan} from './turingFlow';
import {shortRangeScores,volatilityDecay} from './razorCheck';
import {findFishDownwardWick,fishWickWindowBars} from './downwardWick';
import {captureSymbolAllowed} from './captureBlacklist';
import {adxRazorScores} from './adxRazorScores';
import {hourlyAdxRaw,HOURLY_ADX_BARS} from './hourlyAdxRazor';
import {gateLabels,isRangeKind,isStudyKind,DECAY_GATE,LONG_UPPER_GATE,HOURLY_BELOW_GATE,rejects} from './razorLimits';
import {validateFishBars,fishTurnoverCheck} from './shared';

export const tick=300000;
const floor=(n:number,s:number)=>Math.floor(n/s)*s;
export function points(x:number,b:number,up=true,percentile=false){
  const diff=(x-b)*(up?1:-1);
  const score=percentile?80+4*diff:b<0?80+diff/1.2:b===0?80+diff:
    up&&x>b?100-20*b/x:80+80*diff/b;
  return Math.max(0,Math.min(100,score));
}
type Item={name:string;value?:number|string;limit?:string;score?:number;pass?:boolean;issue?:string};
export function mean(scores:(number|undefined)[]){
  return scores.length&&scores.every(Number.isFinite)?scores.reduce<number>((n,v)=>n+v!,0)/scores.length:undefined;
}
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
type Bars=Awaited<ReturnType<FishReconstructionLoader>>;
type Frame={at:number;groups:Item[][];axes:(number|undefined)[];total?:number;price?:number};
export async function radarHistory(profile:DoubleVeto['capture'],symbol:string,end:number,load:FishReconstructionLoader,signal:AbortSignal,preview?:(frames:Frame[],status:string)=>void):Promise<Frame[]>{
  const {plans,error}=fishCardPlans(profile.cards,fishFeatureDefinitions(mergeFeatureDefs([])),profile.razors,profile.roles);
  if(error||!plans.length)throw Error(error||'未启用趋势条件');
  const row={symbol,base:symbol.replace(/USDT$/,''),exchange:'binance' as const,timeMs:end,id:'radar:'+symbol,timeLabel:'',fallbackZone:''};
  const frames=Array.from({length:49},(_,i)=>({at:end-(48-i)*tick,groups:[[],[],[]] as Item[][]}));
  const start=frames[0].at;
  const seen=new Set<string>();
  const jobs:{p:FishProgram;axis:number;partial?:boolean}[]=plans.map(p=>({p,axis:0}));
  const razors=new Map<string,NonNullable<FishProgram['settings']['razor']>>();
  for(const p of plans){
    const {trendEvidence:e,razor:r}=p.settings;
    if(r)razors.set(r.fingerprint,r);
    if(!e||seen.has(e.fingerprint))continue;
    seen.add(e.fingerprint);
    for(const x of e.algorithms)jobs.push({p:compileFishProgram(x.feature,x.algorithm,'evidence'),axis:1,partial:!!x.intrabar});
  }
  const gates=[...razors.values()].flatMap(r=>r.gates?.filter(g=>g.enabled)??[]);
  const price=flowPlan();
  async function prices(step:number,count:number,interval:'1m'|'5m'|'1h'){
    if(!count)return [];
    const from=floor(start,step)-count*step,cut=floor(end,step);
    try{return await load(row,from,cut,{...price,N:(cut-from)/step,step,hourlyAdxWarmup:interval==='1h'?true:undefined,def:{...price.def,interval},usesTaker:false,
      compiled:{...price.compiled,usesAmounts:step===tick}},signal);}
    catch(e){if(signal.aborted)throw new DOMException('已取消','AbortError');return [];}
  }
  const five=await prices(tick,Math.max(30,...gates.map(g=>g.kind==='turnover'?g.window*12:g.kind==='wick'?fishWickWindowBars(g.window)+15:0)),'5m');
  preview?.(snapshot(),'读取趋势及辅助指标…');
  const minute=await prices(60000,gates.some(g=>isStudyKind(g.kind))?2880:jobs.some(j=>j.partial)?15:0,'1m');
  const hour=await prices(3600000,gates.some(g=>g.kind===HOURLY_BELOW_GATE)?HOURLY_ADX_BARS:0,'1h');
  function snapshot(complete=false):Frame[]{
    return frames.map(({at,groups})=>{
      const axes=groups.map((items,i)=>i<2&&items.length!==jobs.filter(j=>j.axis===i).length?undefined:mean(items.map(x=>x.score)));
      return {at,groups:groups.map(items=>items.slice()),axes,total:complete?mean(axes):undefined,price:five.find(b=>b.openTime===at-tick)?.close};
    });
  }
  const ranked=jobs.filter(j=>j.p.strength?.ranked);
  async function calculate({p,axis,partial}:typeof jobs[number],cacheOnly=false){

    if(signal.aborted)throw new DOMException('已取消','AbortError');
    const s=p.settings,lo=s.range?.min,hi=s.range?.max;
    const limit=s.range?[lo!=null?'≥ '+lo:'',hi!=null?'≤ '+hi:''].filter(Boolean).join(' 且 '):s.direction+' '+s.threshold;
    const name=[p.def.name,p.def.interval,p.strength&&p.strength.hours+'h',s.statistic==='结果'?'':s.statistic,partial?'盘中':''].filter(Boolean).join(' · ');
    let bars:Bars=[],issue='';
    const covered=p.strength?.ranked&&!partial&&!p.strength.market&&!p.phase&&
      frames.every(({at})=>cachedRank(symbol,p.algorithmKey,floor(at,p.step))!=null);
    if(!cacheOnly&&!covered)try{bars=await load(row,floor(start,p.step)-p.warm*p.step,floor(end,p.step),p,signal);}
    catch(e){if(signal.aborted)throw new DOMException('已取消','AbortError');issue=message(e);}
    for(const {at,groups} of frames){
      const item:Item={name,limit};groups[axis].push(item);
      try{
        const cut=floor(at,p.step);
        const cached=p.strength?.ranked&&!partial&&!p.strength.market&&!p.phase?cachedRank(symbol,p.algorithmKey,cut):undefined;
        let raw=cached;
        if(raw==null){
          if(cacheOnly)throw Error('等待同期排名');
          if(issue)throw Error(issue);
          let window:Bars=bars.filter(b=>b.openTime>=cut-p.warm*p.step&&b.openTime<cut);
          validateFishBars(window,cut,p.warm,p.step);
          if(partial)window=await appendSignalIntrabar(window,{...row,timeMs:at},p,async()=>minute.filter(b=>b.openTime>=cut&&b.openTime<at),signal);
          raw=evaluateFishProgram(window,p).average.at(-1)!;
        }
        if(!Number.isFinite(raw))throw Error('暂无完整读数或同期排名');
        const x=raw*p.scale;
        item.value=x;item.pass=withinCaptureLimit(raw,s,p.scale);
        item.score=s.range?Math.min(lo==null?100:points(x,lo,true,p.statisticName==='STRENGTH_PERCENTILE'),hi==null?100:points(x,hi,false)):
          points(x,s.threshold,s.direction==='>',p.statisticName==='STRENGTH_PERCENTILE');
      }catch(e){item.issue=message(e);}
    }
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  for(const job of jobs.filter(j=>!j.p.strength?.ranked)){
    await calculate(job);
    preview?.(snapshot(),'读取剩余指标…');
  }
  await Promise.all(frames.map(async({at,groups},i)=>{
    await new Promise(resolve=>setTimeout(resolve,i*12));
    if(signal.aborted)throw new DOMException('已取消','AbortError');
    function sample(data:Bars,n:number,step=tick){
      const a=data.filter(b=>b.openTime>=at-n*step&&b.openTime<at);
      validateFishBars(a,at,n,step);return a;
    }
    let study:ReturnType<typeof adxRazorScores>|undefined;
    for(const g of gates){
      const k=g.kind;
      const item:Item={name:(g.kind==='wick'||g.kind==='turnover'?g.window+'h · ':'')+gateLabels[k]};
      groups[2].push(item);
      try{
        if(g.kind==='blacklist'){
          const pass=captureSymbolAllowed(row,g.bases);
          Object.assign(item,{value:pass?'通过':'命中',pass,score:pass?100:0,limit:'不在名单'});continue;
        }
        const l=g.kind===HOURLY_BELOW_GATE?{mode:'<' as const,lower:g.upperExclusive}:'limit' in g?g.limit:null;
        if(!l||'upper' in l)throw Error('此条件暂不支持评分');
        const up=l.mode.startsWith('<');
        item.limit=({'<':'≥','<=':'>','>':'≤','>=':'<'})[l.mode]+' '+l.lower;
        let v:number|null|undefined;
        if(isStudyKind(k)){
          study??=adxRazorScores(sample(minute,2880,60000));v=study[k];
        }else if(k===HOURLY_BELOW_GATE)v=hourlyAdxRaw(hour,at);
        else if(g.kind==='turnover'&&plans[0].step===tick)
          v=fishTurnoverCheck(sample(five,g.window*12),at,tick,[{hours:g.window,min:0}])?.[0]?.value;
        else if(g.kind==='wick'){
          let peak=0;
          findFishDownwardWick(sample(five,fishWickWindowBars(g.window)+15),at,{enabled:true,hours:g.window,atrMultiple:1},
            (drop,atr)=>{peak=Math.max(peak,atr?drop/atr:drop?Infinity:0);return false;});
          v=peak;
        }else if(isRangeKind(k)){
          if(k===DECAY_GATE)v=volatilityDecay(sample(five,13));
          else {
            const a=shortRangeScores(sample(five,6));
            if(k===LONG_UPPER_GATE){
              const b=sample(five,30),high=Math.max(...b.map(x=>x.high)),low=Math.min(...b.map(x=>x.low));
              if(high<=low||b.at(-1)!.close<low+(high-low)*2/3){
                Object.assign(item,{value:'未进入上区',pass:true,score:100});continue;
              }
              v=a['falling-streak-5m-v1'];
            }else v=a[k];
          }
        }else throw Error('此条件暂不支持评分');
        if(v==null||!Number.isFinite(v))throw Error('读数不足');
        Object.assign(item,{value:v,pass:!rejects(l,v),score:points(v,l.lower,up)});
      }catch(e){item.issue=message(e);}
    }
  }));
  if(ranked.length){
    const lengths=frames.map(f=>f.groups.map(g=>g.length));
    for(const job of ranked)await calculate(job,true);
    preview?.(snapshot(true),'补齐同期排名…');
    frames.forEach((f,i)=>f.groups.forEach((g,j)=>{g.length=lengths[i][j];}));
    for(const job of ranked)await calculate(job);
  }
  return snapshot(true);
}
