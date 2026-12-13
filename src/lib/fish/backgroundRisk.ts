/** 只处理单一标的、同一交易所连续已收盘 5m K。每个配置独享运行态，不读系统时间。 */
import { covarianceFactor, fitTail, gpdRisk, interpolate, weightedQuantile, NeighborIndex, type Factor, type TailFit, type StatePoint } from './backgroundRiskMath';

export const BACKGROUND_VERSION = 'background-risk-5m-v1' as const;
const defaults = {
  direction:'long' as 'long'|'short'|'both', pathDirection:'long' as 'long'|'short',
  atrPeriod:14, pinThreshold:1.2, minWickRatio:0.55, halfLife:36, slowHalfLife:288,
  baseWindow:2016, eta:0.45, etaMax:0.8, holdBars:12,
  evtWindow:2016, evtThreshold:0.9, evtQuantile:0.99,
  libraryBars:4032, evalBars:24, embargoBars:12, shrinkage:0.1, neighbors:30,
  decayBars:2016, aciAlpha:0.15, aciStep:0.02, tau:15,
  stormProb:0.45, stormHtr:2.5, breachLimit:0.45, maeReject:0.85, whipsawLimit:0.30,
  evtReduce:1, tailLimit:0.4, maeReduce:1.15, pinReduce:0.25, scalarMin:0.25, scalarMax:0.75,
};
export type BackgroundParams = typeof defaults;
export const BACKGROUND_DEFAULTS = Object.freeze(defaults);
export interface BackgroundBar {
  openTime:number; open:number; high:number; low:number; close:number; volume:number;
  fundingRate?:number|null; openInterest?:number|null;
}
export interface BackgroundPrior {mae:number; breach:number; whipsaw:number; wickVar:number; asOf?:number}
export interface BackgroundContext {
  asOf:number; stopDistance?:number; stopAtr?:number; prior?:BackgroundPrior; hardReject?:boolean;
}
export interface BackgroundFeatures {
  bg_hawkes_lambda:number|null; bg_hawkes_htr:number|null; bg_hawkes_pin_prob_1h:number|null;
  bg_evt_tail_xi:number|null; bg_evt_wick_var99:number|null; bg_evt_wick_es99:number|null; bg_evt_safety_ratio:number|null;
  bg_analog_ess:number; bg_analog_min_mdist:number|null; bg_analog_is_novel:boolean;
  bg_analog_mae_q75:number|null; bg_analog_mae_aci_post:number|null; bg_analog_mfe_q50:number|null;
  bg_analog_breach_prob_post:number|null; bg_analog_whipsaw_prob_post:number|null;
  bg_eb_shrinkage_weight:number; bg_aci_alpha:number; bg_inspector_risk_scalar:number;
}
export interface BackgroundNeighbor {
  openTime:number; distance:number; weight:number; mae:number; mfe:number; breach:boolean; whipsaw:boolean;
}
export interface BackgroundAudit {
  asOf:number; atr:number|null; atrLong:number|null; stopAtr:number|null; maeSafety:number|null;
  evtValid:boolean; eventCount:number; eta:number; lambdaSlow:number; htrSlow:number; pinProbHold:number;
  wickVar:number|null; wickES:number|null; mae:number|null; breach:number|null; whipsaw:number|null;
  neighbors:BackgroundNeighbor[]; prior?:BackgroundPrior;
  fullUpPinCount?:number|null; fullDownPinCount?:number|null; fullTotalPinCount?:number|null;
  downEventCount?:number|null; upDownPinRatio?:number|null; upDownPinDifference?:number|null;
  upPin?:boolean|null; upEventCount?:number|null; upHtr?:number|null; upProbability1h?:number|null;
  tr:number; upperWick:number; lowerWick:number; wick:number|null; wickRatio:number; mark:number;
  mu:number; meanMark:number; alpha:number; rho:number; state:number; stateSlow:number; expectedPins:number;
  evtCount:number; evtThreshold:number|null; evtScale:number|null; evtBar:number|null;
  stateVector:number[]; dimensions:number; covarianceBar:number|null; meanVector:number[];
  realizedError:number|null; wickVarPost:number|null; individualVar99:number|null;
}
export interface BackgroundResult {
  features:BackgroundFeatures; decision:'REJECT'|'REDUCE'|'PASS'; reason_codes:string[]; audit:BackgroundAudit;
}
const BAR = 300_000, EPS = 1e-8;
const clip = (x:number, min:number, max:number) => Math.max(min, Math.min(max,x));

export function validateBackgroundParams(params:Partial<BackgroundParams>={}):BackgroundParams {
  const p = {...BACKGROUND_DEFAULTS, ...params};
  const bad = (key:string) => {throw new Error('背景调查参数超出范围 · '+key);};
  if (!['long','short','both'].includes(p.direction)) bad('direction');
  if (!['long','short'].includes(p.pathDirection)) bad('pathDirection');
  for (const key of Object.keys(BACKGROUND_DEFAULTS) as (keyof BackgroundParams)[]) {
    if (key==='direction'||key==='pathDirection') continue;
    if (!Number.isFinite(p[key]) || (key!=='tailLimit' && p[key]<0)) bad(key);
  }
  for (const key of ['atrPeriod','halfLife','slowHalfLife','baseWindow','holdBars','evtWindow','libraryBars','evalBars','embargoBars','neighbors','decayBars'] as const) {
    if (!Number.isInteger(p[key]) || p[key]<1 || p[key]>8640) bad(key);
  }
  for (const key of ['minWickRatio','shrinkage','stormProb','breachLimit','whipsawLimit','pinReduce','scalarMin','scalarMax'] as const) {
    if (p[key]>1) bad(key);
  }
  if (p.libraryBars<4032 || p.evalBars>=p.libraryBars) bad('libraryBars/evalBars');
  if (p.evtWindow<288 || p.evtThreshold<=0 || p.evtThreshold>=p.evtQuantile || p.evtQuantile>=1 || p.evtThreshold>=0.99) bad('evtWindow/evtThreshold/evtQuantile');
  if (p.etaMax>0.8 || p.eta>p.etaMax) bad('eta/etaMax');
  if (p.aciAlpha<0.02 || p.aciAlpha>0.4 || p.aciStep>1 || !p.tau) bad('aciAlpha/aciStep/tau');
  if (p.scalarMin>p.scalarMax || p.pinReduce>p.stormProb || p.maeReject>p.maeReduce) bad('threshold');
  return p;
}

class Ring<T> {
  private data:T[];
  constructor(readonly size:number) {this.data=Array(size);}
  get(index:number):T|undefined {return index>=0?this.data[index%this.size]:undefined;}
  set(index:number,value:T) {this.data[index%this.size]=value;}
  values():T[]{return this.data.filter(x=>x!==undefined);}
}

class Wilder {
  private value=0;
  private n=0;
  constructor(private period:number) {}
  next(x:number) {
    // 第一个完整周期以 TR 的算术均值播种。预热期使用可见前缀均值。
    const n=Math.min(++this.n,this.period);
    return this.value=((n-1)*this.value+x)/n;
  }
}

class Excitation {
  private decay:number;
  private state=0;
  constructor(halfLife:number) {this.decay=Math.exp(-Math.LN2/halfLife);}
  next(mark:number,mean:number,mu:number,eta:number) {
    const d=this.decay;
    const alpha=eta*(1-d)/(mean*d);
    const state=this.state=d*this.state+mark;
    const lambda=mu+alpha*d*state;
    const rho=d*(1+alpha*mean);
    const steady=mu/(1-eta);
    const expected=(n:number)=>n*steady+(lambda-steady)*(-Math.expm1(Math.log(rho)*n))/(1-rho);
    return {state,alpha,rho,lambda,htr:lambda/(mu+EPS),expected};
  }
}

interface Sample { bar:BackgroundBar; z?:StatePoint; forecast?:number }
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
function checkBar(bar:BackgroundBar, previous?:BackgroundBar) {
  if (!Number.isSafeInteger(bar.openTime) || bar.openTime%BAR || previous && bar.openTime-previous.openTime!==BAR)
    throw Error('背景调查只接受连续、对齐的 5 分钟 K 线');
  if (![bar.open,bar.high,bar.low,bar.close,bar.volume].every(finite) || bar.volume<0 || bar.low<=0 ||
      bar.low>Math.min(bar.open,bar.close) || bar.high<Math.max(bar.open,bar.close)) throw Error('背景调查 K 线数据无效');
}
function checkContext(c:BackgroundContext, closeTime:number) {
  if (!finite(c.asOf) || c.asOf<closeTime || c.asOf>=closeTime+BAR) throw Error('背景调查需要当前最新的已收盘 5 分钟 K 线');
  const distance=c.stopAtr??c.stopDistance;
  if (!finite(distance) || distance<=0) throw Error('背景调查需要正数止损距离');
  if (c.prior) {
    const {mae,breach,whipsaw,wickVar,asOf}=c.prior;
    if (asOf!==undefined && asOf!==closeTime) throw Error('横截面先验和目标标的的收盘时刻不同');
    if (![mae,breach,whipsaw,wickVar].every(x=>finite(x)&&x>=0)||breach>1||whipsaw>1) throw Error('横截面先验无效');
  }
}

class RollingScore {
  private data=new Ring<number|undefined>(288);
  private sum=0;
  private sum2=0;
  private valid=0;
  next(i:number,value?:number|null) {
    const old=this.data.get(i-288);
    if (finite(old)) {this.sum-=old;this.sum2-=old*old;this.valid--;}
    this.data.set(i,finite(value)?value:undefined);
    if (!finite(value)) return;
    this.sum+=value;this.sum2+=value*value;this.valid++;
    if (this.valid<288) return;
    const mean=this.sum/288, deviation=Math.sqrt(Math.max(0,this.sum2/288-mean*mean));
    return clip((value-mean)/(deviation+EPS),-4,4);
  }
}

function combine(individual:number|null, prior:number|undefined, weight:number) {
  if (prior===undefined) return null;
  return individual===null||weight===0?prior:individual*weight+(1-weight)*prior;
}

// Independent directional histories, sharing only the causal Wilder ATR and bar range.
export class PinHistory {
  private fast:Excitation;
  private slow:Excitation;
  private marks:Ring<number>;
  private index=0;
  private events=0;
  private sumMark=0;
  constructor(private readonly p:Readonly<BackgroundParams>) {
    this.fast=new Excitation(p.halfLife);
    this.slow=new Excitation(p.slowHalfLife);
    this.marks=new Ring(p.baseWindow);
  }
  next(side:number,range:number,atr:number) {
    const p=this.p,i=this.index++,atrReady=i+1>=p.atrPeriod;
    const wick=atrReady?side/(atr+EPS):null,wickRatio=side/(range+EPS);
    const mark=wick!==null && wick>p.pinThreshold && wickRatio>=p.minWickRatio?1+Math.log1p(wick-p.pinThreshold):0;
    const expired=this.marks.get(i-p.baseWindow)??0;
    this.marks.set(i,mark);
    this.events+=Number(mark>0)-Number(expired>0);
    this.sumMark+=mark-expired;
    if (this.events===0) this.sumMark=0;
    const mu=(this.events+1)/(p.baseWindow+2),meanMark=this.events?this.sumMark/this.events:1;
    const fast=this.fast.next(mark,meanMark,mu,p.eta),slow=this.slow.next(mark,meanMark,mu,p.eta);
    return {wick,wickRatio,mark,mu,meanMark,fast,slow,count:this.events};
  }
}

export class BackgroundRiskEngine {
  readonly params:BackgroundParams;
  private atr:Wilder;
  private atrLong=new Wilder(288);
  private riskPins:PinHistory;
  private upPins?:PinHistory;
  private downPins?:PinHistory;
  private index=-1;
  private history:Ring<Sample>;
  private wicks:Ring<number>;
  private library:Ring<StatePoint>;
  private lookup=new NeighborIndex();
  private emaVolume=0;
  private emaClose=0;
  private absMove=0;
  private volume3=0;
  private oi=new RollingScore();
  private funding=new RollingScore();
  private tail?:TailFit;
  private evtBar:number|null=null;
  private factor?:Factor;
  private factor6?:Factor;
  private factorSource?:'funding'|'oi';
  private covarianceBar:number|null=null;
  private aci:number;
  constructor(params:Partial<BackgroundParams>={}) {
    const p=this.params=Object.freeze(validateBackgroundParams(params));
    this.atr=new Wilder(p.atrPeriod);
    this.riskPins=new PinHistory(p);
    if (p.direction!=='short') this.upPins=new PinHistory(p);
    if (p.direction!=='long') this.downPins=new PinHistory(p);
    this.history=new Ring(p.libraryBars+1);
    this.wicks=new Ring(p.evtWindow);
    this.library=new Ring(p.libraryBars-p.evalBars+1);
    this.aci=p.aciAlpha;
  }

  /** 只对已收盘历史数据使用，跳过仓位裁决，但每个预测和到期误差仍按序处理。 */
  warm(bar:BackgroundBar) {this.step(bar);}
  update(bar:BackgroundBar,context:BackgroundContext):BackgroundResult {
    checkContext(context,bar.openTime+BAR);
    return this.step(bar,context)!;
  }

  private mature(point:StatePoint,stop?:number) {
    const long=this.params.direction==='both'?this.params.pathDirection==='long':this.params.direction==='long';
    let mae=-Infinity,mfe=-Infinity,breach=false,whipsaw=false;
    for (let j=1;j<=this.params.evalBars;j++) {
      const bar=this.history.get(point.index+j)!.bar;
      const adverse=(long?point.close-bar.low:bar.high-point.close)/(point.atr+EPS);
      const favorable=(long?bar.high-point.close:point.close-bar.low)/(point.atr+EPS);
      mae=Math.max(mae,adverse); mfe=Math.max(mfe,favorable);
      if (stop!==undefined) {
        if (breach && favorable>=1.5*stop) whipsaw=true;
        if (adverse>=stop) breach=true;
      }
    }
    return {mae,mfe,breach,whipsaw};
  }

  /** 连续平盘会产生大量相同的邻居。按并列时刻从新到旧，若每一位允许的
   * 最新邻居恰好都为零距离，已是精确 Top-K，不必枚举剩余并列项。 */
  private lookupMatches(z:number[],factor:Factor,min:number) {
    const {neighbors,embargoBars,evalBars}=this.params;
    const exact:{point:StatePoint;d2:number}[]=[];
    for (let j=this.index-evalBars;j>=Math.max(0,min) && exact.length<neighbors;j-=embargoBars) {
      const point=this.library.get(j);
      if (!point || point.index!==j || z.some((x,k)=>x!==point.z[k])) break;
      exact.push({point,d2:0});
    }
    return exact.length===neighbors?exact:this.lookup.nearest(z,factor,min,neighbors,embargoBars);
  }

  private step(input:BackgroundBar,context?:BackgroundContext):BackgroundResult|undefined {
    const p=this.params;
    const at=(i:number)=>this.history.get(i)?.bar;
    const prev=at(this.index);
    checkBar(input,prev);
    const i=++this.index;
    const bar:BackgroundBar={...input};
    const {high,low,open,close,volume}=bar;
    const asOf=bar.openTime+BAR;
    const prevClose=prev?.close??close;
    const tr=Math.max(high-low,Math.abs(high-prevClose),Math.abs(low-prevClose));
    const atr=this.atr.next(tr),atrLong=this.atrLong.next(tr);
    const upperWick=high-Math.max(open,close),lowerWick=Math.min(open,close)-low;
    const side=p.direction==='long'?lowerWick:p.direction==='short'?upperWick:Math.max(upperWick,lowerWick);
    const atrReady=i+1>=p.atrPeriod;
    const range=high-low;
    const {wick,wickRatio,mark,mu,meanMark,fast,slow,count}=this.riskPins.next(side,range,atr);
    // Only the risk stream feeds the neighbor vector, EVT and decisions.
    const up=this.upPins?.next(upperWick,range,atr) ?? {mark,count,fast};
    // In short and dual modes the risk stream does not count lower pins.
    const downCount=this.downPins?.next(lowerWick,range,atr).count ?? count;
    if (wick!==null) this.wicks.set(i,wick);
    // 仅有效的归一化影线进入 POT，未形成完整 ATR 的前缀不补零。
    const wickCount=i+2-p.atrPeriod;
    const fullWindow=wickCount>=p.baseWindow;
    if (wickCount>=288 && (wickCount-288)%12===0) {
      this.tail=fitTail(this.wicks.values(),p.evtThreshold);
      this.evtBar=asOf;
    }
    this.emaVolume=prev?this.emaVolume+(volume-this.emaVolume)*2/49:volume;
    this.emaClose=prev?this.emaClose+(close-this.emaClose)*2/49:close;
    this.volume3+=volume-(at(i-3)?.volume??0);
    this.absMove+=Math.abs(close-prevClose)-(i>=13?Math.abs(at(i-12)!.close-at(i-13)!.close):0);
    const oiZ=this.oi.next(i,finite(bar.openInterest)&&finite(prev?.openInterest)?bar.openInterest-prev.openInterest:undefined);
    const fundingZ=this.funding.next(i,bar.fundingRate);
    const current:Sample={bar};
    this.history.set(i,current);
    const min=i-p.libraryBars;
    const old=this.history.get(i-p.evalBars);
    let realizedError:number|null=null;
    if (old?.z) {
      const oldExtra=this.factorSource==='funding'?old.z.fundingZ:this.factorSource==='oi'?old.z.oiZ:undefined;
      old.z.z.length=5;
      if (finite(oldExtra)) old.z.z.push(oldExtra);
      const {mae,mfe}=this.mature(old.z);
      old.z.mae=mae;old.z.mfe=mfe;
      if (old.forecast!==undefined) {
        realizedError=Number(mae>old.forecast);
        this.aci=clip(this.aci+p.aciStep*(p.aciAlpha-realizedError),.02,.40);
      }
      this.library.set(old.z.index,old.z);
      this.lookup.push(old.z,min);
    }
    const z:number[]=[];
    if (i>=Math.max(288,p.atrPeriod)-1) {
      z.push(Math.log((atr+EPS)/(atrLong+EPS)),(close-this.emaClose)/(atr+EPS),
        clip((close-at(i-12)!.close)/(Math.max(0,this.absMove)+EPS),-1,1),
        Math.log((Math.max(0,this.volume3)/3+EPS)/(this.emaVolume+EPS)),Math.log1p(fast.htr));
      current.z={index:i,openTime:bar.openTime,close,atr,z,oiZ,fundingZ,mae:0,mfe:0};
    }
    if (old?.z && (!this.factor || asOf-this.covarianceBar!>=12*BAR)) {
      const rows=this.library.values();
      this.factor=covarianceFactor(rows,p.shrinkage,5);
      // OI 变化量多需一根起始观测。只有同一数据源下有完整 24h 数据的行才参与六维估计。
      const fundingRows=rows.filter(x=>finite(x.fundingZ)),oiRows=rows.filter(x=>finite(x.oiZ));
      const chosen=fundingRows.length>=oiRows.length?fundingRows:oiRows;
      this.factorSource=!chosen.length?undefined:chosen===fundingRows?'funding':'oi';
      for (const row of rows) row.z.length=5;
      for (const row of chosen) row.z[5]=(this.factorSource==='funding'?row.fundingZ:row.oiZ)!;
      this.factor6=chosen.length?covarianceFactor(chosen,p.shrinkage,6):undefined;
      this.covarianceBar=asOf;
    }
    const extra=this.factorSource==='funding'?fundingZ:this.factorSource==='oi'?oiZ:undefined;
    if (finite(extra)) z.push(extra);
    const factor=finite(extra)?this.factor6:this.factor;
    const matches=factor?this.lookupMatches(z,factor,min):[];
    const d=factor?.dimension??5;
    const weights=matches.map(({d2,point})=>Math.exp(-d2/(2*d)-Math.LN2*(i-point.index)/p.decayBars));
    const sum=weights.reduce((s,x)=>s+x,0);
    const ess=sum*sum/(weights.reduce((s,x)=>s+x*x,0)+EPS);
    if (sum>0) {
      current.forecast=weightedQuantile(matches.map(({point},j)=>({value:point.mae,weight:weights[j]/sum})),1-this.aci);
    }
    if (!context) return;
    const stopAtr=context.stopAtr??(atrReady?context.stopDistance!/(atr+EPS):null);
    const neighbors:BackgroundNeighbor[]=sum===0?[]:matches.map(({point,d2},j)=>({
      openTime:point.openTime,distance:Math.sqrt(d2),weight:weights[j]/sum,...this.mature(point,stopAtr??undefined),
    }));
    const mae=current.forecast??null;
    const breach=neighbors.length?clip(neighbors.reduce((s,x)=>s+(x.breach?x.weight:0),0),0,1):null;
    const whipsaw=neighbors.length?clip(neighbors.reduce((s,x)=>s+(x.whipsaw?x.weight:0),0),0,1):null;
    const mae75=neighbors.length?weightedQuantile(neighbors.map(n=>({value:n.mae,weight:n.weight})),.75):null;
    const mfe50=neighbors.length?weightedQuantile(neighbors.map(n=>({value:n.mfe,weight:n.weight})),.5):null;
    const risk99=gpdRisk(this.tail,.99),risk=gpdRisk(this.tail,p.evtQuantile);
    const xi=this.tail?.xi??null;
    const expectedPins=fast.expected(p.holdBars);
    const pinProbHold=-Math.expm1(-expectedPins);
    const novel=!matches.length;
    return finalize({
      features:{
      bg_hawkes_lambda:fast.lambda,bg_hawkes_htr:fast.htr,bg_hawkes_pin_prob_1h:-Math.expm1(-fast.expected(12)),
      bg_evt_tail_xi:xi,bg_evt_wick_var99:risk99?.var??null,bg_evt_wick_es99:risk99?.es??null,
      bg_evt_safety_ratio:null,bg_analog_ess:ess,bg_analog_min_mdist:matches.length?Math.sqrt(matches[0].d2):null,
      bg_analog_is_novel:novel,bg_analog_mae_q75:mae75,bg_analog_mae_aci_post:null,bg_analog_mfe_q50:mfe50,
      bg_analog_breach_prob_post:null,bg_analog_whipsaw_prob_post:null,bg_eb_shrinkage_weight:0,
      bg_aci_alpha:this.aci,bg_inspector_risk_scalar:0,
    },audit:{
      asOf,atr:atrReady?atr:null,atrLong:i>=287?atrLong:null,stopAtr,maeSafety:null,evtValid:!!risk99,eventCount:count,eta:p.eta,
      lambdaSlow:slow.lambda,htrSlow:slow.htr,pinProbHold,wickVar:risk?.var??null,wickES:risk?.es??null,
      mae,breach,whipsaw,neighbors,
      downEventCount:atrReady?downCount:null,
      fullUpPinCount:fullWindow ? up.count : null,
      fullDownPinCount:fullWindow ? downCount : null,
      fullTotalPinCount:fullWindow ? up.count+downCount : null,
      upDownPinDifference:fullWindow ? up.count-downCount : null,
      upDownPinRatio:fullWindow && downCount>0 ? up.count/downCount : null,
      upPin:atrReady?up.mark>0:null,upEventCount:atrReady?up.count:null,
      upHtr:atrReady?up.fast.htr:null,upProbability1h:atrReady?-Math.expm1(-up.fast.expected(12)):null,
      tr,upperWick,lowerWick,wick,wickRatio,mark,mu,meanMark,alpha:fast.alpha,rho:fast.rho,state:fast.state,
      stateSlow:slow.state,expectedPins,evtCount:this.tail?.k??0,evtThreshold:this.tail?.u??null,
      evtScale:this.tail?.sigma??null,evtBar:this.evtBar,stateVector:[...z],dimensions:d,covarianceBar:this.covarianceBar,
      meanVector:factor?[...factor.mean]:[],realizedError,wickVarPost:null,individualVar99:risk99?.var??null,
    }},context,p);
  }
}

export function evaluateBackground(bars:readonly BackgroundBar[],context:BackgroundContext,params:Partial<BackgroundParams>={}):BackgroundResult {
  const last=Math.floor(context.asOf/BAR)*BAR-BAR;
  const engine=new BackgroundRiskEngine(params);
  for (const bar of bars) {
    if (bar.openTime===last) return engine.update(bar,context);
    if (bar.openTime>last) break;
    engine.warm(bar);
  }
  throw Error('缺少对应时刻的已收盘 5 分钟 K 线');
}

export function medianBackgroundPrior(results:readonly BackgroundResult[]):BackgroundPrior|undefined {
  if (!results.length) return;
  const asOf=results[0].audit.asOf;
  if (results.some(r=>r.audit.asOf!==asOf)) throw Error('横截面样本必须使用同一收盘时刻');
  const median=(key:'mae'|'breach'|'whipsaw'|'individualVar99')=>{
    const values=results.map(r=>r.audit[key]).filter(finite).sort((a,b)=>a-b);
    return values.length?interpolate(values,.5):undefined;
  };
  const mae=median('mae'),breach=median('breach'),whipsaw=median('whipsaw'),wickVar=median('individualVar99');
  if (mae===undefined||breach===undefined||whipsaw===undefined||wickVar===undefined) return;
  return {mae,breach,whipsaw,wickVar,asOf};
}


function finalize(result:Pick<BackgroundResult,'features'|'audit'>,context:BackgroundContext,p:BackgroundParams):BackgroundResult {
  const {features,audit}=result;
  const {mae,breach,whipsaw,stopAtr,pinProbHold}=audit;
  const {bg_analog_ess:ess,bg_evt_tail_xi:xi,bg_analog_is_novel:novel}=features;
  const prior=context.prior;
  const weight=ess/(ess+p.tau);
  const maePost=combine(mae,prior?.mae,weight);
  const breachPost=combine(breach,prior?.breach,weight);
  const whipsawPost=combine(whipsaw,prior?.whipsaw,weight);
  const wickVarPost=combine(audit.individualVar99,prior?.wickVar,weight);
  const maeSafety=maePost===null||stopAtr===null?null:stopAtr/(maePost+EPS);
  // B 可独立审查原始尾险；有效先验存在时，综合门控改用 D 的后验。
  const evtDepth=wickVarPost??audit.individualVar99;
  const evtSafety=evtDepth===null||stopAtr===null?null:stopAtr/(evtDepth+EPS);
  const red:string[]=[],yellow:string[]=[];
  if (context.hardReject) red.push('CROSS_SECTION_HARD_REJECT');
  if (pinProbHold>=p.stormProb && features.bg_hawkes_htr!>=p.stormHtr) red.push('HAWKES_PIN_STORM');
  if (breachPost!==null && breachPost>=p.breachLimit) red.push('ANALOG_MAE_BREACH');
  if (maeSafety!==null && maeSafety<p.maeReject) red.push('ANALOG_MAE_UNSAFE');
  if (whipsawPost!==null && whipsawPost>=p.whipsawLimit) red.push('ANALOG_WHIPSAW');
  if (!prior) yellow.push('MISSING_PRIOR');
  if (stopAtr===null) yellow.push('ATR_WARMUP');
  if (novel) yellow.push('NOVEL_REGIME_DISCORD');
  if (evtSafety!==null && evtSafety<p.evtReduce) yellow.push('EVT_UNSAFE');
  if (xi!==null && xi>p.tailLimit) yellow.push('EVT_FAT_TAIL');
  if (maeSafety!==null && maeSafety>=p.maeReject && maeSafety<p.maeReduce) yellow.push('ANALOG_MAE_CAUTION');
  if (pinProbHold>=p.pinReduce && pinProbHold<p.stormProb) yellow.push('HAWKES_ELEVATED');
  const decision=red.length?'REJECT':yellow.length?'REDUCE':'PASS';
  const scalar=red.length?0:yellow.length?clip(Math.min(maeSafety??p.scalarMin,1-pinProbHold),p.scalarMin,p.scalarMax):1;
  return {decision,reason_codes:[...red,...yellow],features:{
    ...features,bg_evt_safety_ratio:evtSafety,bg_analog_mae_aci_post:maePost,
    bg_analog_breach_prob_post:breachPost,bg_analog_whipsaw_prob_post:whipsawPost,
    bg_eb_shrinkage_weight:weight,bg_inspector_risk_scalar:scalar,
  },audit:{...audit,maeSafety,wickVarPost,prior:prior?{...prior}:undefined}};
}

/** 只重算同刻的先验与红线。改变止损距离时必须重算历史路径。 */
export function fuseBackground(result:BackgroundResult,context:BackgroundContext,params:Partial<BackgroundParams>={}):BackgroundResult {
  checkContext(context,result.audit.asOf);
  const stop=context.stopAtr??(result.audit.atr===null?null:context.stopDistance!/(result.audit.atr+EPS));
  if (stop!==result.audit.stopAtr) throw Error('改变止损距离需重算背景调查');
  return finalize(result,context,validateBackgroundParams(params));
}
