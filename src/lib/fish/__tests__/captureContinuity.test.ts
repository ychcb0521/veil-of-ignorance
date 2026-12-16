import {expect,it} from 'vitest';
import {acceptMinedAnchor,newMiningState,mergeMiningStates,normalizeMiningState} from '../mining';
import {captureTarget,nextCaptureTargets} from '../captureContinuity';
import {collapseVisibleFish,fishCatchKey} from '../records';
import {recordMinedAnchor,emptyMiningLibrary} from '../miningLibrary';
import {initialFishProgress} from '@/lib/fishScanner';
import {type TradeSignal,signalDedupKey} from '@/lib/signalLibrary';

const raw=(timeMs:number,route='a',exchange='binance')=>({
  exchange,id:'id'+timeMs,symbol:'AAAUSDT',timeMs,timeLabel:'',fallbackZone:'',
  fish:{featureId:route,average:3,threshold:1,cutoffMs:timeMs}
}) as TradeSignal;
const start=()=>({...newMiningState(),round:{id:'test-run',startedAt:10},cursorMs:100,startMs:100,stepMs:100});
it('批量按上一档并集判断，换路、跨起点、多路只记一次，空档后原信号可重新入库',()=>{
  let state=normalizeMiningState(start())!, library=emptyMiningLibrary();
  const a=raw(1), b=raw(2,'b');
  const entries=[[a],[b],[a,b],[],[a],[a],[],[a]];
  const sizes:number[]=[];
  for(const signals of entries) {
    const at=state.cursorMs;
    const next=acceptMinedAnchor(state,signals,at,at);
    sizes.push(next.added.length);
    state=normalizeMiningState(JSON.parse(JSON.stringify(next.state)))!;
    library=recordMinedAnchor(library,state,at,signals.length,next.added,at,'or');
  }
  expect(sizes).toEqual([1,0,0,0,1,0,0,1]);
  expect(state.mined).toBe(3);
  expect(library.anchors.map(r=>r.added)).toEqual(sizes);
  const kept=collapseVisibleFish(library.records.map(r=>r.signal));
  expect(kept.map(s=>s.timeMs)).toEqual([1,1,1]);
  expect(new Set(kept.map(signalDedupKey)).size).toBe(3);
  expect(new Set(kept.map(fishCatchKey)).size).toBe(3);
  expect(acceptMinedAnchor(state,[b],state.lastAnchorMs!,999).state).toBe(state);
});
it('进度合并取更远档的空结果，账户设置较新也不能复活旧命中',()=>{
  const one=acceptMinedAnchor(start(),[raw(1)],100,101).state;
  const two=acceptMinedAnchor(one,[],200,201).state;
  const merged=normalizeMiningState(mergeMiningStates({...one,savedAt:500},two))!;
  expect(merged.lastTargets).toEqual([]);
  expect(acceptMinedAnchor(merged,[raw(1)],300,301).added).toHaveLength(1);
});
it('同代码不同交易所独立，缺数据与取消不能当作空档，成功空档才打断',()=>{
  const a=raw(1), b=raw(1,'a','gate');
  const one=acceptMinedAnchor(start(),[a,b,a],100,101);
  expect(one.added).toHaveLength(2);
  const failed={...initialFishProgress(),status:'cancelled' as const};
  expect(acceptMinedAnchor(one.state,[],200,201,failed).state).toBe(one.state);
  const gap={...failed,status:'complete' as const,unresolvedMarkets:[captureTarget(a)]};
  const two=acceptMinedAnchor(one.state,[],200,201,gap);
  expect(two.state.lastTargets).toEqual([captureTarget(a)]);
  expect(acceptMinedAnchor(two.state,[a,b],300,301).added.map(x=>x.exchange)).toEqual(['gate']);
  expect(nextCaptureTargets([captureTarget(a)],[],failed)).toEqual([captureTarget(a)]);
});
