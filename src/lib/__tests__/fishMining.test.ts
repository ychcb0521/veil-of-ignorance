// 【用户要求】2026-10-26 比较探测：默认算法从 2026-04-01 00:00 起每半天挖一档，先挖 1000 条，持续挖掘；入鱼舱与鱼质量
import { beforeEach, expect, it } from 'vitest';
import { acceptMinedAnchor, currentDefaultRules, mergeMiningStates, miningCards, miningDueAnchor, miningKey, newMiningState, readMiningState, reconcileMiningWithFish, saveMiningState, MINING_START_MS, MINING_STEP_MS, type FishMiningState } from '@/lib/fish/mining';
import { LEGACY_FISH_DEFAULT_RULES } from '@/lib/fish/cards';
import { normalizeMiningState, MINING_GAP_ROUND_KEY, MINING_ROUND_LOGICAL_KEY } from '@/lib/fish/miningState';
import { emptyMiningLibrary, recordMinedAnchor } from '@/lib/fish/miningLibrary';
import { fishCatchKey } from '@/lib/fish/records';
import type { TradeSignal } from '@/lib/signalLibrary';

beforeEach(() => localStorage.clear());
it('stores bounded rounds separately without rewriting the previous unlimited round', () => {
  const old = {...newMiningState(), round:{id:'old-round',startedAt:100}};
  saveMiningState(old, 100);
  const original = localStorage.getItem(miningKey(MINING_ROUND_LOGICAL_KEY));
  const bounded = {...old,endMs:old.startMs+MINING_STEP_MS,round:{id:'bounded-round',startedAt:200}};
  saveMiningState(bounded, 200);
  expect(localStorage.getItem(miningKey(MINING_ROUND_LOGICAL_KEY))).toBe(original);
  expect(readMiningState()).toMatchObject({endMs:bounded.endMs,round:bounded.round});
  for(const endMs of [NaN,old.startMs,old.startMs-1]) {
    expect(normalizeMiningState({...bounded,endMs,enabled:true})).toMatchObject({enabled:false,errorKind:'configuration'});
  }
});
const fish = (symbol: string, timeMs: number): TradeSignal => ({ id: `fish-${symbol}-${timeMs}`, symbol, timeMs, timeLabel: '', fallbackZone: '', freshCatch: true,
  fish: { featureId: 'cbi2', featureShort: 'CBI-2', statistic: '结果', algorithmKey: 'cbi2|结果|=|>|0.04|', cutoffMs: timeMs, threshold: .04, direction: '>', average: .1, cbi2: .1, startAverage: .1, previousAverage: 0, scale: 1 } as never });

it('uses the frozen interval between adjacent hits, including zero, decimal hours and ORDI in April', () => {
  const A = Date.parse('2026-04-08T13:40:18+08:00'), B = Date.parse('2026-04-15T18:11:30+08:00');
  const run = (hours: number | undefined, next: number) => {
    const first = acceptMinedAnchor({ ...newMiningState(), continuityGapHours: hours }, [fish('ORDIUSDT', A)], A, A);
    return acceptMinedAnchor(first.state, [fish('ORDIUSDT', next)], next, next).added;
  };
  expect(run(undefined, B)).toHaveLength(0);
  expect(run(192, B)).toHaveLength(0);
  expect(run(12, B)).toHaveLength(1);
  expect(run(96, B)).toHaveLength(1);
  expect(run(1.5, A + 5_400_000)).toHaveLength(0);
  expect(run(1.5, A + 5_400_001)).toHaveLength(1);
  expect(run(0, A + 1)).toHaveLength(1);
});
it('stores the frozen zero gap in the library and deduplicates an identical signal from overlapping scans', () => {
  const state = { ...newMiningState(), round: { id: 'same', startedAt: 1 }, continuityGapHours: 0 };
  const hit = fish('ORDIUSDT', MINING_START_MS);
  const first = acceptMinedAnchor(state, [hit], MINING_START_MS, MINING_START_MS);
  const second = acceptMinedAnchor(first.state, [hit], MINING_START_MS + 1, MINING_START_MS + 1);
  expect(second.added).toHaveLength(0);
  const library = recordMinedAnchor(emptyMiningLibrary(), first.state, MINING_START_MS, 1, first.added, MINING_START_MS);
  expect(library.runs[0]).toMatchObject({ continuityGapHours: 0 });
});
it('isolates custom rounds, preserves their gap on merge and ignores stale legacy writes', () => {
  const prior = { ...newMiningState(), round: { id: 'prior', startedAt: 1 } };
  saveMiningState(prior, 1);
  const old = localStorage.getItem(miningKey(MINING_ROUND_LOGICAL_KEY));
  const gap = { ...prior, round: { id: 'new', startedAt: 2 }, continuityGapHours: 0, savedAt: 2 };
  saveMiningState(gap, 2);
  expect(localStorage.getItem(miningKey(MINING_ROUND_LOGICAL_KEY))).toBe(old);
  expect(localStorage.getItem(miningKey(MINING_GAP_ROUND_KEY))).not.toBeNull();
  saveMiningState(prior, 3);
  expect(readMiningState()).toMatchObject({ round: gap.round, continuityGapHours: 0 });
  const incomplete = { ...gap, continuityGapHours: undefined, savedAt: 3 };
  expect(mergeMiningStates(gap, incomplete)).toMatchObject({ continuityGapHours: 0 });
  expect(mergeMiningStates(incomplete, gap)).toMatchObject({ continuityGapHours: 0 });
  expect(normalizeMiningState({ ...gap, enabled: true, continuityGapHours: -1 })).toMatchObject({ enabled: false, errorKind: 'configuration' });
});

it('starts at 2026-04-01 00:00 UTC+8, steps half a day and targets 1000 signals by default', () => {
  expect(new Date(MINING_START_MS).toISOString()).toBe('2026-03-31T16:00:00.000Z');
  expect(MINING_STEP_MS).toBe(12 * 3_600_000);
  const s = newMiningState();
  expect(s).toMatchObject({ enabled: false, cursorMs: MINING_START_MS, target: 1000, mined: 0 });
  expect(miningDueAnchor(s, Date.now())).toBeNull(); // 没开始
  const on = { ...s, enabled: true };
  expect(miningDueAnchor(on, MINING_START_MS - 1)).toBeNull(); // 锚点还没到
  expect(miningDueAnchor(on, MINING_START_MS)).toBe(MINING_START_MS);
  expect(miningDueAnchor({ ...on, mined: 1000 }, Date.now())).toBeNull(); // 到目标就停
});
it('uses the four shared explicit series as enabled cards', () => {
  const rules = currentDefaultRules();
  expect(rules.map(r => r.featureId)).toEqual(['cbi2', 'cba', 'cbi2', 'cba']);
  const cards = miningCards(rules);
  expect(cards.every(c => c.enabled && c.pref.direction === '>')).toBe(true);
  expect(cards.map(c=>[c.pref.statistic,c.pref.threshold])).toEqual([['avg_CBI2_2','0.04'],['avg_CBA_2','8'],['avg_CBI2','0.04'],['avg_CBA','8']]);
});
it('stores each anchor as cabin records (not fresh), keeps only the first anchor of a continuing signal, and advances the cursor', () => {
  const s = { ...newMiningState(), enabled: true }, A = MINING_START_MS, B = A + MINING_STEP_MS;
  const first = acceptMinedAnchor(s, [fish('AAAUSDT', A - 3600_000), fish('BBBUSDT', A - 600_000)], A, A + 1);
  expect(first.added).toHaveLength(2);
  expect(first.added[0]).toMatchObject({ mined: { anchorMs: A }, fishArchive: { id: `mine-${A}` } });
  expect(first.added[0].freshCatch).toBeUndefined(); expect(first.added[0].id).toContain(`|mine:${A}`);
  expect(first.state).toMatchObject({ cursorMs: B, mined: 2, anchorsDone: 1, lastAnchorMs: A, lastError: '' });
  // 下一档：AAA 还是同一段信号（起点不变）不再收；CCC 是新的
  const second = acceptMinedAnchor(first.state, [fish('AAAUSDT', A - 3600_000), fish('CCCUSDT', B - 300_000)], B, B + 1);
  expect(second.added.map(s => s.symbol)).toEqual(['CCCUSDT']);
  expect(second.state.minedKeys).toEqual([...first.state.minedKeys, fishCatchKey(second.added[0])]);
  expect(second.state).toMatchObject({ cursorMs: B + MINING_STEP_MS, mined: 3, anchorsDone: 2 });
  // 一档里没挖到也照样前进
  expect(acceptMinedAnchor(second.state, [], B + MINING_STEP_MS, 0).state.cursorMs).toBe(B + 2 * MINING_STEP_MS);
});
it('persists per account and falls back to a fresh state on corrupt data', () => {
  const s = { ...newMiningState(), enabled: true, target: 1500, rules: currentDefaultRules() };
  saveMiningState(s); expect(readMiningState()).toMatchObject({ enabled: true, target: 1500 });
  localStorage.setItem(Object.keys(localStorage).find(k => k.includes('fish-mining.v1'))!, '{bad');
  expect(readMiningState()).toMatchObject({ enabled: false, target: 1000 });
});

// 【用户要求】2026-10-26「自动挖掘可以记住上次挖掘到那个时间点了。下次点开时，能够按照时间顺序接上」
it('merging two copies never moves progress backwards: farther cursor wins, mined keys union, settings from the newer save', () => {
  const A = MINING_START_MS, step = MINING_STEP_MS;
  const stale: FishMiningState = { ...newMiningState(), enabled: true, cursorMs: A + step, anchorsDone: 1, mined: 1, minedKeys: ['k1'], lastAnchorMs: A, savedAt: 100, target: 1000 };
  const ahead: FishMiningState = { ...newMiningState(), enabled: false, cursorMs: A + 9 * step, anchorsDone: 9, mined: 3, minedKeys: ['k1', 'k2', 'k3'], lastAnchorMs: A + 8 * step, savedAt: 50, target: 1000 };
  const merged = mergeMiningStates(ahead, stale) as FishMiningState;
  expect(merged).toMatchObject({ cursorMs: A + 9 * step, anchorsDone: 9, lastAnchorMs: A + 8 * step, mined: 3, enabled: true, savedAt: 100 });
  expect(merged.minedKeys).toEqual(['k1', 'k2', 'k3']);
  expect((mergeMiningStates(stale, ahead) as FishMiningState).cursorMs).toBe(A + 9 * step);
  // 坏的一边不影响另一边
  expect(mergeMiningStates('{bad', ahead)).toMatchObject({ cursorMs: A + 9 * step });
});
it('reconciles a lost or rolled-back state from the mined fish in the cabin: resumes right after the last mined anchor', () => {
  const A = MINING_START_MS, step = MINING_STEP_MS;
  const first = acceptMinedAnchor({ ...newMiningState(), enabled: true }, [fish('AAAUSDT', A - 1000)], A, A + 1);
  const later = acceptMinedAnchor({ ...first.state, cursorMs: A + 5 * step }, [fish('BBBUSDT', A + 5 * step - 1000)], A + 5 * step, A + 5 * step + 1);
  const cabin = [...first.added, ...later.added, fish('MANUALUSDT', A)];
  const lost = { ...newMiningState(), enabled: true };
  const fixed = reconcileMiningWithFish(lost, cabin);
  expect(fixed).toMatchObject({ cursorMs: A + 6 * step, anchorsDone: 6, mined: 2, lastAnchorMs: A + 5 * step, enabled: true });
  expect(fixed.minedKeys).toEqual([...first.added, ...later.added].map(fishCatchKey));
  // 已经接上了就原样返回（不重复存、不倒退）
  expect(reconcileMiningWithFish(fixed, cabin)).toBe(fixed);
  const ahead = { ...fixed, cursorMs: A + 20 * step };
  expect(reconcileMiningWithFish(ahead, cabin)).toBe(ahead);
  expect(reconcileMiningWithFish(lost, [fish('MANUALUSDT', A)])).toBe(lost);
});
it('saving stamps savedAt so a later save wins the settings on merge', () => {
  saveMiningState({ ...newMiningState(), enabled: true }, 1234);
  expect(readMiningState().savedAt).toBe(1234);
});

it('resolves the documented old DSP a/az naming mismatch without changing formulas, periods or thresholds',async()=>{
 const {DRIFT_SPEED_Z_DEF}=await import('@/lib/deepDig/features');
 const {fishFeatureDefinitions}=await import('@/lib/fish/features');
 const {resolveMiningRuleAliases}=await import('@/lib/fish/mining');
 const old={...DRIFT_SPEED_Z_DEF,formula:DRIFT_SPEED_Z_DEF.formula.replace('az = ema','a = ema')};
 const prepared=fishFeatureDefinitions([old]),before=JSON.stringify(prepared),rules=LEGACY_FISH_DEFAULT_RULES.map(r=>({...r}));
 const fixed=resolveMiningRuleAliases(rules,prepared);
 expect(fixed.rules[3]).toMatchObject({featureId:'drift-speed-z',statistic:'avg_a',threshold:'0.15'});
 expect(fixed.repairs).toEqual([expect.stringContaining('算法 4')]);
 expect(rules[3].statistic).toBe('avg_az');expect(JSON.stringify(prepared)).toBe(before);
 const custom=fishFeatureDefinitions([{...old,formula:old.formula+'\navg_az = avg(a, 48)'}]);
 expect(resolveMiningRuleAliases(rules,custom).repairs).toEqual([]);
 expect(resolveMiningRuleAliases(rules,fishFeatureDefinitions([DRIFT_SPEED_Z_DEF])).repairs).toEqual([]);
});


it('retires all saved old mining requirements once, preserving progress, pause, scope and archived keys',()=>{
 const old={...newMiningState(),presetRevision:undefined,enabled:false,cursorMs:MINING_START_MS+93*MINING_STEP_MS,anchorsDone:93,mined:220,minedKeys:['historical'],target:500,
  rules:LEGACY_FISH_DEFAULT_RULES.map(r=>({...r})),selection:{exchanges:['binance'],includeDuplicates:false},errorKind:'configuration' as const,lastError:'算法 4 统计量已不存在',retryCount:4};
 const upgraded=normalizeMiningState(old)!;
 expect(upgraded.rules).toEqual(currentDefaultRules());
 expect(upgraded).toMatchObject({enabled:false,cursorMs:old.cursorMs,anchorsDone:93,mined:220,minedKeys:['historical'],target:500,selection:old.selection,lastError:'',retryCount:0});
 saveMiningState(old);expect(readMiningState().rules).toEqual(currentDefaultRules());
 const edited={...readMiningState(),rules:[{...currentDefaultRules()[0],threshold:'0.06'}]};saveMiningState(edited);
 expect(readMiningState().rules).toEqual(edited.rules);
 const staleCloud={...old,savedAt:Date.now()+1000};
 expect((mergeMiningStates(edited,staleCloud) as FishMiningState).rules).toEqual(currentDefaultRules());
});
it('does not drop a network cooldown while upgrading old requirements',()=>{
 const state=normalizeMiningState({...newMiningState(),presetRevision:undefined,errorKind:'transient',lastError:'网络中断',retryAt:12345,retryCount:3})!;
 expect(state.rules).toEqual(currentDefaultRules());expect(state).toMatchObject({lastError:'网络中断',retryAt:12345,retryCount:3});
});

it('recovers progress only from fish and snapshots of the active mining round', () => {
  const startMs = MINING_START_MS, far = startMs + 9 * MINING_STEP_MS;
  const older = acceptMinedAnchor(newMiningState(), [fish('OLDUSDT', far - 1000)], far, far + 1);
  const current = { ...newMiningState(), enabled: true, savedAt: 10, round: { id: 'new', startedAt: 10 } };
  const oldSnapshot = { ...older.state, savedAt: 100, round: { id: 'old', startedAt: 9 } };
  expect(mergeMiningStates(oldSnapshot, current)).toMatchObject({ round: current.round, cursorMs: startMs, mined: 0 });
  expect(mergeMiningStates(current, older.state)).toMatchObject({ round: current.round, cursorMs: startMs, mined: 0 });
  expect(reconcileMiningWithFish(current, older.added)).toBe(current);

  const fresh = acceptMinedAnchor(current, [fish('NEWUSDT', startMs - 1000)], startMs, startMs + 1);
  expect(reconcileMiningWithFish(current, [...older.added, ...fresh.added])).toMatchObject({
    round: current.round, cursorMs: startMs + MINING_STEP_MS, mined: 1,
  });
  expect(mergeMiningStates(current, fresh.state)).toMatchObject({ cursorMs: startMs + MINING_STEP_MS, mined: 1 });
});

it('keeps a restarted round isolated from subsequent writes by an older app build', () => {
  const legacy = { ...newMiningState(), enabled: true, cursorMs: MINING_START_MS + 10 * MINING_STEP_MS, mined: 100 };
  saveMiningState(legacy);
  expect(readMiningState().cursorMs).toBe(legacy.cursorMs);

  const restart = { ...newMiningState(), enabled: true, round: { id: 'new', startedAt: 10 } };
  saveMiningState(restart);
  expect(JSON.parse(localStorage.getItem(miningKey())!).cursorMs).toBe(legacy.cursorMs);
  saveMiningState({ ...legacy, cursorMs: legacy.cursorMs + MINING_STEP_MS, mined: 150 });
  expect(readMiningState()).toMatchObject({ round: restart.round, cursorMs: restart.startMs, mined: 0 });
});

it('keeps a manual stop through stale checkpoints in either merge order, but allows a newer round', () => {
  const active = {...newMiningState(), enabled:true, savedAt:30, retryAt:200, round:{id:'same',startedAt:1}};
  const stopped = {...active, enabled:false, stopped:true as const, savedAt:20};
  for (const [a,b] of [[active,stopped],[stopped,active]]) {
    expect(mergeMiningStates(a,b)).toMatchObject({enabled:false,stopped:true,retryAt:null});
  }
  const next = {...active,round:{id:'new',startedAt:40}};
  expect(mergeMiningStates(stopped,next)).toMatchObject({enabled:true, round:next.round});
  expect((mergeMiningStates(stopped,next) as FishMiningState).stopped).toBeUndefined();
});
