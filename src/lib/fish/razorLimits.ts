export const HOURLY_ADX_GATE='adx-original-1h-14-raw-v1';
export const MEMORY5='volume-memory-5m-14-3-7-150-70-floor1-v1';
export function hasMemory5(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g.kind===MEMORY5));
}
export const ATR5_HIGH='atr14-5m-signal-above-v1';
export function hasAtrHigh(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g.kind===ATR5_HIGH));
}
export const ATR5='atr14-5m-signal-pct-v1', ATR15='atr14-15m-signal-pct-v1';
export function hasAtrPct(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g.kind===ATR5||g.kind===ATR15));
}
export const HOURLY_BELOW_GATE='adx-original-1h-14-below-v1';
export function hasHourlyBelow(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g?.kind===HOURLY_BELOW_GATE));
}
export function hasHourlyAdx(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g?.kind===HOURLY_ADX_GATE));
}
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
export const studyDefaults={
  'adx-price-3m-28-pos3-v1':{mode:'<',lower:300,detail:'3m · 28, 1 · 3 小时'},
  'adx-price-1m-14-pos24-v1':{mode:'<',lower:3000,detail:'1m · 14, 3 · 24 小时'},
  'adx-custom-1m-28-ratio12-v1':{mode:'<',lower:1,detail:'1m · 28, 1 · 12 小时'},
  'adx-original-1m-14-pos12-v1':{mode:'<',lower:3000,detail:'1m · 14, 3 · 12 小时'},
  'price-vadx-1m-14-v1':{mode:'<',lower:-30,detail:'1m · 14, 3 · 即时'},
  'adx-direction-5m-gap24-v1':{mode:'>',lower:5,detail:'5m · 14, 3 · 24 小时'},
} as const;
export const DECAY_GATE='log-return-volatility-ratio-30m-v1';
export const AMPLITUDE_GATE='amplitude-ratio-15m-v1';
export const LONG_UPPER_GATE='upper-third-streak-150m-v1';
export const rangeDefaults={
  [LONG_UPPER_GATE]:{mode:'>=',lower:2,detail:'最新收盘价位于近 150 分钟高低区间的上 1/3，且 5m 收盘价连续降低'},
  'upper-third-streak-5m-v1':{mode:'>=',lower:2,detail:'最新收盘价位于近 30 分钟高低区间的上 1/3，且 5m 收盘价连续降低'},
  'falling-streak-5m-v1':{mode:'>=',lower:2,detail:'最近 6 根已收盘 5m · 收盘价逐根降低，走平或回升中断'},
  [DECAY_GATE]:{mode:'<',lower:0.7,detail:'最近 6 根 5m（30 分钟）收盘对数收益率总体标准差 ÷ 此前 6 根（30 分钟）· 前段为零时放行'},
  'amplitude-ratio-15m-v1':{mode:'<',lower:0.45,detail:'最近 3 根 5m（15 分钟）平均振幅 ÷ 此前 3 根（15 分钟）· (高−低)/开'},
  'price-position-30m-v1':{mode:'<',lower:3,detail:'最近 6 根 5m · (收−最低)/(最高−最低)'},
} as const;
export const fixedDefaults={...studyDefaults,...rangeDefaults};
export type RangeKind=keyof typeof rangeDefaults;
export function isRangeKind(k:string):k is RangeKind{return Object.prototype.hasOwnProperty.call(rangeDefaults,k);}
export function hasLongUpperGate(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g.kind===LONG_UPPER_GATE));
}
export function hasUpperFallingGate(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g.kind==='upper-third-streak-5m-v1'));
}
export function isFallingKind(kind:string){
  return kind===LONG_UPPER_GATE||kind==='falling-streak-5m-v1'||kind==='upper-third-streak-5m-v1';
}
export function hasFallingGate(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g.kind==='falling-streak-5m-v1'));
}
// v25 只能识别旧的振幅 < 条件。仅新条件和其他比较方式切到新存储键。
export function hasDecayGate(book?:{plans:{gates?:RazorGate[]}[]}) {
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g?.kind===DECAY_GATE ||
    (g?.kind===AMPLITUDE_GATE && g.limit?.mode!=='<')));
}
export function hasRangeGate(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>isRangeKind(g.kind)));
}
export type AdxStudyKind=keyof typeof studyDefaults;
export function isStudyKind(k:string):k is AdxStudyKind{return Object.prototype.hasOwnProperty.call(studyDefaults,k);}
export function hasStudy(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>isStudyKind(g.kind)));
}
export type RazorGate=WindowMddGate | {enabled:boolean} & (
  {kind:typeof ATR5_HIGH;lowerExclusive:number} |
  {kind:typeof ATR5|typeof ATR15;upperExclusive:number} |
  {kind:typeof MEMORY5|typeof HOURLY_BELOW_GATE;upperExclusive:number} |
  {kind:typeof HOURLY_ADX_GATE;lower:number;upperExclusive:number} |
  {kind:AdxStudyKind|RangeKind;limit:RazorLimit} |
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
export function isSignalGate(gate:RazorGate){return gate.kind===MEMORY5||gate.kind===ATR5_HIGH||gate.kind===ATR5||gate.kind===ATR15||gate.kind===HOURLY_BELOW_GATE||gate.kind===HOURLY_ADX_GATE||isRangeKind(gate.kind)||isStudyKind(gate.kind)||gate.kind===ADX_RAZOR||gate.kind===ADX_ATR_RAZOR||isMinuteGate(gate);}
export function hasAdxAtrRazor(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g?.kind===ADX_ATR_RAZOR));
}
export function hasAdxRazor(book?:{plans:{gates?:RazorGate[]}[]}){
  return !!book?.plans?.some(p=>p?.gates?.some(g=>g?.kind===ADX_RAZOR||g?.kind===ADX_ATR_RAZOR));
}
export const gateLabels={
  [MEMORY5]:'量能充沛度·记忆（5分钟原值）',
  [ATR5_HIGH]:'5 分钟 ATR 占比过高',[ATR5]:'5 分钟 ATR 占比',[ATR15]:'15 分钟 ATR 占比',
  [HOURLY_BELOW_GATE]:'1 小时原版 ADX 原值',
  [HOURLY_ADX_GATE]:'1 小时原版 ADX 原值',
  [LONG_UPPER_GATE]:'150 分钟上 1/3 区间 · 5 分钟连续下跌',
  'upper-third-streak-5m-v1':'上 1/3 区间 · 5 分钟连续下跌',
  'falling-streak-5m-v1':'5 分钟连续下跌',
  [DECAY_GATE]:'价格波动衰退',
  'amplitude-ratio-15m-v1':'短期振幅突然萎缩',
  'price-position-30m-v1':'短期价格跌至区间极低位置',
  'adx-price-3m-28-pos3-v1':'自制ADX价格加项纯正累积 3m',
  'adx-price-1m-14-pos24-v1':'自制ADX价格加项纯正累积 1m',
  'adx-custom-1m-28-ratio12-v1':'自制ADX正负累积比',
  'adx-original-1m-14-pos12-v1':'原版ADX纯正累积',
  'price-vadx-1m-14-v1':'价格VADX原值',
  'adx-direction-5m-gap24-v1':'方向ADX avg₂ − avg',
  [ADX_RAZOR]:'ADX-自制',
  [ADX_ATR_RAZOR]:'ADX-自制（ATR版）',
  'window-mdd-1m-v1':'最大回撤',
  short:'短窗 CBA', joint:'联合 CBA', ctba:'CTBA', crowd:'市场拥挤度',
  turnover:'成交额',wick:'向下插针',blacklist:'币种黑名单',
  'day-mdd-1m-v1':'24 小时最大回撤','day-gap-1m-v1':'距 24 小时最高价',
  'day-rise-1m-v1':'24 小时涨幅','day-vol-1m-v1':'24 小时实现波动率',
};
// 由原有最大回撤行选择周期，下拉菜单中不重复列出。
export const gateNames=Object.keys(gateLabels).filter(k=>k!=='window-mdd-1m-v1'&&k!==HOURLY_ADX_GATE) as (keyof typeof gateLabels)[];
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
  if(typeof gate?.enabled!=='boolean'||(gate.kind!==HOURLY_ADX_GATE&&!isWindowMddGate(gate)&&!gateNames.includes(gate.kind))) throw Error('无法识别剃刀条件');
  if(gate.kind===MEMORY5){
    if(!Number.isFinite(gate.upperExclusive)||Object.keys(gate).some(k=>!['kind','enabled','upperExclusive'].includes(k)))throw Error('量能充沛度·记忆阈值无效');
  } else if(gate.kind===ATR5_HIGH){
    if(!Number.isFinite(gate.lowerExclusive)||gate.lowerExclusive<0||'limit' in gate||'lower' in gate||'window' in gate)throw Error('ATR 占比阈值须为非负数');
  } else if(gate.kind===ATR5||gate.kind===ATR15){
    if(!Number.isFinite(gate.upperExclusive)||gate.upperExclusive<0||'limit' in gate||'lower' in gate||'window' in gate)throw Error('ATR 占比阈值须为非负数');
  } else if(gate.kind===HOURLY_BELOW_GATE){
    if('limit' in gate || 'lower' in gate || 'window' in gate || !Number.isFinite(gate.upperExclusive))
      throw Error('1 小时原版 ADX 原值须填写有效阈值');
  } else if(gate.kind===HOURLY_ADX_GATE){
    if('limit' in gate || 'window' in gate || !Number.isFinite(gate.lower) ||
       !Number.isFinite(gate.upperExclusive) || gate.lower>=gate.upperExclusive)
      throw Error('1 小时原版 ADX 原值须填写完整区间，下限必须小于上限');
  } else if('limit' in gate && isFallingKind(gate.kind)){
    if(gate.limit?.mode!=='>='||'upper' in gate.limit||'window' in gate||
       !Number.isInteger(gate.limit.lower)||gate.limit.lower<2||gate.limit.lower>5)
      throw Error('请设置连续下跌次数（2 至 5 次）');
  } else if(isRangeKind(gate.kind)){
    if(!('limit' in gate)||!gate.limit||'window' in gate||('upper' in gate.limit)!==bandMode(gate.limit.mode))
      throw Error('短期剃刀比较方式无效');
    if(gate.kind==='price-position-30m-v1' && gate.limit.mode!=='<')
      throw Error('短期价格位置仅支持小于指定阈值');
    checkLimit(gate.limit);
    if(gate.limit.lower<0||(gate.kind==='price-position-30m-v1'&&gate.limit.lower>100))throw Error('短期剃刀门槛超出范围');
  } else if(isStudyKind(gate.kind)){
    if(!('limit' in gate))throw Error('缺少 ADX 剃刀门槛');
    checkLimit(gate.limit);
    if(gate.limit.mode!==studyDefaults[gate.kind].mode||'upper' in gate.limit||'window' in gate)throw Error('ADX 研究条件比较方向错误');
  } else if(gate.kind===ADX_RAZOR||gate.kind===ADX_ATR_RAZOR){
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
