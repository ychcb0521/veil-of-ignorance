import {MARKET_ADX_ID,RELATIVE_ADX_ID} from './fish/marketAdx';
import type {AdditionMetricTime} from './fish/qualityAdditionMetric';

export function strengthThrough(last:{time:number;cba2Closed?:boolean}|undefined,step:number,clock:number|undefined,fitAll:boolean,now=Date.now()){
  const end=(last?.time??0)+step;
  // Static analysis owns the entire loaded series. Its cursor only limits annotations.
  const closedEnd=last?.cba2Closed===false?last.time:end;
  const cutoff=fitAll?closedEnd:(clock??closedEnd);
  return Math.floor(Math.min(cutoff,end,now)/60000)*60000;
}

export const STRENGTH_CHART='CUMULATIVE_STRENGTH';
export const marketLines=[
  {id:MARKET_ADX_ID,key:'value',name:'MARKET_TWO_ADX',title:'大盘带方向的两因素 ADX',unit:'',color:'#0d9488'},
  {id:RELATIVE_ADX_ID,key:'value',name:'RELATIVE_TWO_ADX',title:'相对大盘强度',unit:'',color:'#6366f1'},
] as const;
export const strengthLines=[
  {key:'percentile',name:'CS_PERCENTILE',title:'排名百分位',unit:'%',color:'#0d9488'},
  {key:'value',name:'CS_VALUE',title:'累积值',unit:'',color:'#d97706'},
  {key:'rank',name:'CS_RANK',title:'绝对排名',unit:'名',color:'#6366f1'},
  {key:'change',name:'CS_CHANGE',title:'排名变化',unit:'名',color:'#0284c7'},
] as const;
export type StrengthLine=typeof strengthLines[number]['key'];
export type StrengthChartConfig={marketId?:string;marketMetric?:string;time?:AdditionMetricTime;lines?:Partial<Record<StrengthLine,boolean>>};
export function selectedStrengthLines(config?:StrengthChartConfig){
  return strengthLines.filter(l=>config?.lines?.[l.key]??l.key==='percentile');
}
export type StrengthChartPoint=Partial<Record<StrengthLine,number>>;
export type StrengthChartData={label?:string;step:number;chartStep:number;through:number;points:Record<string,StrengthChartPoint>};

// Look up the most recent source close at each chart close. Never forward-fill
// a missing source observation or expose a future source close on a larger bar.
export function strengthPlot(bars:readonly {timestamp:number}[],key:StrengthLine,data?:StrengthChartData){
  return bars.map(({timestamp})=>{
    if(!data?.step || timestamp>=data.through)return {};
    const cut=Math.floor(Math.min(timestamp+data.chartStep,data.through)/data.step)*data.step;
    const value=data.points[cut]?.[key];
    return typeof value==='number'&&Number.isFinite(value)?{value}:{};
  });
}
