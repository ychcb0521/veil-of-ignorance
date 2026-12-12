// 【用户要求】2026-12-12 交易所止损镜像前取限制静态最大回撤（执行端 1095 起）：网页提示与在役执行端版本提醒。
import { describe, expect, it } from 'vitest';
import { frozenLimitedStopPct } from '../../../../scripts/usdt-frozen-phase-stop';
import { executorBuildNumber } from '../executorWatchdog';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { mirrorHardStopStage } from '../qualityMirrorHardStopStages';
import { persistentStaticStopPct, STATIC_DRAWDOWN_SELL_CHOICE } from '../qualityStaticDrawdownSell';
import { LIMITED_STATIC_DRAWDOWN_VETO_VERSION, type QualityHoldingVeto } from '../qualityVeto';
import { assessUsdtLiveCompatibility, MIRROR_PHASE_LIMITED_STOP_NOTE, mirrorPhaseLimitedStopExecutorWarning, wantsMirrorPhaseLimitedStop } from '../usdtLiveCompatibility';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION, tightestNativeStop } from '../usdtNativeStop';

// 监测_20261211_D 的两条静态回撤：镜像前限制静态最大回撤 3%，全程持仓过程静态最大回撤 3.5%。
const before: QualityHoldingVeto = {id:'before',label:'限制静态最大回撤',enabled:true,kind:'static-drawdown',direction:'>=',threshold:3,
  limitedStaticVersion:LIMITED_STATIC_DRAWDOWN_VETO_VERSION,mirrorStage:mirrorHardStopStage('before')};
const whole: QualityHoldingVeto = {id:'whole',label:'持仓过程静态最大回撤',enabled:true,kind:'static-drawdown',direction:'>=',threshold:3.5};
const plan = {...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',6,[]),nativeStopVersion:NATIVE_STOP_TEMPLATE_LINES_VERSION,holdingVetoes:[before,whole]};
const ENTRY = 0.0012048894170311004, TICK = 0.000001;

describe('mirror-phase limited drawdown on the exchange stop', () => {
  it('DOODUSDT: the old persistent-only path gives 3.5%, the 1095+ path gives 3% before and 3.5% after the mirror fill', () => {
    expect(persistentStaticStopPct(plan)).toBe(3.5);
    expect(tightestNativeStop([{source:'entry-static',price:ENTRY*(1-3.5/100),round:'down'}],TICK)?.trigger).toBe(0.001162);
    const stopAt = (mirrored: boolean) => {
      const limited = frozenLimitedStopPct(plan,0,mirrored);
      return tightestNativeStop([{source:'limited-static',price:limited&&ENTRY*(1-limited/100),round:'up'},
        {source:'entry-static',price:ENTRY*(1-persistentStaticStopPct(plan)!/100),round:'up'},{source:'template-line',price:0.001132,round:'down'}],TICK);
    };
    expect(frozenLimitedStopPct(plan,0,false)).toBe(3);
    expect(stopAt(false)).toEqual({trigger:0.001169,source:'limited-static'});
    expect(frozenLimitedStopPct(plan,0,true)).toBeUndefined();
    expect(stopAt(true)).toEqual({trigger:0.001163,source:'entry-static'});
  });
  it('explains the requirement only for templates that use it and warns when the running executor is older than 1095', () => {
    expect(wantsMirrorPhaseLimitedStop(plan)).toBe(true);
    expect(assessUsdtLiveCompatibility(plan).warnings).toContain(MIRROR_PHASE_LIMITED_STOP_NOTE);
    expect(assessUsdtLiveCompatibility(plan,1068).warnings.join()).toContain('在役执行端 1068 低于 1095');
    expect(assessUsdtLiveCompatibility(plan,1099).warnings.join()).not.toContain('在役执行端');
    const plain = {...plan,holdingVetoes:[whole]};
    expect(wantsMirrorPhaseLimitedStop(plain)).toBe(false);
    expect(assessUsdtLiveCompatibility(plain,1068).warnings).not.toContain(MIRROR_PHASE_LIMITED_STOP_NOTE);
    for (const nativeStopVersion of [undefined,NATIVE_STOP_TIGHTEST_VERSION])
      expect(wantsMirrorPhaseLimitedStop({...plan,nativeStopVersion})).toBe(false);
    expect(wantsMirrorPhaseLimitedStop({...plan,holdingVetoes:[{...before,enabled:false},whole]})).toBe(false);
  });
  it('reads the executor build from the watchdog heartbeat stamp', () => {
    expect(executorBuildNumber('veil-build:2026-12-11-1068')).toBe(1068);
    expect(executorBuildNumber('1068')).toBeUndefined();
    expect(executorBuildNumber(undefined)).toBeUndefined();
    expect(mirrorPhaseLimitedStopExecutorWarning(undefined)).toBeUndefined();
    expect(mirrorPhaseLimitedStopExecutorWarning(1095)).toBeUndefined();
    expect(mirrorPhaseLimitedStopExecutorWarning(1094)).toContain('请切换');
  });
});
