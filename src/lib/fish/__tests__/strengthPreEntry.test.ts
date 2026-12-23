import {expect,it} from 'vitest';
import {definitionKey} from '@/lib/deepDig/features';
import {makeStrengthDefinition,readStrength,strengthDefinition} from '../strengthDefinition';
import {createPreEntryMarketReader} from '../preEntryMarketReader';
import type {TradeSignal} from '../../signalLibrary';

const step=300000, start=step*10000;
const def=makeStrengthDefinition({...readStrength(strengthDefinition)!,
  source:{...strengthDefinition,id:'test-value',formula:'VALUE = C',interval:'5m'},metric:'VALUE',hours:1,compareHours:.25});
const bar=(openTime:number,close:number)=>({openTime,open:close,close,high:close,low:close,volume:1,quoteVolume:close,takerBuyVolume:null});
it.each(['STRENGTH','STRENGTH_CHANGE'])('安检预取后按时刻读取 %s，未收盘分钟和未来值不能影响早时点',async metric=>{
  const snapshot={featureId:def.id,definitionKey:definitionKey(def),interval:def.interval,statistic:metric,
    cutoffMs:0,threshold:1,average:0,cbi2:0,startAverage:0,previousAverage:0};
  const reader=await createPreEntryMarketReader({since:start,row:{symbol:'TESTUSDT'} as TradeSignal,
    signal:new AbortController().signal,
    condition:{id:'s',enabled:true,label:'test',metric,snapshot,timing:'intrabar',direction:'>',threshold:0},
    load:async(_row,from,cut,plan)=>Array.from({length:(cut-from)/step},(_,i)=>{
      const t=from+i*step;
      return {...bar(t,t<start?12:120),...(metric==='STRENGTH'?{}:{strengthRank:{
        key:plan.strength!.key,total:10,rank:t<start-step?9:t<start?6:1,percentile:95,value:33,
      }})};
    }),
  });
  await reader.preload(start+step);
  const partial=bar(start,9999);
  reader.push(partial);
  expect(reader.read(start+60000,partial).value).toBe(metric==='STRENGTH'?12:3);
  expect(reader.read(start+step,bar(start+240000,120)).value).toBe(metric==='STRENGTH'?21:8);
});
