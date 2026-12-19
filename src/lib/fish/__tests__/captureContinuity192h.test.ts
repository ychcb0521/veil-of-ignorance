import {expect,it} from 'vitest';
import {acceptMinedAnchor,newMiningState,mergeMiningStates,normalizeMiningState} from '../mining';
import {CAPTURE_CONTINUITY_192H_GAP_MS,CAPTURE_CONTINUITY_192H_VERSION,CAPTURE_CONTINUITY_VERSION,activeCaptureSeen,captureTarget,
  continuousTargetsFor,mergeCaptureChainStores,nextCaptureChainStore,normalizeCaptureChainStore} from '../captureContinuity';
import {initialFishProgress} from '@/lib/fishScanner';
import type {TradeSignal} from '@/lib/signalLibrary';

// 【用户要求】2026-12-17「断档不超过 96 小时都算连续（链式，每次命中重新计时，信号时间记首次命中）」；2026-12-18「96小时改成192小时」。capture-continuity-192h-v1
const H=60*60_000, M=60_000;
const raw=(timeMs:number)=>({exchange:'binance',id:'id'+timeMs,symbol:'AAAUSDT',timeMs,timeLabel:'',fallbackZone:'',
  fish:{featureId:'a',average:3,threshold:1,cutoffMs:timeMs}}) as TradeSignal;
const key=captureTarget(raw(1));
const round=()=>({...newMiningState(),round:{id:'r192',startedAt:10},cursorMs:0,startMs:0,stepMs:114_000});
/** 按给定锚点依次扫：hit=命中本标的，empty=完整扫完没命中，gap=缺数据，cancel=取消。返回每次命中新增条数。 */
function run(steps:[number,'hit'|'empty'|'gap'|'cancel'][]) {
  let state=normalizeMiningState(round())!;const added:number[]=[];
  for(const [at,kind] of steps){
    const progress=kind==='cancel'?{...initialFishProgress(),status:'cancelled' as const}:
      kind==='gap'?{...initialFishProgress(),status:'complete' as const,unresolvedMarkets:[key]}:undefined;
    const next=acceptMinedAnchor(state,kind==='hit'?[raw(at)]:[],at,at,progress);
    if(kind==='hit')added.push(next.added.length);
    state=normalizeMiningState(JSON.parse(JSON.stringify(next.state)))!;
  }
  return {added,state};
}

it('新开的轮次冻结为 192h-v1，旧轮次（无标记）仍按 12 小时',()=>{
  expect(newMiningState().continuity).toBe(CAPTURE_CONTINUITY_192H_VERSION);
  expect(CAPTURE_CONTINUITY_192H_GAP_MS).toBe(192*H);
  const legacy=normalizeMiningState({...round(),continuity:undefined})!;
  expect(legacy.continuity).toBeUndefined();
  const one=acceptMinedAnchor(legacy,[raw(1)],100,100).state, two=acceptMinedAnchor(one,[],100+H,100).state;
  expect(acceptMinedAnchor(two,[raw(1)],100+12*H,1).added).toHaveLength(0);
  expect(acceptMinedAnchor(two,[raw(1)],100+13*H,1).added).toHaveLength(1);
});
it('边界：间断 191h59m 算 1 条，恰好 192h00m 算 1 条，192h01m 算 2 条',()=>{
  expect(run([[0,'hit'],[1*H,'empty'],[191*H+59*M,'hit']]).added).toEqual([1,0]);
  expect(run([[0,'hit'],[1*H,'empty'],[192*H,'hit']]).added).toEqual([1,0]);
  expect(run([[0,'hit'],[1*H,'empty'],[192*H+M,'hit']]).added).toEqual([1,1]);
});
it('链式：每次命中重新计时，0→180h→360h→540h 仍是 1 条；信号时间保留首次命中',()=>{
  const {added,state}=run([[0,'hit'],[1*H,'empty'],[180*H,'hit'],[181*H,'empty'],[360*H,'hit'],[361*H,'empty'],[540*H,'hit']]);
  expect(added).toEqual([1,0,0,0]);
  expect(state.mined).toBe(1);
  expect(state.chainSeen).toEqual({[key]:540*H});
});
it('漏扫、缺数据、取消都不断链，也不把命中时间往后推',()=>{
  const {added,state}=run([[0,'hit'],[30*H,'gap'],[60*H,'cancel'],[90*H,'empty'],[95*H,'hit']]);
  expect(added).toEqual([1,0]);
  expect(state.chainSeen).toEqual({[key]:95*H});
  expect(run([[0,'hit'],[50*H,'gap'],[51*H,'empty'],[193*H,'hit']]).added).toEqual([1,1]);
});
it('两台设备合并进度：同一标的取较晚命中，不会因合并重复出信号',()=>{
  const a=run([[0,'hit'],[1*H,'empty']]).state;
  const b={...a,cursorMs:a.cursorMs,chainSeen:{[key]:80*H,'binance|crypto|BBBUSDT':5*H}};
  const merged=normalizeMiningState(mergeMiningStates({...a,chainSeen:{[key]:0,'binance|crypto|CCCUSDT':9*H}},b))!;
  expect(merged.chainSeen).toEqual({[key]:80*H,'binance|crypto|BBBUSDT':5*H,'binance|crypto|CCCUSDT':9*H});
  expect(merged.continuity).toBe(CAPTURE_CONTINUITY_192H_VERSION);
  expect(acceptMinedAnchor(merged,[raw(170*H)],170*H,1).added).toHaveLength(0);
});
it('实时链：刷新沿用存档；确认持仓打断后，另一台设备的旧命中不能把链复活',()=>{
  let store=nextCaptureChainStore(undefined,undefined,[key],0);
  expect(normalizeCaptureChainStore(JSON.parse(JSON.stringify(store)))).toEqual(store);
  expect(continuousTargetsFor(CAPTURE_CONTINUITY_192H_VERSION,activeCaptureSeen(store),undefined,192*H)).toEqual([key]);
  expect(continuousTargetsFor(CAPTURE_CONTINUITY_192H_VERSION,activeCaptureSeen(store),undefined,192*H+M)).toEqual([]);
  const remote=nextCaptureChainStore(store,undefined,[key],10*H);
  store=nextCaptureChainStore(store,undefined,[],20*H,[key]);
  const merged=normalizeCaptureChainStore(mergeCaptureChainStores(store,remote))!;
  expect(merged.seen[key]).toBe(10*H);
  expect(activeCaptureSeen(merged)).toEqual({});
  // 打断之后再命中：重新开一段，之后按新命中计时。
  const after=nextCaptureChainStore(merged,undefined,[key],30*H);
  expect(activeCaptureSeen(after)).toEqual({[key]:30*H});
  // 12h-v1 的判定保持不变。
  expect(continuousTargetsFor(CAPTURE_CONTINUITY_VERSION,{[key]:0},undefined,12*H+M)).toEqual([]);
});
