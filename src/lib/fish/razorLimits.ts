export const ADX_ATR_RAZOR='adx-signed-return-atr-5m-v1';
export const ADX_RAZOR='adx-signed-return-5m-v1';
export type BandMode='inside'|'outside';
export type RazorBand={mode:BandMode; lower:number; upper:number};
export type RazorLimit=RazorBand|{mode:'>'|'>='|'<'|'<='; lower:number};
export const starGateDefaults={
  'day-mdd-1m-v1':{lower:12,enabled:true},
  'day-gap-1m-v1':{lower:5,enabled:true},
  'day-rise-1m-v1':{lower:40,enabled:false},
  'day-vol-1m-v1':{lower:20,enabled:false},
} as const;
export type StarGateKind=keyof typeof starGateDefaults;
export function isStarGateKind(kind:string):kind is StarGateKind {
  return Object.prototype.hasOwnProperty.call(starGateDefaults,kind);
}
// 24h 冻结模板仍使用 day-mdd-1m-v1，变更窗口时才使用新规则。
export const WINDOW_MDD_HOURS=[1,3,6,12,24] as const;
export type WindowMddGate={kind:'window-mdd-1m-v1'; enabled:boolean; window:number; limit:RazorLimit};
export type RazorGate=WindowMddGate | {enabled:boolean} & (
  {kind:'short'|'joint'|'ctba'} |
  {kind:'blacklist'; bases:string[]} |
  {kind:typeof ADX_RAZOR|typeof ADX_ATR_RAZOR;limit:{mode:'<';lower:number}} |
  {kind:StarGateKind; limit:RazorLimit} |
  {kind:'turnover'|'wick'|'crowd'; window:number; limit:RazorLimit}
);
export function isStarGate(gate:RazorGate):gate is Extract<RazorGate,{kind:StarGateKind}> {
  return isStarGateKind(gate.kind);
}
export function isWindowMddGate(gate:RazorGate):gate is WindowMddGate {
  return gate.kind==='window-mdd-1m-v1';
}
export type MinuteGate=Extract<RazorGate,{kind:StarGateKind}>|WindowMddGate;
export function isMinuteGate(gate:RazorGate):gate is MinuteGate {
  return isStarGate(gate)||isWindowMddGate(gate);
}
export function isSignalGate(gate:RazorGate){return gate.kind===ADX_RAZOR||gate.kind===ADX_ATR_RAZOR||isMinuteGate(gate);}
export function hasAdxAtrRazor(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g?.kind===ADX_ATR_RAZOR));
}
export function hasAdxRazor(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g?.kind===ADX_RAZOR||g?.kind===ADX_ATR_RAZOR));
}
export const gateLabels={
  [ADX_RAZOR]:'ADX-自制',
  [ADX_ATR_RAZOR]:'ADX-自制（ATR版）',
  'window-mdd-1m-v1':'最大回撤',
  short:'短窗 CBA', joint:'联合 CBA', ctba:'CTBA', crowd:'市场拥挤度',
  turnover:'成交额',wick:'向下插针',blacklist:'币种黑名单',
  'day-mdd-1m-v1':'24 小时最大回撤','day-gap-1m-v1':'距 24 小时最高价',
  'day-rise-1m-v1':'24 小时涨幅','day-vol-1m-v1':'24 小时实现波动率',
};
// 由原有最大回撤行选择周期，下拉菜单中不重复列出。
export const gateNames=Object.keys(gateLabels).filter(k=>k!=='window-mdd-1m-v1') as (keyof typeof gateLabels)[];
export const bandMode=(mode:string):mode is BandMode=>mode==='inside'||mode==='outside';

export function checkLimit(limit:RazorLimit, intervalOnly=false) {
  if(!Number.isFinite(limit?.lower)) throw Error('请填写有效的剃刀门槛');
  if('upper' in limit && bandMode(limit.mode)) {
    if(!Number.isFinite(limit.upper)||limit.lower>limit.upper) throw Error('剃刀下限不能大于上限，请填写完整区间');
  } else if(intervalOnly||!['<','<=','>','>='].includes(limit.mode)) throw Error('剃刀比较方式无效');
}
export function rejects(limit:RazorLimit,value:number) {
  if(!Number.isFinite(value)) throw Error('剃刀读数无效');
  switch(limit.mode){
    case 'inside': return value>=limit.lower && value<=limit.upper;
    case 'outside': return value<limit.lower || value>limit.upper;
    case '>':return value>limit.lower;
    case '>=':return value>=limit.lower;
    case '<':return value<limit.lower;
    case '<=':return value<=limit.lower;
  }
}
export function validateGate(gate:RazorGate) {
  if(typeof gate?.enabled!=='boolean'||(!isWindowMddGate(gate)&&!gateNames.includes(gate.kind))) throw Error('无法识别剃刀条件');
  if(gate.kind===ADX_RAZOR||gate.kind===ADX_ATR_RAZOR){
    if(gate.limit?.mode!=='<'||!Number.isFinite(gate.limit.lower)||'window' in gate||'upper' in gate.limit)throw Error(gateLabels[gate.kind]+'剃刀仅支持小于指定阈值');
  } else if(isStarGate(gate)){
    if('window' in gate)throw Error('星标剃刀固定回看 24 小时');
    checkLimit(gate.limit);
    if(gate.kind!=='day-rise-1m-v1' && gate.limit.lower<0)throw Error(gateLabels[gate.kind]+'门槛须为非负数');
  } else if(isWindowMddGate(gate)){
    if(!WINDOW_MDD_HOURS.some(hours=>hours===gate.window))throw Error('最大回撤回看时长须为 1、3、6、12 或 24 小时');
    checkLimit(gate.limit);
    if(gate.limit.lower<0)throw Error('最大回撤门槛须为非负数');
  } else if(gate.kind==='blacklist'){
    if(!Array.isArray(gate.bases)||gate.bases.some(v=>typeof v!=='string'||!v.trim()) ||
      (gate.enabled&&!gate.bases.length)) throw Error('请填写剃刀黑名单');
  } else if(gate.kind==='turnover'||gate.kind==='wick'||gate.kind==='crowd'){
    checkLimit(gate.limit);
    const n=gate.window;
    if(!Number.isFinite(n)||n<=0||
      (gate.kind==='crowd' && (!Number.isSafeInteger(n)||!Number.isSafeInteger(n*60000)))||
      (gate.kind==='wick' && (n>72||n*12<1-1e-9))||
      (gate.kind==='turnover' && ![1,12,24].includes(n))) throw Error(gateLabels[gate.kind]+'统计窗口无效');
    for(const x of 'upper' in gate.limit?[gate.limit.lower,gate.limit.upper]:[gate.limit.lower])
      if(x<0 || (gate.kind==='crowd'&&!Number.isSafeInteger(x))) throw Error(gateLabels[gate.kind]+'门槛须为非负数，币种数须为整数');
  }
}
