import { requiredCount } from './triggerCount';
/**
 * 【用户要求】2026-11-02 加仓否决（不再加仓）：持仓期间已出现明显长上影线、向下大插针、进入高震荡、冲高回落未收复时，
 * 新 C 出现也不加——ONTUSDT 第 3 次、STRKUSDT 第 2、3 次加仓都加在这类形态之后，扫损成了必然。
 * 只看加仓那一刻已收盘的 5 分钟 K 线；ATR 为 5 分钟 ATR(14)（Wilder，与加仓 K 同一序列）。任一条成立即这次不加，继续等下一个新 C。
 */
import { DBL5_GUARD_DEFAULTS, DBL5_GUARD_VERSION, DBL5_RETEST_GUARD_VERSION, DBL5_PROFILES, dbl5ConfigHash, dbl5GuardVersion, dbl5Parameters, withDbl5GuardVersion, type Dbl5Config, type Dbl5GuardVersion } from '../dbl5m';
import {BOX_BREAK_VERSION,defaultBoxBreak,freezeBoxStop,validateBoxStop,boxStopIdentity,boxStopAlgorithmLabel,type BoxStopRule} from './qualityBoxStop';
import { DBL5_MARKET_RULE_VERSION } from '../dbl5mMarketRules';
import { DOUBLE_DROP_VERSION, doubleDropState } from './qualityDoubleDrop';
import {ENTRY_STALL_TURN_5M_VERSION,PULLBACK_NEW_HIGH_5M_VERSION,defaultEntryStallTurn5m,validateEntryStallTurn5m} from './preEntryStallTurn5m';
/** 2026-11-09：长下影线独立版本；与长上影线对称，原有规则及身份不变。 */
export const LOWER_WICK_VETO_VERSION = 'addition-lower-wick-v1' as const;
export const VETO_HISTORY_VERSION = 'addition-veto-history-v1' as const;
import type { QualityBuyFilter } from './quality';
import type { QualityOperator } from './qualityVeto';
export const INDICATOR_ENTRY_VETO_VERSION = 'closed-indicator-entry-veto-v1' as const;
export type EntryVetoMetric = Pick<QualityBuyFilter, 'label' | 'metric' | 'snapshot' | 'triggerCount'> & {
  version: typeof INDICATOR_ENTRY_VETO_VERSION;
  direction: QualityOperator;
  threshold: number;
};
export const CBA_WEAK_VETO_VERSION = 'cba-weak-first-fill-5m-v1' as const;
export type AdditionEntryVetoKind = 'cba-weak' | 'indicator' | 'upper-wick' | 'lower-wick' | 'lower-spike' | 'volatility' | 'pullback' | 'pullback-atr' | 'fast-drop' | 'double-drop' | 'stall-turn' | 'pullback-new-high' | 'guard-distance' | 'box-break';
export const BOX_BREAK_VETO_VERSION='addition-holding-box-break-v1' as const;
export interface BoxBreakVetoConfig {version:typeof BOX_BREAK_VETO_VERSION;rule:BoxStopRule}
export const defaultBoxBreakVeto=():BoxBreakVetoConfig=>({version:BOX_BREAK_VETO_VERSION,rule:defaultBoxBreak([],DBL5_RETEST_GUARD_VERSION)});
export function boxBreakVetoIdentity(config:BoxBreakVetoConfig) {
  const rule=config.rule,parameters=rule.structure.definition.DBL5_config;
  const stable=parameters?{...rule,structure:{...rule.structure,definition:{...rule.structure.definition,DBL5_config:Object.fromEntries(Object.keys(parameters).sort().map(k=>[k,parameters[k as keyof typeof parameters]]))}}}:rule;
  return [config.version,boxStopIdentity(stable)];
}
export function freezeBoxBreakVeto(config:BoxBreakVetoConfig):BoxBreakVetoConfig {
  validateAdditionVetoes([{kind:'box-break',enabled:true,boxBreak:config}]);
  return {...config,rule:freezeBoxStop(structuredClone(config.rule))};
}
export const GUARD_DISTANCE_VETO_VERSION = 'guard-distance-veto-v1' as const;
export const GUARD_DISTANCE_1H_VETO_VERSION='guard-distance-1h-v1' as const;
export interface GuardDistanceConfig {
  version: typeof GUARD_DISTANCE_VETO_VERSION | typeof GUARD_DISTANCE_1H_VETO_VERSION;
  boxVersion: typeof DBL5_PROFILES['5m'|'1h']['version'];
  guardVersion: Dbl5GuardVersion;
  parameters: Dbl5Config;
}
export function guardDistanceConfig(version: Dbl5GuardVersion = DBL5_GUARD_VERSION, previous?: Dbl5Config, timeframe:'5m'|'1h'=previous?.timeframe==='1h'?'1h':'5m'): GuardDistanceConfig {
  const { guard_trend_atr, guard_range_atr, guard_range_closes } = DBL5_GUARD_DEFAULTS;
  const parameters = dbl5Parameters(withDbl5GuardVersion({ guard_trend_atr, guard_range_atr, guard_range_closes, ...previous, ...(timeframe==='1h'?{timeframe}:{}) }, version));
  return { version: timeframe==='1h'?GUARD_DISTANCE_1H_VETO_VERSION:GUARD_DISTANCE_VETO_VERSION, boxVersion: DBL5_PROFILES[timeframe].version, guardVersion: version, parameters };
}
export const isFiveMinuteShapeVeto=(v:Pick<QualityAdditionEntryVeto,'kind'>)=>v.kind==='stall-turn'||v.kind==='pullback-new-high';
/** 持仓期间急跌：任意 minutes 分钟内跌幅 ≥ pct%（与硬性终止「N 分钟内跌幅」同口径：窗口首根开盘 → 末根收盘）。 */
export interface FastDropWindow { minutes: number; pct: number }
export interface QualityAdditionEntryVeto {
  kind: AdditionEntryVetoKind; enabled: boolean; flowVersion?: typeof CBA_WEAK_VETO_VERSION;
  /** Opt-in rolling history before each decision; independent of entry/retry origin. */
  historyHours?: number;
  /** 回看根数（5 分钟）：长上影线 / 长下影线 / 下插针。 */
  lookbackBars?: number;
  /** ATR 倍数：上影 / 下影长度、冲高回落幅度。 */
  atr?: number;
  /** 上影或下影占整根振幅的最小比例（%）；高震荡：ATR 相对 6 小时中位数的倍数。 */
  ratio?: number;
  /** 下插针：最低价低于前一根收盘的百分比。 */
  pct?: number;
  /** 高震荡：效率比 ER(24) 上限（来回多、净涨少）。 */
  er?: number;
  /** 持仓期间急跌：几组「N 分钟内跌 ≥ X%」，任一组曾出现即否决。 */
  windows?: FastDropWindow[];
  /** 【用户要求】2026-11-02 冲高回落：ATR 倍数与回落百分比（pct）都填时的组合方式，默认「且」。 */
  join?: 'and' | 'or';
  /** 【用户要求】2026-11-03 冲高回落（含仅 ATR）：触发后锁住——收复当时的持仓最高点（5 分钟收盘 ≥ 该价）之前，之后的新 C 都不加仓。 */
  sticky?: boolean;
  indicator?: EntryVetoMetric;
  guardDistance?: GuardDistanceConfig;
  boxBreak?:BoxBreakVetoConfig;
  riseMinutes?:number; risePct?:number; stallMinutes?:number; maxProgressPct?:number; turnMinutes?:number;
}
export const ADDITION_VETO_DEFAULTS: Record<AdditionEntryVetoKind, QualityAdditionEntryVeto> = {
  'upper-wick': { kind: 'upper-wick', enabled: false, lookbackBars: 12, atr: 1.5, ratio: 60 },
  'lower-wick': { kind: 'lower-wick', enabled: false, lookbackBars: 12, atr: 1.5, ratio: 60 },
  'lower-spike': { kind: 'lower-spike', enabled: false, lookbackBars: 12, atr: 2, pct: 3 },
  volatility: { kind: 'volatility', enabled: false, ratio: 1.8, er: .25 },
  // 【用户要求】2026-11-03 默认值按「组合算法1」44 场回放定：回落 ≥2.5 ATR 且 ≥4% 只改善不伤大单（单用 2.5 ATR 会把 SAPIEN +3936 砍到 +533）；可修改
  pullback: { kind: 'pullback', enabled: false, atr: 2.5, pct: 4, join: 'and' },
  // 【用户要求】2026-11-03 另设一条「冲高回落 · 仅 ATR」：回放里胜率明显更高（但会砍掉 SAPIEN 这类大单），与上一条各自勾选
  'pullback-atr': { kind: 'pullback-atr', enabled: false, atr: 2.5 },
  // 【用户要求】2026-11-02 持仓期间曾出现任意 1 分钟跌超 5%、5 分钟超 7%、10 分钟超 10% 等，就不再加仓（PENGU 第 3 次加仓前那根长红线）
  'fast-drop': { kind: 'fast-drop', enabled: false, windows: [{ minutes: 1, pct: 5 }, { minutes: 5, pct: 7 }, { minutes: 10, pct: 10 }] },
  'double-drop': { kind:'double-drop', enabled:false,atr:2.5,pct:4,join:'and' },
  'stall-turn': {kind:'stall-turn',enabled:false,historyHours:6,riseMinutes:60,risePct:1,stallMinutes:15,maxProgressPct:20,turnMinutes:10},
  'pullback-new-high': {kind:'pullback-new-high',enabled:false,historyHours:6,pct:3},
  'guard-distance': {kind:'guard-distance', enabled:false, atr:3},
  'box-break': {kind:'box-break',enabled:false},
  'cba-weak':{kind:'cba-weak',enabled:false},
  indicator: {kind:'indicator',enabled:false},
};
export const ADDITION_VETO_KINDS = Object.keys(ADDITION_VETO_DEFAULTS) as AdditionEntryVetoKind[];
export const ADDITION_VETO_LABELS: Record<AdditionEntryVetoKind, string> = { 'cba-weak':'CBA 弱势否决', indicator:'算法否决', 'upper-wick': '长上影线', 'lower-wick': '长下影线', 'lower-spike': '向下大插针', volatility: '高震荡', pullback: '冲高回落', 'pullback-atr': '冲高回落·仅ATR', 'fast-drop': '持仓期间急跌', 'double-drop':'二次急跌未收复', 'stall-turn':'滞涨转弱（5分钟）','pullback-new-high':'猛烈回调未创新高（5分钟）', 'guard-distance':'距 DBL-5 防守线过远', 'box-break':'持仓期间箱体断裂' };
export const activeAdditionVetoes = (vetoes?: readonly QualityAdditionEntryVeto[]) => (vetoes ?? []).filter(v => v.enabled);
export function additionVetoLabel(v: QualityAdditionEntryVeto): string {
  const label=v.historyHours!=null?baseVetoLabel({...v,lookbackBars:Math.ceil(v.historyHours*12)}).replace(/持仓/g,'历史窗口'):baseVetoLabel(v);
  return label + ((v.kind === 'pullback' || v.kind === 'pullback-atr') && v.sticky ? '，未收复最高点前不再加仓' : '') + (v.historyHours!=null?` · 历史回看 ${v.historyHours} 小时`:'');
}
function baseVetoLabel(v: QualityAdditionEntryVeto): string {
  if(v.kind==='cba-weak')return '5 分钟 CBA ≤ 自身 avg₂';
  if(v.kind==='indicator' && v.indicator) return `${v.indicator.label} ${v.indicator.direction} ${v.indicator.threshold}${v.indicator.snapshot.unit ?? ''}`;
  if(v.kind==='box-break')return `持仓期间箱体断裂（${v.boxBreak?boxStopAlgorithmLabel(v.boxBreak.rule):'DBL-5'} 原生红叉确认后不再加仓）`;
  if(v.kind==='guard-distance')return `${ADDITION_VETO_LABELS[v.kind]}（高出 > ${v.atr} ATR）`;
  if(v.kind==='stall-turn')return `滞涨转弱（5分钟）：上涨${v.riseMinutes}分钟 → 滞涨${v.stallMinutes}分钟 → 转弱${v.turnMinutes}分钟`;
  if(v.kind==='pullback-new-high')return `猛烈回调未创新高（5分钟）：回调 ≥ ${v.pct}%，须收盘严格突破冻结前高才恢复`;
  const d = { ...ADDITION_VETO_DEFAULTS[v.kind], ...v };
  if(v.kind==='double-drop')return `二次急跌未收复前高：回落 ${pullbackText(v)}，两次独立急跌后，5 分钟收盘收复前高才恢复`;
  return v.kind === 'upper-wick' ? `长上影线：近 ${d.lookbackBars} 根内上影 ≥ ${d.atr} ATR 且占整根 ≥ ${d.ratio}%`
    : v.kind === 'lower-wick' ? `长下影线：近 ${d.lookbackBars} 根内下影 ≥ ${d.atr} ATR 且占整根 ≥ ${d.ratio}%`
    : v.kind === 'lower-spike' ? `向下大插针：近 ${d.lookbackBars} 根内下影 ≥ ${d.atr} ATR 或低于前收 ≥ ${d.pct}%`
      : v.kind === 'volatility' ? `高震荡：ATR ≥ 6 小时中位 ${d.ratio} 倍 或 ER(24) ≤ ${d.er}`
        : v.kind === 'pullback-atr' ? `冲高回落（仅 ATR）：距持仓最高点回落 ≥ ${d.atr} ATR`
        : v.kind === 'fast-drop' ? `持仓期间急跌：${(d.windows ?? []).map(w => `${w.minutes} 分钟内跌 ≥ ${w.pct}%`).join(' 或 ')}`
        : `冲高回落：距持仓最高点回落 ${pullbackText(pullbackParams(v))}`;
}
/** 冲高回落实际用的门槛：ATR 与百分比都没填（旧数据）时沿用默认 2 ATR；填了哪个就只用哪个，不再补默认值。 */
/** 早期只存了开关、没存门槛的冲高回落按当时的 2 ATR 读，默认值改了也不影响旧方案。 */
const LEGACY_PULLBACK_ATR = 2;
export const pullbackParams = (raw: QualityAdditionEntryVeto): QualityAdditionEntryVeto => raw.atr == null && raw.pct == null ? { ...raw, atr: LEGACY_PULLBACK_ATR } : { ...raw, join: raw.atr != null && raw.pct != null ? raw.join ?? 'and' : undefined };
/** 冲高回落的门槛文字：≥ a ATR、≥ x%，或两者「且 / 或」。 */
const pullbackText = (d: QualityAdditionEntryVeto) => [d.atr != null ? `≥ ${d.atr} ATR` : '', d.pct != null ? `≥ ${d.pct}%` : ''].filter(Boolean).join(d.join === 'or' ? ' 或 ' : ' 且 ');
export function validateAdditionVetoes(vetoes?: readonly QualityAdditionEntryVeto[]) {
  for (const v of activeAdditionVetoes(vetoes)) {
    if (!ADDITION_VETO_KINDS.includes(v.kind)) throw new Error('加仓否决条件类型无效');
    if (v.kind==='cba-weak') {
      if(v.flowVersion!==CBA_WEAK_VETO_VERSION || v.historyHours!=null)throw Error('CBA 弱势否决版本或范围无效');
      continue;
    }
    if (v.kind === 'indicator') {
      const metric = v.indicator;
      if(metric)requiredCount(metric);
      if (metric?.version !== INDICATOR_ENTRY_VETO_VERSION || !metric.snapshot?.definitionKey || !metric.metric ||
          !['<','<=','>','>='].includes(metric.direction) || !Number.isFinite(metric.threshold)) throw Error('算法否决的公式、比较方式或阈值无效');
      continue;
    }
    if(v.kind==='box-break'){
      if(v.historyHours!=null||v.boxBreak?.version!==BOX_BREAK_VETO_VERSION||v.boxBreak?.rule?.version!==BOX_BREAK_VERSION)throw Error('持仓期间箱体断裂：缺少独立的冻结执行版本，或误用了其他扫描范围');
      validateBoxStop(v.boxBreak.rule);
      continue;
    }
    if (v.kind === 'guard-distance') {
      if (v.atr == null || !Number.isFinite(v.atr) || v.atr <= 0) throw Error('距 DBL-5 防守线过远：ATR 倍数须为大于 0 的有限数字');
      const config = v.guardDistance;
      const timeframe=config?.parameters?.timeframe;
      if (v.historyHours != null || !config || (timeframe!=='5m'&&timeframe!=='1h')
        || config.version !== (timeframe==='1h'?GUARD_DISTANCE_1H_VETO_VERSION:GUARD_DISTANCE_VETO_VERSION)
        || config.boxVersion!==DBL5_PROFILES[timeframe].version
        || ![config.parameters.n, config.parameters.window_minutes, config.parameters.guard_trend_atr,
          config.parameters.guard_range_atr, config.parameters.guard_range_closes].every(Number.isFinite)) {
        throw Error('距 DBL-5 防守线过远：缺少可执行的冻结版本或参数');
      }
      if (dbl5GuardVersion(dbl5Parameters(config.parameters)) !== config.guardVersion) {
        throw Error('距 DBL-5 防守线过远：防守线版本与冻结参数不一致');
      }
      continue;
    }
    if(isFiveMinuteShapeVeto(v)){
      validateEntryStallTurn5m({...defaultEntryStallTurn5m(),historyHours:v.historyHours!,...(v.kind==='stall-turn'?{riseMinutes:v.riseMinutes!,risePct:v.risePct!,stallMinutes:v.stallMinutes!,maxProgressPct:v.maxProgressPct!,turnMinutes:v.turnMinutes!,pullback:undefined}:{pullback:{enabled:true,pct:v.pct!}})});continue;
    }
    const d = { ...ADDITION_VETO_DEFAULTS[v.kind], ...v }, bad = (x: number | undefined, lo: number, hi: number) => x == null || !Number.isFinite(x) || x < lo || x > hi;
    if(v.historyHours!=null&&(!Number.isFinite(v.historyHours)||v.historyHours<1/12||v.historyHours>720))throw Error('否决历史回看须为 5 分钟至 720 小时');
    if(v.kind==='double-drop'){
      if(v.atr==null&&v.pct==null)throw Error('二次急跌：请填写 ATR 倍数或回落百分比');
      if(v.atr!=null&&(bad(v.atr,0,50)||v.atr===0))throw Error('二次急跌：ATR 倍数须大于 0 且不超过 50');
      if(v.pct!=null&&(bad(v.pct,0,100)||v.pct===0))throw Error('二次急跌：回落百分比须大于 0 且不超过 100%');
      if(v.join!=null&&!['and','or'].includes(v.join))throw Error('二次急跌：组合方式无效');
      continue;
    }
    if ((v.kind === 'upper-wick' || v.kind === 'lower-wick' || v.kind === 'lower-spike') && (bad(d.lookbackBars, 1, 288) || !Number.isInteger(d.lookbackBars))) throw new Error(`${ADDITION_VETO_LABELS[v.kind]}：回看根数须为 1–288 的整数`);
    if (v.kind === 'fast-drop') { if (!d.windows?.length) throw new Error('持仓期间急跌：至少填一组「N 分钟内跌幅」'); for (const w of d.windows) if (bad(w.minutes, 1, 240) || !Number.isInteger(w.minutes) || bad(w.pct, 0, 100)) throw new Error('持仓期间急跌：分钟须为 1–240 的整数，跌幅须为 0–100%'); continue; }
    if (v.kind === 'pullback') {
      const d = pullbackParams(v);
      if (d.atr == null && d.pct == null) throw new Error('冲高回落：ATR 倍数与回落百分比至少填一项');
      if (d.atr != null && bad(d.atr, 0, 50)) throw new Error('冲高回落：ATR 倍数须为 0–50 的数字');
      if (d.pct != null && bad(d.pct, 0, 100)) throw new Error('冲高回落：回落百分比须为 0–100%');
      if (d.join != null && d.join !== 'and' && d.join !== 'or') throw new Error('冲高回落：组合方式无效');
      continue;
    }
    if (v.kind !== 'volatility' && bad(d.atr, 0, 50)) throw new Error(`${ADDITION_VETO_LABELS[v.kind]}：ATR 倍数须为 0–50 的数字`);
    if (v.kind === 'upper-wick' && bad(d.ratio, 0, 100)) throw new Error('长上影线：上影占比须为 0–100%');
    if (v.kind === 'lower-wick' && bad(d.ratio, 0, 100)) throw new Error('长下影线：下影占比须为 0–100%');
    if (v.kind === 'lower-spike' && bad(d.pct, 0, 100)) throw new Error('向下大插针：跌幅须为 0–100%');
    if (v.kind === 'volatility' && (bad(d.ratio, 0, 50) || bad(d.er, 0, 1))) throw new Error('高震荡：ATR 倍数须为 0–50，效率比须为 0–1');
  }
}
export const additionVetoIdentity = (vetoes?: readonly QualityAdditionEntryVeto[]) => activeAdditionVetoes(vetoes).map(v => { if(v.kind==='cba-weak')return [v.kind,v.flowVersion]; if(v.kind==='indicator' && v.indicator) {
  const {version, metric, direction, threshold, snapshot} = v.indicator;
  return [v.kind, version, snapshot.featureId, snapshot.definitionKey, snapshot.interval, metric, direction, threshold,...(v.indicator.triggerCount?[v.indicator.triggerCount]:[])];
} if(v.kind==='box-break')return [v.kind,...(v.boxBreak?boxBreakVetoIdentity(v.boxBreak):[])]; if(v.kind==='guard-distance')return [v.kind,v.guardDistance?.version,v.guardDistance?.boxVersion,v.guardDistance?.guardVersion,DBL5_MARKET_RULE_VERSION,v.atr,v.guardDistance&&dbl5ConfigHash(v.guardDistance.parameters)]; if(v.kind==='stall-turn')return [v.kind,ENTRY_STALL_TURN_5M_VERSION,v.historyHours,v.riseMinutes,v.risePct,v.stallMinutes,v.maxProgressPct,v.turnMinutes]; if(v.kind==='pullback-new-high')return [v.kind,PULLBACK_NEW_HIGH_5M_VERSION,v.historyHours,v.pct]; if(v.historyHours!=null){const {historyHours,...original}=v;return [VETO_HISTORY_VERSION,historyHours,additionVetoIdentity([original])[0]];} if(v.kind==='lower-wick'){const d={...ADDITION_VETO_DEFAULTS['lower-wick'],...v};return [v.kind,LOWER_WICK_VETO_VERSION,d.lookbackBars,d.atr,d.ratio];} if(v.kind==='double-drop')return [v.kind,DOUBLE_DROP_VERSION,v.atr??null,v.pct??null,v.join??'and']; const d = v.kind === 'pullback' ? pullbackParams(v) : { ...ADDITION_VETO_DEFAULTS[v.kind], ...v }; return [d.kind, d.lookbackBars ?? null, d.atr ?? null, d.ratio ?? null, d.pct ?? null, d.er ?? null, ...(d.kind === 'fast-drop' ? [(d.windows ?? []).map(w => [w.minutes, w.pct])] : []), ...(d.kind === 'pullback' && d.pct != null ? ['pullback-pct-v1', d.join ?? null] : []), ...((d.kind === 'pullback' || d.kind === 'pullback-atr') && v.sticky ? ['pullback-sticky-v1'] : [])]; }).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

export interface VetoBar { openTime: number; open: number; high: number; low: number; close: number }
export interface AdditionVetoHit { background?:import('./backgroundRuntime').BackgroundEvidence; kind: AdditionEntryVetoKind; label: string; reading: string;
  /** 冲高回落勾选了「未收复前不再加」时：要收复的持仓最高点。 */
  lockPeak?: number }
/**
 * bars / atr：截至决策时刻（含）已收盘的 5 分钟 K 线与对应 ATR，按时间升序；entry：首次买入时间（冲高回落从这里起算最高点）。
 */
/** 判断是否需要 1 分钟线（只有「持仓期间急跌」要）。 */
export const additionVetoesNeedMinutes = (vetoes?: readonly QualityAdditionEntryVeto[]) => activeAdditionVetoes(vetoes).some(v => v.kind === 'fast-drop');
/**
 * 持仓期间急跌：买入后每个整分钟往前看 N 分钟（窗口须完整、连续），首根开盘 → 末根收盘跌幅 ≥ X% 即命中。minutes：买入至决策时刻的 1 分钟线（升序）。
 */
export function fastDropHit(windows: readonly FastDropWindow[], minutes: readonly VetoBar[], entry: number): { window: FastDropWindow; at: number; drop: number } | undefined {
  const M = 60000, first = minutes.findIndex(b => b.openTime >= entry);
  if (first < 0) return;
  for (const w of windows) {
    for (let end = first + w.minutes - 1; end < minutes.length; end++) {
      const start = end - w.minutes + 1, a = minutes[start], b = minutes[end];
      if (a.openTime < entry || b.openTime - a.openTime !== (w.minutes - 1) * M || !(a.open > 0)) continue;
      const drop = (a.open - b.close) / a.open * 100;
      if (drop >= w.pct - 1e-9) return { window: w, at: a.openTime, drop };
    }
  }
}
export function evaluateAdditionVetoes(vetoes: readonly QualityAdditionEntryVeto[] | undefined, bars: readonly VetoBar[], atr: readonly number[], entry: number, minutes?: readonly VetoBar[]): AdditionVetoHit | undefined {
  const active = activeAdditionVetoes(vetoes), n = bars.length;
  if (!active.length || !n) return;
  const A = atr[n - 1], last = bars[n - 1];
  const fmt = (x: number) => +x.toFixed(2);
  for (const raw of active) {
    if (raw.kind==='cba-weak'||raw.kind === 'guard-distance'||raw.kind==='box-break'||raw.kind==='indicator') continue; // Evaluated by the shared native-line reader.
    const v = raw.kind==='double-drop'?raw:{ ...ADDITION_VETO_DEFAULTS[raw.kind], ...raw };
    if(v.kind!=='double-drop'&&(!(A>0)||!Number.isFinite(A)))continue;
    if(v.kind==='double-drop'){
      validateAdditionVetoes([raw]);
      const state=doubleDropState(bars,atr,entry,v);
      if(state.count>=2&&state.lockedPeak!=null)return {kind:'double-drop',label:additionVetoLabel(v),reading:`${DOUBLE_DROP_VERSION} · 两次独立急跌 ${fmtTime(state.firstAt!)} / ${fmtTime(state.secondAt!)}；尚未以 5 分钟收盘收复 ${state.lockedPeak}`};
    } else if (v.kind === 'upper-wick') {
      for (let i = Math.max(0, n - v.lookbackBars!); i < n; i++) { const b = bars[i], range = b.high - b.low, up = b.high - Math.max(b.open, b.close);
        if (range > 0 && up >= v.atr! * A && up / range * 100 >= v.ratio!) return { kind: v.kind, label: additionVetoLabel(v), reading: `${fmtTime(b.openTime)} 上影 ${fmt(up / A)} ATR，占整根 ${Math.round(up / range * 100)}%` }; }
    } else if (v.kind === 'lower-wick') {
      for (let i = Math.max(0, n - v.lookbackBars!); i < n; i++) { const b = bars[i], range = b.high - b.low, down = Math.min(b.open, b.close) - b.low;
        if (range > 0 && down >= v.atr! * A && down / range * 100 >= v.ratio!) return { kind: v.kind, label: additionVetoLabel(v), reading: `${fmtTime(b.openTime)} 下影 ${fmt(down / A)} ATR，占整根 ${Math.round(down / range * 100)}%` }; }
    } else if (v.kind === 'lower-spike') {
      for (let i = Math.max(1, n - v.lookbackBars!); i < n; i++) { const b = bars[i], prev = bars[i - 1].close, down = Math.min(b.open, b.close) - b.low, drop = (prev - b.low) / prev * 100;
        if (down >= v.atr! * A || drop >= v.pct!) return { kind: v.kind, label: additionVetoLabel(v), reading: `${fmtTime(b.openTime)} 下影 ${fmt(down / A)} ATR，低于前收 ${fmt(drop)}%` }; }
    } else if (v.kind === 'volatility') {
      const recent = atr.slice(Math.max(0, n - 72)).filter(x => x > 0).sort((a, b) => a - b), median = recent[Math.floor(recent.length / 2)];
      const ratio = median > 0 ? A / median : NaN;
      let er = NaN; if (n > 24) { let path = 0; for (let i = n - 24; i < n; i++) path += Math.abs(bars[i].close - bars[i - 1].close); er = path > 0 ? Math.abs(last.close - bars[n - 25].close) / path : NaN; }
      if (ratio >= v.ratio! || er <= v.er!) return { kind: v.kind, label: additionVetoLabel(v), reading: `ATR 为 6 小时中位 ${fmt(ratio)} 倍，ER(24) ${fmt(er)}` };
    } else if (v.kind === 'fast-drop') {
      const hit = minutes ? fastDropHit(v.windows ?? [], minutes, entry) : undefined;
      if (hit) return { kind: v.kind, label: additionVetoLabel(v), reading: `${fmtTime(hit.at)} 起 ${hit.window.minutes} 分钟内跌 ${fmt(hit.drop)}%` };
    } else if (v.kind === 'pullback-atr') {
      let peak = -Infinity; for (const b of bars) if (b.openTime >= entry) peak = Math.max(peak, b.high);
      const back = (peak - last.close) / A;
      if (Number.isFinite(back) && back >= v.atr!) return { kind: v.kind, label: additionVetoLabel(v), reading: `距持仓最高 ${+peak.toPrecision(8)} 回落 ${fmt(back)} ATR（${fmt((peak - last.close) / peak * 100)}%）`, ...(raw.sticky ? { lockPeak: peak } : {}) };
    } else {
      let peak = -Infinity; for (const b of bars) if (b.openTime >= entry) peak = Math.max(peak, b.high);
      const back = (peak - last.close) / A, backPct = (peak - last.close) / peak * 100;
      if (!Number.isFinite(back) || !Number.isFinite(backPct)) continue;
      const p = pullbackParams(raw), byAtr = p.atr != null ? back >= p.atr : undefined, byPct = p.pct != null ? backPct >= p.pct - 1e-9 : undefined;
      const hit = byAtr != null && byPct != null ? (p.join === 'or' ? byAtr || byPct : byAtr && byPct) : (byAtr ?? byPct)!;
      if (hit) return { kind: v.kind, label: additionVetoLabel(raw), reading: `距持仓最高 ${+peak.toPrecision(8)} 回落 ${fmt(back)} ATR（${fmt(backPct)}%）`, ...(raw.sticky ? { lockPeak: peak } : {}) };
    }
  }
}
const fmtTime = (t: number) => new Date(t + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
