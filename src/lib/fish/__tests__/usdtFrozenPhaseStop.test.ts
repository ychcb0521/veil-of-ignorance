import { describe, expect, it } from 'vitest';
import { frozenLimitedStopPct } from '../../../../scripts/usdt-frozen-phase-stop';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { mirrorHardStopStage } from '../qualityMirrorHardStopStages';
import { LIMITED_STATIC_DRAWDOWN_VETO_VERSION, type QualityHoldingVeto } from '../qualityVeto';
import { NATIVE_STOP_TEMPLATE_LINES_VERSION, NATIVE_STOP_TIGHTEST_VERSION } from '../usdtNativeStop';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '../qualityStaticDrawdownSell';

function limit(pct: number, stage: 'before' | 'after'): QualityHoldingVeto {
  return {id:stage,label:stage,enabled:true,kind:'static-drawdown',direction:'>=',threshold:pct,
    limitedStaticVersion:LIMITED_STATIC_DRAWDOWN_VETO_VERSION,mirrorStage:mirrorHardStopStage(stage)};
}
const plan = {...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',6,[]),
  nativeStopVersion:NATIVE_STOP_TEMPLATE_LINES_VERSION,holdingVetoes:[limit(2.75,'before'),limit(4,'after')]};

describe('frozen limited-drawdown exchange projection', () => {
  it('uses the exact active frozen threshold across the first mirror fill', () => {
    const original=JSON.stringify(plan);
    expect(frozenLimitedStopPct(plan,0,false)).toBe(2.75);
    expect(frozenLimitedStopPct(plan,0,true)).toBe(4);
    expect(JSON.stringify(plan)).toBe(original);
  });
  it('honors a replacement veto stage after an addition', () => {
    const staged={...plan,vetoStageMode:'replace' as const,vetoStages:[{afterAdditions:1,conditions:[limit(2,'after')]}]};
    expect(frozenLimitedStopPct(staged,1,false)).toBeUndefined();
    expect(frozenLimitedStopPct(staged,1,true)).toBe(2);
  });
  it('preserves old native-stop implementations and ignores disabled or unversioned limits', () => {
    for(const version of [undefined,NATIVE_STOP_TIGHTEST_VERSION])
      expect(frozenLimitedStopPct({...plan,nativeStopVersion:version},0,false)).toBeUndefined();
    const disabled={...limit(1,'before'),enabled:false};
    const legacy={...limit(1,'before'),limitedStaticVersion:undefined};
    expect(frozenLimitedStopPct({...plan,holdingVetoes:[disabled,legacy]},0,false)).toBeUndefined();
  });
});
