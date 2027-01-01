import {readDiskPage, type DiskRound} from './localMonitorFiles';
import quotes from './replayDayCloses.json';

export type CampaignDay = {id:string;symbol:string;entry:string;pnl:number};
type Fill = {at:number;价格:number|null;手续费:number;资金费:number;剩余数量:number};
const DAY=86400000, BJ=8*3600000;
const encode=(s:string)=>new TextEncoder().encode(s);
async function digest(bytes:ArrayBuffer){
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

// Keys bind the public 23:59 Beijing minute closes to the exact frozen archive.
// No account figures, trade IDs or symbols are stored in the quote table.
export async function campaignDays(file:File,round:DiskRound,days:Record<string,{pnl:number}>,signal:AbortSignal,closes:Record<string,number>=quotes){
  const salt=await digest(await new Blob(['calendar-close:',file]).arrayBuffer());
  const rows:Record<string,CampaignDay[]>=Object.fromEntries(Object.keys(days).map(k=>[k,[]]));
  for(let page=0;page<round.pages.length;page++){
    signal.throwIfAborted();
    for(const {source,id,result} of await readDiskPage(file,round,page)){
      const fills=(result?.accountReplay as {execution?:Fill[]}|undefined)?.execution;
      const net=result?.pnl;
      if(!fills?.length||net==null||!Number.isFinite(net))throw Error('缺少归档成交');
      const symbol=source.symbol;
      const start=fills[0].at+BJ, end=fills[fills.length-1].at+BJ;
      const entry=new Date(start).toISOString().slice(5,16).replace('T',' ');
      let cash=0,qty=0,i=0,prev=0;
      for(let t=Math.floor(start/DAY)*DAY;t<=end;t+=DAY){
        const day=new Date(t).toISOString().slice(0,10);
        while(i<fills.length&&fills[i].at+BJ<t+DAY){
          const f=fills[i++];
          cash+=f.资金费-f.手续费+(qty-f.剩余数量)*(f.价格??0);
          qty=f.剩余数量;
        }
        // The final mark already includes all fees and funding, including open campaigns.
        let value=net;
        if(t+DAY<=end){
          const key=(await digest(encode(salt+':'+symbol+':'+day).buffer)).slice(0,24);
          value=cash+qty*closes[key];
        }
        if(!Number.isFinite(value)||!rows[day])throw Error('缺少日末估值');
        rows[day].push({id,symbol,entry,pnl:value-prev});
        prev=value;
      }
    }
  }
  for(const [day,list] of Object.entries(rows)){
    const diff=list.reduce((sum,r)=>sum+r.pnl,0)-days[day].pnl;
    if(!Number.isFinite(diff)||Math.abs(diff)>0.00001)throw Error('战役与日历盈亏不符');
  }
  return rows;
}
