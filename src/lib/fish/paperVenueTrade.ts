import {parseBitgetTrade,parseGateTrade,parseOkxTrade,type FishRequest} from './adapters';
import {fishDelay} from './shared';
import type {PaperTrade} from './paperRecoveryPolicy';

// Only a complete, closed time window can establish which trade was first.
// Use the same public futures transport and symbol conventions as capture.
export async function firstVenuePaperTrade(venue:'okx'|'bitget'|'gate',symbol:string,after:number,signal:AbortSignal,request:FishRequest):Promise<PaperTrade>{
  if(!/^[\p{L}\d_]+USDT$/u.test(symbol))throw Error('合约标的无法核验');
  const instrument=venue==='okx'?symbol.slice(0,-4)+'-USDT-SWAP':venue==='gate'?symbol.slice(0,-4)+'_USDT':symbol;
  for(let start=after;;){
    const end=Math.min(start+4999,Date.now()-1);
    if(end<start){await fishDelay(500,signal);continue;}
    const cap=venue==='okx'?100:1000;
    let cursor=String(end+1),offset=0,oldest:bigint|undefined,best:PaperTrade|undefined;
    for(;;){
      const path=venue==='okx'?'market/history-trades?'+new URLSearchParams({instId:instrument,type:oldest==null?'2':'1',after:cursor,limit:'100'}):
        venue==='bitget'?'fills-history?'+new URLSearchParams({symbol:instrument,productType:'USDT-FUTURES',startTime:String(start),endTime:String(end),limit:'1000',...(oldest!=null?{idLessThan:cursor}:{})}):
        'trades?'+new URLSearchParams({contract:instrument,from:String(Math.floor(start/1000)),to:String(Math.ceil((end+1)/1000)),limit:'1000',offset:String(offset)});
      const payload=await request(path,1,signal) as {code?:string;data?:unknown};
      const rows=venue==='gate'?payload:payload.data;
      if(!Array.isArray(rows)||venue!=='gate'&&payload.code!==(venue==='okx'?'0':'00000'))throw Error('确认后的合约成交响应无效');
      let crossed=false,next:bigint|undefined;
      for(const row of rows){
        if((row.instId??row.symbol??row.contract??instrument)!==instrument)throw Error('合约成交标的不一致');
        const tr=venue==='gate'?parseGateTrade(row,1):venue==='okx'?parseOkxTrade(row,1):parseBitgetTrade(row);
        const id=BigInt(tr.id),at=Math.floor(tr.timeMs),price=Number(row.px??row.price);
        if(!Number.isSafeInteger(at)||!(price>0&&Number.isFinite(price)))throw Error('合约成交证据无法核验');
        if(next==null||id<next)next=id;
        if(at<start){crossed=true;continue;}if(at>end)continue;
        if(!best||at<best.at||at===best.at&&id<BigInt(best.tradeId))best={at,symbol,price,tradeId:String(id)};
      }
      if(rows.length<cap||crossed)break;
      if(next==null||oldest!=null&&next>=oldest)throw Error('合约成交分页没有推进');
      oldest=next;cursor=String(next);offset+=rows.length;
    }
    if(best)return best;
    start=end+1; if(start>=Date.now()-1)await fishDelay(500,signal);
  }
}
