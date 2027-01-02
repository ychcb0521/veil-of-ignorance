// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { FishScanner } from '../fishScanner';
import { assessPaperAdmission } from '../fish/paperRecoveryPolicy';

vi.mock('../fish/instantMonitorExecution', async importOriginal => ({
  ...await importOriginal<typeof import('../fish/instantMonitorExecution')>(),
  evaluateInstantMonitor: (sample: {source:{timeMs:number}}, _:unknown, end:number, _load:unknown, _signal:AbortSignal, prior?:{endTime:number}) =>
    ({status:'open', endTime: Math.min(end,(prior?.endTime ?? sample.source.timeMs)+60000)}),
}));

it('samples one exchange clock per historical verification, never across admissions', async () => {
  const scanner=new FishScanner();
  const timeMs=1798814700000, symbol='POPCATUSDT';
  const record={matchedAt:timeMs,sample:{id:'pop',source:{timeMs,symbol}}};
  const clock=vi.spyOn(scanner as any,'serverTime').mockImplementation(async()=>{
    await new Promise(resolve=>setTimeout(resolve,20));
    return timeMs+600000;
  });
  for(const minutes of [1,5]) {
    const times=[];
    for(let i=0;i<7;i++) {
      const signal=new AbortController().signal, liveConfirmedAt=timeMs+minutes*60000+3000;
      const start=performance.now();
      const evidence=await assessPaperAdmission(record as never,{liveConfirmedAt} as never,
        (target,prior)=>scanner.trackInstantMonitor({...record.sample,paperAdmissionCheckAt:liveConfirmedAt} as never,
          {plan:{}} as never,timeMs,target,signal,prior,liveConfirmedAt),
        async at=>({symbol,at,price:0.03156,tradeId:'fixture'}));
      times.push(performance.now()-start);
      expect(evidence.state).toBe('eligible');
    }
    console.log(minutes,'steps median ms',times.sort((a,b)=>a-b)[3]);
  }
  expect(clock).toHaveBeenCalledTimes(14);
});
