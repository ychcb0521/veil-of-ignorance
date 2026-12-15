export const CAPTURE_FLOW_VERSION = 'capture-flow-5m-v1' as const;

export const A45_VERSION = 'capture-a45-dual-ctba-v1' as const;
export const A45_MARGIN_VERSION = 'instant-a45-v5-drawdown-v1' as const;
export const A45_X3_VERSION = 'capture-a45-dual-ctba-x3-v2' as const;
export const A45_X3_MARGIN_VERSION = 'instant-a45-v5-drawdown-x3-v2' as const;
export const A45_FULL_VERSION = 'capture-a45-dual-ctba-x3-full-v3' as const;
export const A45_FULL_MARGIN_VERSION = 'instant-a45-v5-x3-full-v3' as const;
export type A45Version = typeof A45_VERSION | typeof A45_X3_VERSION | typeof A45_FULL_VERSION;
export type A45Sizing = typeof A45_MARGIN_VERSION | typeof A45_X3_MARGIN_VERSION | typeof A45_FULL_MARGIN_VERSION;
export function isA45Version(version: unknown): version is A45Version {
  return version === A45_VERSION || version === A45_X3_VERSION || version === A45_FULL_VERSION;
}
export interface A45Admission {
  version: A45Version;
  signalAt: number;
  otherCoins: number;
  supplemental: boolean;
}

export interface CaptureFlowSettings {
  version: typeof CAPTURE_FLOW_VERSION | A45Version;
  sizing?: A45Sizing;
  cba: boolean;
  mode: 'protect' | 'h6';
  ctba: boolean;
  crowd: boolean;
  minutes: number;
  coins: number;
}

export const initialCaptureFlow: Readonly<CaptureFlowSettings> = Object.freeze({
  version: CAPTURE_FLOW_VERSION, cba: false, mode: 'protect', ctba: false,
  crowd: false, minutes: 60, coins: 3,
});

// A fixed policy with its own version. Old clients cannot validate it as a crowd veto.
export const a45CaptureFlow: Readonly<CaptureFlowSettings> = Object.freeze({
  version:A45_VERSION, sizing:A45_MARGIN_VERSION, cba:true, mode:'protect', ctba:true, crowd:true, minutes:45, coins:3,
});
export const a45X3CaptureFlow: Readonly<CaptureFlowSettings> = Object.freeze({
  ...a45CaptureFlow, version:A45_X3_VERSION, sizing:A45_X3_MARGIN_VERSION,
});
export const a45FullCaptureFlow: Readonly<CaptureFlowSettings> = Object.freeze({
  ...a45X3CaptureFlow, version:A45_FULL_VERSION, sizing:A45_FULL_MARGIN_VERSION,
});
export function validateCaptureFlow(v: CaptureFlowSettings) {
  if (isA45Version(v?.version)) {
    const expected = v.version === A45_FULL_VERSION ? a45FullCaptureFlow : v.version === A45_X3_VERSION ? a45X3CaptureFlow : a45CaptureFlow;
    if (Object.keys(v).length !== Object.keys(expected).length ||
        Object.entries(expected).some(([k,value]) => v[k as keyof CaptureFlowSettings] !== value))
      throw Error('方案 A 的首仓条件或仓位版本不匹配');
    return v;
  }
  if (v?.sizing!==undefined) throw Error('旧版首仓规则不支持此仓位策略');
  if (v?.version !== CAPTURE_FLOW_VERSION || !['protect','h6'].includes(v.mode) ||
      ![v.cba,v.ctba,v.crowd].every(x=>typeof x==='boolean'))
    throw Error('首仓过滤版本或条件无法识别');
  if (!Number.isSafeInteger(v.minutes) || v.minutes<=0 || !Number.isSafeInteger(v.minutes*60_000) ||
      !Number.isSafeInteger(v.coins) || v.coins<=0)
    throw Error('市场拥挤度的窗口分钟数和币种数须为正整数');
  return v;
}

export function activeCaptureFlow(v?:CaptureFlowSettings) {
  if (v === undefined) return;
  validateCaptureFlow(v);
  if (v.cba || v.ctba || v.crowd) return v;
}

// Omit untouched defaults to keep old settings and template shapes intact.
// Choices made while a checkbox is off are still part of a user's draft.
export function captureFlowFields(v?: CaptureFlowSettings): {flow?:CaptureFlowSettings} {
  if (v === undefined || (!activeCaptureFlow(v) && v.mode==='protect' && v.minutes===60 && v.coins===3)) return {};
  return {flow:v};
}
