import {expect,it} from 'vitest';
import {acceptMinedAnchor,newMiningState,mergeMiningStates,normalizeMiningState} from '../mining';
import {CAPTURE_CONTINUITY_GAP_MS,captureTarget,continuousCaptureTargets,nextCaptureSeen,nextCaptureTargets} from '../captureContinuity';
import {collapseVisibleFish,fishCatchKey} from '../records';
import {recordMinedAnchor,emptyMiningLibrary} from '../miningLibrary';
import {initialFishProgress} from '@/lib/fishScanner';
import {type TradeSignal,signalDedupKey} from '@/lib/signalLibrary';

const raw=(timeMs:number,route='a',exchange='binance')=>({
  exchange,id:'id'+timeMs,symbol:'AAAUSDT',timeMs,timeLabel:'',fallbackZone:'',
  fish:{featureId:route,average:3,threshold:1,cutoffMs:timeMs}
}) as TradeSignal;
const H=60*60_000;
// 每档 7 小时：相邻两档算连续，隔一档空档（14 小时）才算间断。
// 1194 起的轮次没有口径标记＝12h-v1；这里显式冻结，锁住 12 小时口径的原输出。
const start=()=>({...newMiningState(),continuity:'capture-continuity-12h-v1' as const,round:{id:'test-run',startedAt:10},cursorMs:100,startMs:100,stepMs:7*H});
it('批量按 12 小时连续性判断，换路、跨起点、多路只记一次，间断超过 12 小时后原信号可重新入库',()=>{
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
  const two=acceptMinedAnchor(one,[],100+H,201).state;
  const merged=normalizeMiningState(mergeMiningStates({...one,savedAt:500},two))!;
  expect(merged.lastTargets).toEqual([]);
  expect(acceptMinedAnchor(merged,[raw(1)],100+12*H,301).added).toHaveLength(0);
  expect(acceptMinedAnchor(merged,[raw(1)],100+13*H,301).added).toHaveLength(1);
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
  expect(acceptMinedAnchor(two.state,[a,b],100+13*H,301).added.map(x=>x.exchange)).toEqual(['gate']);
  expect(nextCaptureTargets([captureTarget(a)],[],failed)).toEqual([captureTarget(a)]);
});

// 【用户要求】2026-12-17「中间间断不超过12小时的，都属于同一个。」capture-continuity-12h-v1
it('间断不超过 12 小时都算同一段：恰好 12 小时仍连续，超过才重新入库；连续链按最近一次命中计',()=>{
  const key=captureTarget(raw(1));
  expect(CAPTURE_CONTINUITY_GAP_MS).toBe(12*H);
  const seen={[key]:0};
  expect(continuousCaptureTargets(seen,undefined,12*H)).toEqual([key]);
  expect(continuousCaptureTargets(seen,undefined,12*H+60_000)).toEqual([]);
  // 0 → 11h → 22h：每段间断都不超过 12 小时，同一段；记录随命中前移。
  let chain=nextCaptureSeen(undefined,undefined,[key],0);
  expect(continuousCaptureTargets(chain,undefined,11*H)).toEqual([key]);
  chain=nextCaptureSeen(chain,undefined,[key],11*H);
  expect(continuousCaptureTargets(chain,undefined,22*H)).toEqual([key]);
  // 未命中保留原时间，满 12 小时后移除。
  expect(nextCaptureSeen(chain,undefined,[],20*H)).toEqual({[key]:11*H});
  expect(nextCaptureSeen(chain,undefined,[],23*H+60_000)).toEqual({});
  // 确认持仓打断连续。
  expect(nextCaptureSeen(chain,undefined,[key],22*H,[key])).toEqual({});
  // 旧页面只写上一档名单：名单里的标的一律算连续，并按本轮时间记入。
  expect(continuousCaptureTargets({},[key],50*H)).toEqual([key]);
  expect(nextCaptureSeen({},[key],[],50*H)).toEqual({[key]:50*H});
});
it('批量：每档 1 小时，相隔 12 小时再命中仍是同一段，相隔 14 小时才重新入库',()=>{
  let state=normalizeMiningState({...start(),stepMs:H})!;
  const sizes:number[]=[];
  for(let i=0;i<=26;i++){
    const at=state.cursorMs, hit=i===0||i===12||i===26;
    const next=acceptMinedAnchor(state,hit?[raw(1)]:[],at,at);
    if(hit) sizes.push(next.added.length);
    state=normalizeMiningState(JSON.parse(JSON.stringify(next.state)))!;
  }
  expect(sizes).toEqual([1,0,1]);
});
