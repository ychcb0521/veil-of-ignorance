import {cumulativeStrength} from './cumulativeStrength';

export const MARKET_ADX_ID='fish-market-adx-v1',RELATIVE_ADX_ID='fish-relative-adx-v1';
export const isMarketAdx=(id?:string)=>id===MARKET_ADX_ID||id===RELATIVE_ADX_ID;
export interface MarketAdxSettings {relative:boolean;weight:'equal'|'quote'}
export const marketFields=[
  {name:'MKT_ADX',label:'原值'}, {name:'avg_MKT_ADX',label:'AVG'}, {name:'avg_MKT_ADX_2',label:'AVG₂'},
  {name:'MKT_NET',label:'净累积'}, {name:'MKT_POS',label:'正值占比（%）'}, {name:'MKT_NEG',label:'负值占比（%）'},
  {name:'MKT_COUNT',label:'有效标的数'},
];
export const marketChoices=(id:string)=>id===RELATIVE_ADX_ID?marketFields.slice(0,4):marketFields;
export const marketUnit=(name:string)=>name==='MKT_COUNT'?'个':name==='MKT_NET'?'指标值·小时':
  name==='MKT_POS'||name==='MKT_NEG'?'%':'';
export type MarketPoint={mean:number;positive:number;negative:number;count:number};
export type MarketBar={marketAdx?:MarketPoint&{key:string;own:number}};
export function marketPoint(values:Iterable<[number,number]>,weight:MarketAdxSettings['weight']):MarketPoint|undefined{
  let sum=0,total=0,positive=0,negative=0,count=0;
  for(const [value,quote] of values){
    if(!Number.isFinite(value))continue;
    const w=weight==='equal'?1:quote;
    if(!Number.isFinite(w)||w<0)throw Error('成交额加权缺少有效成交额');
    sum+=value*w;total+=w;count++;
    if(value>0)positive++;
    if(value<0)negative++;
  }
  if(!count)return;
  return {mean:total>0?sum/total:NaN,positive:100*positive/count,negative:100*negative/count,count};
}

export function marketSeries(bars:readonly ({openTime:number}&MarketBar)[],key:string,relative:boolean,
    step:number,avgHours:number,netHours:number){
  const times=bars.map(b=>b.openTime+step);
  const series=()=>new Float64Array(bars.length).fill(NaN);
  const MKT_ADX=series(),MKT_POS=series(),MKT_NEG=series(),MKT_COUNT=series();
  bars.forEach(({marketAdx:p},i)=>{
    if(!p||p.key!==key)return;
    MKT_ADX[i]=relative?p.own-p.mean:p.mean;
    MKT_POS[i]=p.positive;MKT_NEG[i]=p.negative;MKT_COUNT[i]=p.count;
  });
  const avg_MKT_ADX=series(),avg_MKT_ADX_2=series(),MKT_NET=series();
  const raw=Array.from(MKT_ADX);
  const net=cumulativeStrength(raw,step,netHours,'net',times);
  // Integrate exact fractions of edge bars. Four equal time blocks receive
  // weights 4,3,2,1 from the most recent to the earliest.
  const windows=[1,2,3,4].map(n=>cumulativeStrength(raw,step,n*avgHours/4,'net',times));
  for(let i=0;i<bars.length;i++){
    if(net[i]!=null)MKT_NET[i]=net[i]!;
    if(windows[3][i]!=null)avg_MKT_ADX[i]=windows[3][i]!/avgHours;
    if(windows.every(a=>a[i]!=null))avg_MKT_ADX_2[i]=windows.reduce((sum,a)=>sum+a[i]!,0)/(2.5*avgHours);
  }
  return {MKT_ADX,avg_MKT_ADX,avg_MKT_ADX_2,MKT_NET,MKT_POS,MKT_NEG,MKT_COUNT};
}
