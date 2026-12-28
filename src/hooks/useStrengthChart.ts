import {useEffect,useMemo,useRef,useState} from 'react';
import {getUserPrefix} from '@/lib/userStoragePrefix';
import {selectedStrengthLines,type StrengthChartConfig,type StrengthChartData} from '@/lib/strengthChart';
import {loadStrengthChart,strengthChartPlan,type shareMarketChartLoads} from '@/lib/fish/strengthChartLoader';
import type {AccelerationMarketSource} from './useCleanAccelerationMinutes';
import type {FishScanner} from '@/lib/fishScanner';

type Result={key:string;identity:string;data?:StrengthChartData;notice:string};
export function useStrengthChart(config:StrengthChartConfig|undefined,symbol:string,from:number,through:number,
    chartStep:number,source?:AccelerationMarketSource,share?:ReturnType<typeof shareMarketChartLoads>){
  const [result,setResult]=useState<Result>();
  const [attempt,retry]=useState(0);
  const scanner=useRef<FishScanner>();
  const identity=JSON.stringify([getUserPrefix(),symbol,source?.exchange,source?.market,source?.symbol,source?.underlying,chartStep,config]);
  const active=!!config && !!symbol && !!from && through>from && selectedStrengthLines(config).length>0;
  const prepared=useMemo(()=>{
    if(!active)return {};
    try{return {plan:strengthChartPlan(config)};}
    catch(error){return {error:error instanceof Error?error.message:'指标参数无效'};}
  },[active,identity]);
  const plan=prepared.plan;
  const cut=plan?Math.floor(through/plan.step)*plan.step:0;
  const first=plan?Math.floor(from/plan.step)*plan.step:0;
  const key=JSON.stringify([identity,first,cut,attempt]);
  useEffect(()=>{
    if(!plan){scanner.current=undefined;setResult(undefined);return;}
    const controller=new AbortController(),{signal}=controller;
    const timer=setTimeout(async()=>{
      try{
        const {FishScanner}=await import('@/lib/fishScanner');
        if(signal.aborted)return;
        scanner.current??=new FishScanner();
        const row={id:'strength-chart',timeLabel:'',fallbackZone:'',...source,symbol:source?.symbol||symbol,timeMs:cut};
        const raw=selectedStrengthLines(config).some(l=>l.key==='value');
        const load=scanner.current.strengthChartLoader();
        const output=await loadStrengthChart(share?share(load,getUserPrefix()):load,row,first,chartStep,plan,raw,signal);
        if(signal.aborted)return;
        if(!plan.strength?.market&&(row.exchange??'binance')==='binance'&&row.market!=='us_stock'&&
            output.notice.includes('缺少同时刻的全市场合约名单')){
          setResult({key,identity,...output,notice:'计算中…'});
          try{
            const {historicalChartAdapter}=await import('@/lib/fish/historicalStrength');
            if(signal.aborted)return;
            const sample=scanner.current.strengthChartLoader(historicalChartAdapter);
            const ranked=await loadStrengthChart(sample,row,first,chartStep,plan,raw,signal,true);
            if(signal.aborted)return;
            setResult({key,identity,...ranked,notice:'历史样本排名'+(ranked.notice?' · '+ranked.notice:'')});
          }catch(error){
            if(!signal.aborted)setResult({key,identity,...output,notice:error instanceof Error?error.message:'历史排名加载失败'});
          }
          return;
        }
        setResult({key,identity,...output});
      }catch(error){
        if(!signal.aborted)setResult({key,identity,notice:error instanceof Error?error.message:'加载失败'});
      }
    },400);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[plan,key]);
  const current=result?.key===key?result:undefined;
  // Keep already closed points visible during the next fetch. Never reuse a
  // curve across a symbol, venue, parameter or account change, or a rewind.
  const previous=plan && result?.identity===identity && result.data && result.data.through<cut?result.data:undefined;
  const data=useMemo(()=>current?.data?{...current.data,through}:previous,[current,through,previous]);
  return {data,notice:prepared.error??(plan?(current?.notice??'计算中…'):''),retry:()=>retry(n=>n+1)};
}
