import type {DeepDigFeatureDef} from '../deepDig/features';
import {phaseLookup, ENTRY_PERIOD_SIGNALS_KEY, type EntryPeriodSignal} from '../entryPeriodSignals';
import {readPersistedStateRaw} from '../persistedStateStorage';
import {getUserPrefix} from '../userStoragePrefix';

export const phaseChoices=[
  {name:'EP_SELF_SWITCH',label:'当前标的 · 刚切换'},
  {name:'EP_BTC_SWITCH',label:'BTC 大盘 · 刚切换'},
  {name:'EP_SELF',label:'当前标的 · 处于该阶段'},
  {name:'EP_BTC',label:'BTC 大盘 · 处于该阶段'},
];
export const phaseDefinitions:DeepDigFeatureDef[]=['进场期','退场期'].map((name,i)=>({
  id:i?'fish-exit-phase-v1':'fish-entry-phase-v1',name,short:name,builtin:true,
  scale:1,unit:'',positive:'1',control:'0',interval:'1m',
  formula:phaseChoices.map(c=>c.name+' = C / 0').join('\n'),
  definition:'来自进场期信号库。开始进入进场期，结束进入退场期。捕捞仅在切换时触发，缺少记录不命中。',
}));
export const isPhase=(id?:string)=>phaseDefinitions.some(d=>d.id===id);
export type PhaseTarget={symbol:string;market?:string;underlying?:string};
const crypto=(s:string)=>s.trim().toUpperCase().replace(/\/?USDT$/,'');
type Index=Map<string,ReturnType<typeof phaseLookup>>;
export function phaseIndex(rows:EntryPeriodSignal[]):Index {
  const groups=new Map<string,{start:number;end?:number}[]>();
  for(const row of rows){
    const meta=row?.entryPeriod;
    if(!meta||!Number.isFinite(row.timeMs)||typeof row.symbol!=='string')continue;
    const symbol=row.symbol.trim().toUpperCase();
    const key=meta.market==='us'?'us:'+symbol:meta.market==='crypto'||(meta.market==='unknown'&&crypto(symbol)==='BTC')?crypto(symbol):'';
    if(!key)continue;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push({start:row.timeMs,end:meta.endTimeMs});
  }
  return new Map([...groups].map(([key,periods])=>[key,phaseLookup(periods)]));
}
let cached:{key:string;raw:string;index:Index}|undefined;
function library(){
  try {
    const key=getUserPrefix()+ENTRY_PERIOD_SIGNALS_KEY,raw=readPersistedStateRaw(key);
    if(!raw)return;
    if(cached?.key!==key||cached.raw!==raw)cached={key,raw,index:phaseIndex(JSON.parse(raw))};
    return cached.index;
  }catch{return;}
}
export function phaseReader(row:PhaseTarget,id:string,metric:string,index=library()){
  const key=metric.startsWith('EP_BTC')?'BTC':row.market==='us_stock'?'us:'+(row.underlying||row.symbol).trim().toUpperCase():crypto(row.symbol);
  const lookup=index?.get(key), wanted=phaseDefinitions.find(d=>d.id===id)?.name;
  return (at:number)=>{
    const now=lookup?.(at);
    if(!lookup||!now||now==='—')return NaN;
    return Number(now===wanted&&(!metric.endsWith('_SWITCH')||lookup(at-1)!==now));
  };
}
