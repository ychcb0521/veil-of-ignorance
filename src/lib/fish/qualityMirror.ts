import {MIRROR_I15,I_SIZING_RATE} from './mirrorISizing';
export {MIRROR_I15};
import {checkDownCross,sellThresholdText} from './qualityDownCross';
import type {QualityGroup,QualityExitRule} from './quality';
import type {BoxStopRule} from './qualityBoxStop';

export const EVENT_MIRROR_MODE='event-mirror-v1' as const;
export const eventStopLabels={static:'镜像后自由静态回撤线',dbl5:'最新 DBL-5 防守线',higher:'两者取高'} as const;
export const NON_PROFIT_EXIT='mirror-nonprofit-exit-v1';
export const MIRROR_I='mirror-cost-adx-rank-i-v1';
export const isMirrorI=(version?:string)=>version===MIRROR_I||version===MIRROR_I15;
export interface MirrorEvent {
  nonProfitExit?:typeof NON_PROFIT_EXIT|typeof MIRROR_I|typeof MIRROR_I15;
  stop:keyof typeof eventStopLabels;
  feePct:number;
  match:'any'|'all';
  minGainPct?:number;
  breakGuard?:boolean;
  box?:BoxStopRule;
  indicators:{snapshot:QualityGroup['snapshot'];label:string;rule:QualityExitRule}[];
}
export function eventLabel(e:MirrorEvent) {
  if(isMirrorI(e.nonProfitExit)){
    const [loss,,gain,,rank]=e.indicators;
    return 'I 方案 · 15 分钟双 ADX 任一：亏损或平价下穿 '+loss?.rule.threshold+' 全平，盈利下穿 '+gain?.rule.threshold+' 动态减仓 · 亏损时 5 分钟原版 12 小时净累积百分位下穿 '+rank?.rule.threshold+' 全平'+(e.nonProfitExit===MIRROR_I15?' · 减仓定量线为建仓价下方 1.5%（不改止损）':'');
  }
  const conditions=[...(e.breakGuard?['DBL-5 防守线断裂']:[]),...e.indicators.map(v=>v.label+' '+sellThresholdText(v.rule))];
  return (e.nonProfitExit?'亏损或平价全平，盈利减仓 · ':'')+(e.minGainPct!=null?'涨幅 ≥ '+e.minGainPct+'% 且 ':'')+'（'+conditions.join(e.match==='all'?' 且 ':' 或 ')+'） · '+eventStopLabels[e.stop]+' · 动态保本减仓（模拟单边 '+e.feePct+'%）';
}

/** Only an achievable partial sale counts. A missing source never switches stop modes. */
export function eventMirrorFill(e:MirrorEvent,at:number,cost:number,price:number,label:string,drawdown?:number,guard?:number):QualityMirrorFill|undefined {
  const staticLine=drawdown!=null&&drawdown>0&&drawdown<100?cost*(1-drawdown/100):undefined;
  if(e.stop!=='static'&&!(guard!>0&&Number.isFinite(guard)))return;
  if(e.stop!=='dbl5'&&!(staticLine!>0))return;
  const independent=e.nonProfitExit===MIRROR_I15;
  const stopLine=independent?cost*(1-I_SIZING_RATE):e.stop==='static'?staticLine!:e.stop==='dbl5'?guard!:Math.max(staticLine!,guard!);
  const fee=independent?0:e.feePct/100, breakEven=cost*(1+fee)/(1-fee);
  if(!(price>breakEven && breakEven>stopLine && price>=cost*(1+(e.minGainPct??0)/100)))return;
  const fraction=independent?I_SIZING_RATE/(price/cost-1+I_SIZING_RATE):(breakEven-stopLine)/(price-stopLine);
  if(!(fraction>0&&fraction<1))return;
  return {at,price,fraction,gainPct:(price/cost-1)*100,atOpen:true,event:{label,referencePrice:price,stopLine,...(independent?{sizing:MIRROR_I15}:{}),
    ...(guard!=null?{guard}:{}),...(staticLine!=null?{staticLine}:{})}};
}

export const DBL5_MIRROR_MODE = 'mirror-dbl5-breakeven-v1' as const;

export const LIVE_FEE_MIRROR = 'mirror-live-fee-breakeven-v1' as const;

/**
 * 错过镜像止盈后按现价补卖（mirror-catchup-v1）。
 * 【用户要求】2026-12-07「如果因为网络与延迟错过了镜像止盈，且当前价格高于镜像止盈的价格，按照当时的止损线、成本线、现价，
 * 算出止盈比例，然后止盈，实盘和模拟盘都如此。」比例不超过原定卖出比例（用户确认「按建议做」）。
 * 只在方案勾选后生效；未勾选的方案与全部已存模板完全不变。
 */
export const MIRROR_CATCHUP_V1 = 'mirror-catchup-v1' as const;
/** 触及镜像价的那一分钟收盘后超过这段时间才被回放读到，视为错过（离线、断网或执行端停摆）。 */
export const MIRROR_CATCHUP_LATE_MS = 2 * 60_000;
export const MIRROR_CATCHUP_LABEL = '错过镜像止盈后按现价补卖';
/** 镜像平衡：卖出 f 后余仓跌到止损线时的亏损，正好由这笔止盈抵掉。f =（成本 − 止损线）÷（现价 − 止损线），不超过原定比例。 */
export function mirrorCatchUpFraction(cost: number, stopLine: number | undefined, price: number, sellPct: number): number {
  const original = sellPct / 100;
  if (!(stopLine != null && Number.isFinite(stopLine) && stopLine > 0 && stopLine < cost && cost < price && Number.isFinite(price))) return original;
  return Math.min(original, (cost - stopLine) / (price - stopLine));
}
/** 错过时记下的触价时间与当时的镜像价，随检查点保存，下次回放据此补卖。 */
export interface QualityMirrorMissed { at: number; target: number }

/** One limit take-profit per paper position, measured from its original entry. */
export interface QualityMirrorTakeProfit { enabled: boolean; gainPct: number; sellPct: number; mode?: typeof DBL5_MIRROR_MODE | typeof EVENT_MIRROR_MODE; event?:MirrorEvent; liveSizing?: typeof LIVE_FEE_MIRROR; catchUp?: typeof MIRROR_CATCHUP_V1 }
export interface QualityMirrorFill { event?:{sizing?:typeof MIRROR_I15;stopLine:number;referencePrice:number;label:string;guard?:number;staticLine?:number}; estimate?:NonNullable<ReturnType<typeof import('./paperRecoveryPolicy').estimatePaperMirror>>['estimate'] | ReturnType<typeof import('./paperRecoveryPolicy').activationEstimate>['estimate']; at: number; price: number; fraction: number; gainPct: number; atOpen: boolean; /** Exchange execution timestamp, separate from the original strategy observation. */ executedAt?:number;
  /** 错过后按现价补卖：原触价时间、原镜像价与补卖时采用的止损线。 */
  catchUp?: { version: typeof MIRROR_CATCHUP_V1; missedAt: number; target: number; stopLine?: number } }
export const defaultQualityMirror = (): QualityMirrorTakeProfit => ({ enabled: true, gainPct: 5, sellPct: 50 });
export const mirrorIdentity = (rule?: QualityMirrorTakeProfit): unknown[] => rule?.enabled && rule.mode===EVENT_MIRROR_MODE ? [EVENT_MIRROR_MODE,JSON.stringify(rule.event,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)
  ?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value)] : rule?.enabled ? [...(rule.mode === DBL5_MIRROR_MODE ? [DBL5_MIRROR_MODE, rule.sellPct] : ['mirror-limit-v1', rule.gainPct, rule.sellPct, ...(rule.liveSizing ? [rule.liveSizing] : [])]), ...(rule.catchUp ? [rule.catchUp] : [])] : [];
export function validateQualityMirror(rule?: QualityMirrorTakeProfit): void {
  if (!rule?.enabled) return;
  if(rule.mode===EVENT_MIRROR_MODE){
    const e=rule.event;
    if(!e || !Object.prototype.hasOwnProperty.call(eventStopLabels,e.stop)||!['any','all'].includes(e.match)||!Array.isArray(e.indicators)||(!e.breakGuard&&!e.indicators.length))
      throw Error('请设置镜像触发事件及保本参考线');
    if(isMirrorI(e.nonProfitExit)){
      const a=e.indicators;
      const metrics=['DIRECTIONAL_TWO_ADX','TWO_ADX_RETURN','DIRECTIONAL_TWO_ADX','TWO_ADX_RETURN','STRENGTH_PERCENTILE'];
      if(e.match!=='any'||e.breakGuard||e.box||a.length!==5||a.some(({rule:r,snapshot:s},i)=>
        r.metric!==metrics[i]||s.interval!==(i===4?'5m':'15m')||r.direction!=='<'||r.downCross?.mode!=='point'||
        s.featureId!==(i===4?'fish-cumulative-strength-v1':i%2?'two-adx-return-v1':'directional-two-adx-v1'))||
        a[0].rule.threshold!==a[1].rule.threshold||a[2].rule.threshold!==a[3].rule.threshold||
        !(a[4].rule.threshold>0&&a[4].rule.threshold<=100))throw Error('请核对 I 方案双 ADX 和排名下穿参数');
    }
    if(e.nonProfitExit!==undefined&&((e.nonProfitExit!==NON_PROFIT_EXIT&&!isMirrorI(e.nonProfitExit))||e.stop!=='static'||e.minGainPct!=null||e.feePct!==0))
      throw Error('亏损或平价全平须用自由静态回撤线、定量费率 0 且不限最低涨幅');
    if(e.stop!=='static'&&e.breakGuard&&(!e.indicators.length||e.match==='all'))
      throw Error('断裂时原防守线已失效，请改用镜像后自由静态回撤线，或仅用指标触发');
    if(rule.catchUp||rule.liveSizing||rule.sellPct!==0||rule.gainPct!==0)throw Error('事件镜像仅按触发时价格动态定量');
    if(!Number.isFinite(e.feePct)||e.feePct<0||e.feePct>=100)throw Error('请填写有效的模拟单边手续费百分比');
    if(e.minGainPct!==undefined&&(!Number.isFinite(e.minGainPct)||e.minGainPct<0))throw Error('事件镜像最低涨幅须为非负数');
    if((e.breakGuard||e.stop!=='static')&&!e.box)throw Error('事件镜像缺少冻结的 DBL-5 算法');
    for(const {rule:r,snapshot} of e.indicators){
      if(!r.metric||!snapshot?.definitionKey||!['<','>'].includes(r.direction)||!Number.isFinite(r.threshold)||r.triggerCount||r.version&&!r.downCross)throw Error('请核对事件镜像指标和门槛');
      checkDownCross(r);
    }
    return;
  }
  if (rule.liveSizing !== undefined && (rule.liveSizing !== LIVE_FEE_MIRROR || rule.mode || rule.sellPct === 100))
    throw Error('实盘手续费保本适用于固定涨幅的部分镜像减仓');
  if (rule.mode !== DBL5_MIRROR_MODE && (!Number.isFinite(rule.gainPct) || rule.gainPct <= 0)) throw new Error('镜像平衡减仓的涨幅须为大于 0 的有限数字');
  if (!Number.isFinite(rule.sellPct) || rule.sellPct <= 0 || rule.sellPct > 100) throw new Error('镜像平衡减仓的卖出比例须大于 0 且不超过 100%');
  if (rule.catchUp !== undefined && (rule.catchUp !== MIRROR_CATCHUP_V1 || rule.sellPct === 100))
    throw new Error('错过镜像后按现价补卖只适用于部分卖出的镜像');
}
export const mirrorLabel = (rule?: QualityMirrorTakeProfit) => rule?.enabled && rule.mode===EVENT_MIRROR_MODE && rule.event ? "事件镜像："+eventLabel(rule.event) : rule?.enabled ? (rule.mode === DBL5_MIRROR_MODE ? `镜像平衡减仓：DBL-5 反推触发价，卖出初始币数 ${rule.sellPct}%` : `镜像平衡减仓：涨幅 ≥ ${rule.gainPct}% 卖出初始币数 ${rule.sellPct}%`) + (rule.catchUp ? '；' + MIRROR_CATCHUP_LABEL : '') : '';
/** Actual price gain at the saved execution, independent of allocation and final ROI. */
export function mirrorFillGainPct(entry: number | undefined, fill?: QualityMirrorFill): number | null {
  return entry != null && Number.isFinite(entry) && entry > 0 && fill && Number.isFinite(fill.price) && fill.price > 0
    ? (fill.price / entry - 1) * 100 : null;
}
export function mirrorWeightedReturn(entry: number, mark: number, fill?: QualityMirrorFill): number {
  const fraction = fill?.fraction ?? 0;
  return ((fill ? fraction * (fill.price / entry - 1) : 0) + (1 - fraction) * (mark / entry - 1)) * 100;
}

/** Only mirror-enabled legacy close-confirmation trials need a new cache identity. */
export function mirrorExecutionIdentity(plan:{mirrorTakeProfit?:QualityMirrorTakeProfit;execution?:'intrabar-1m';holdingVetoes?:readonly {enabled:boolean}[];combo?:unknown}):unknown[] {
 return plan.mirrorTakeProfit?.enabled && plan.execution!=='intrabar-1m' && !plan.holdingVetoes?.some(v=>v.enabled) && !plan.combo ? ['mirror-preserve-close-v2'] : [];
}
export function mirrorPnlBreakdown(notional:number,entry:number,mark:number,fill?:QualityMirrorFill) {
 const fraction=fill?.fraction??0;
 const mirrorPnl=fill?notional*fraction*(fill.price/entry-1):0;
 const remainingPnl=notional*(1-fraction)*(mark/entry-1);
 const returnPct=fill?(mirrorPnl+remainingPnl)/notional*100:(mark/entry-1)*100;
 return {mirrorPnl,remainingPnl,totalPnl:fill?mirrorPnl+remainingPnl:notional*returnPct/100,returnPct};
}
