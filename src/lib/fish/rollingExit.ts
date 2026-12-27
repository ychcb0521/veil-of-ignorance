import {assertBinancePublicAllowed,noteBinanceRateLimit} from '../binanceRateLimit';
import type {QualityTrigger} from './qualityIntrabar';

// Replay a closed candidate minute, including the trailing minute across a resume.
export async function rollingExit(symbol:string,start:number,entry:number,other:number,signal:AbortSignal,request=fetch):Promise<QualityTrigger|undefined>{
 const from=Math.max(start-60000,entry),end=start+59999;
 if(from>end||Date.now()<=end)throw Error('等待滚动60秒成交窗口完整');
 const q:{at:number;p:number}[]=[];
 let pending:QualityTrigger|undefined;
 let head=0,id:number|undefined,last=from;
 for(;;){
  if(signal.aborted)throw new DOMException('已暂停','AbortError');
  assertBinancePublicAllowed();
  const params=new URLSearchParams({symbol,limit:'1000'});
  if(id===undefined){params.set('startTime',String(from));params.set('endTime',String(end));}
  else params.set('fromId',String(id+1));
  const res=await request('https://fapi.binance.com/fapi/v1/aggTrades?'+params,{signal,cache:'no-store'});
  if(!res.ok){if([418,429].includes(res.status))noteBinanceRateLimit(res);throw Error('滚动60秒聚合成交待核验');}
  const page=await res.json();
  if(!Array.isArray(page)||page.length>1000)throw Error('聚合成交格式错误');
  for(const x of page){
   const t=x.T,p=Number(x.p);
   if(!Number.isSafeInteger(x.a)||(id!==undefined&&x.a!==id+1)||!Number.isSafeInteger(t)||t<last||!Number.isFinite(p)||p<=0)throw Error('滚动60秒成交不连续');
   if(pending&&t>last)return pending;
   if(t>end)break;
   last=t;id=x.a;
   while(head<q.length&&q[head].at<t-60000)head++;
   if(t>=start){
    if(p<=other)return;
    const peak=q[head]?.p;
    if(!pending&&peak&&p<peak*.86*(1-1e-12))pending= {at:start,barOpenTime:start,reading:100*(1-p/peak),fillPrice:p,fillPeak:peak,
     cause:{id:'paper-roll60-14-v1',kind:'drop-1m',label:'滚动60秒回撤超过14%（模拟全平）',direction:'>',threshold:14}};
   }
   while(q.length>head&&q[q.length-1].p<=p)q.pop();
   q.push({at:t,p});
  }
  if(page.length<1000||page[page.length-1].T>end){
   if(last<start)throw Error('滚动60秒缺少当前分钟成交');
   return pending;
  }
 }
}
