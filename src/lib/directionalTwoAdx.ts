import {priceVadx, priceVadxHistory, PRICE_VADX} from './priceVadx';
import {signedAdxAtr} from './signedAdxAtr';

export const DIRECTIONAL_TWO_ADX = {id:'directional-two-adx-v1',core:'DIRECTIONAL_TWO_ADX',name:'带方向的两因素ADX'} as const;
export const TWO_ADX_RETURN = {id:'two-adx-return-v1',core:'TWO_ADX_RETURN',name:'带方向的两因素ADX-自制'} as const;
export const hasVadxComponent = (core?:string) => !!momentumSpec(core) || core===PRICE_VADX.core || core===DIRECTIONAL_TWO_ADX.core || core===TWO_ADX_RETURN.core;

// Both branches run in parallel. The ATR direction has two Wilder stages.
export function directionalTwoAdxHistory(n:number,s:number) {
  const warm=n+(n>1?Math.ceil(-32*Math.LN2/Math.log1p(-1/n)):0);
  return Math.max(2*warm-1,priceVadxHistory(n,s));
}

export function directionalTwoAdx(high:ArrayLike<number>,low:ArrayLike<number>,close:ArrayLike<number>,volume:ArrayLike<number>,
  n=14,s=3,times?:ArrayLike<number>,step?:number) {
  const direction=signedAdxAtr(high,low,close,n);
  const coins=priceVadx(close,volume,n,s,times,step);
  return direction.map((score,i)=>0.5*score+0.5*coins[i]);
}

/** Both percentage changes use the individual bar N steps back. Only the volume return is price-directed. */
export function twoAdxReturn(high:ArrayLike<number>,low:ArrayLike<number>,close:ArrayLike<number>,volume:ArrayLike<number>,
  n=14,s=3,priceWeight=10,volumeWeight=0.1,times?:ArrayLike<number>,step?:number) {
  const out=directionalTwoAdx(high,low,close,volume,n,s,times,step);
  if (![priceWeight,volumeWeight].every(w=>Number.isFinite(w)&&w>=0)) return out.fill(NaN);
  if (!priceWeight && !volumeWeight) return out;
  for(let i=0;i<out.length;i++){
    if(!Number.isFinite(out[i])) continue;
    const previous=close[i-n],base=volume[i-n];
    if((priceWeight && previous<=0)||(volumeWeight && base<=0)){out[i]=NaN;continue;}
    const price=priceWeight?100*(close[i]/previous-1):0;
    const change=volumeWeight?100*(volume[i]/base-1):0;
    const directed=close[i]>previous?change:close[i]<previous?Math.min(-change,0):0;
    const score=out[i]+0.5*(priceWeight*price+volumeWeight*directed);
    out[i]=Number.isFinite(score)?score:NaN;
  }
  return out;
}
export const momentumAdx = [
  {id:'momentum-adx-v1',core:'MOMENTUM_ADX',name:'量能与动能ADX',mode:0,hint:'双正取正积，双负取负积，异号归零'},
  {id:'momentum-adx-bull-v1',core:'MOMENTUM_BULL',name:'量能与动能ADX · 双正共振',mode:1,hint:'动能、量能均为正'},
  {id:'momentum-adx-bear-v1',core:'MOMENTUM_BEAR',name:'量能与动能ADX · 双负共振',mode:2,hint:'动能、量能均为负'},
  {id:'momentum-adx-pn-v1',core:'MOMENTUM_PN',name:'量能与动能ADX · 动正量负',mode:3,hint:'动能为正、量能为负'},
  {id:'momentum-adx-np-v1',core:'MOMENTUM_NP',name:'量能与动能ADX · 动负量正',mode:4,hint:'动能为负、量能为正'},
  {id:'momentum-adx-div-v1',core:'MOMENTUM_DIV',name:'量能与动能ADX · 背离强度',mode:5,hint:'动能与量能异号'},
] as const;
export const efficiency = {id:'volume-efficiency-v1',core:'VOLUME_EFFICIENCY',name:'量价效能',mode:6} as const;
export const abundance = {id:'volume-abundance-v1',core:'VOLUME_ABUNDANCE',name:'量能充沛度',mode:7} as const;
export const memoryAbundance = {id:'volume-memory-v1',core:'VOLUME_MEMORY',name:'量能充沛度·记忆',mode:8} as const;

export function memorySeries(a:ArrayLike<number>,v:ArrayLike<number>,period=14,positive=1.5,negative=0.5,floor=1,times?:ArrayLike<number>,step?:number){
  const out=new Float64Array(a.length).fill(NaN);
  if(!Number.isSafeInteger(period)||period<1||![positive,negative,floor].every(n=>Number.isFinite(n)&&n>0)) return out;
  let up=0,down=0,price=0,count=0;
  for(let i=0;i<a.length;i++){
    const x=a[i],y=v[i];
    const valid=Number.isFinite(x)&&Number.isFinite(y)&&(!times||Number.isFinite(times[i]));
    if(!valid||(times&&step&&i>0&&times[i]-times[i-1]!==step)){
      up=down=price=count=0;
      if(!valid) continue;
    }
    const amount=Math.abs(y)*(y>0?positive:negative);
    const u=x>0?amount:0,d=x<0?amount:0,p=Math.abs(x);
    if(count<period){
      up+=u;down+=d;price+=p;
      if(++count<period) continue;
      up/=period;down/=period;price/=period;
    }else{
      up+=(u-up)/period;down+=(d-down)/period;price+=(p-price)/period;
    }
    out[i]=(up-down)/Math.max(price,floor);
  }
  return out;
}
export const chartMomentum = [...momentumAdx,efficiency,abundance,memoryAbundance] as const;
export function efficiencyValue(a:number,v:number,positive=1.5,negative=0.5,floor=1){
  if (![a,v,positive,negative,floor].every(Number.isFinite) || positive<=0 || negative<=0 || floor<=0) return NaN;
  const result=a/Math.max(Math.abs(v),floor)*(v>0?positive:v<0?negative:1);
  return Number.isFinite(result)?result:NaN;
}
export const momentumSpec = (core?:string) => chartMomentum.find(s=>s.core===core);

export function abundanceValue(a:number,v:number,positive=1.5,negative=0.5,floor=1){
  if (![a,v,positive,negative,floor].every(Number.isFinite) || positive<=0 || negative<=0 || floor<=0) return NaN;
  if (!a || !v) return 0;
  const result=Math.sign(a)*Math.abs(v)/Math.max(Math.abs(a),floor)*(v>0?positive:negative);
  return Number.isFinite(result)?result:NaN;
}

export function momentumValue(a:number,v:number,mode:number) {
  if(!Number.isFinite(a)||!Number.isFinite(v)) return NaN;
  if(!a||!v) return 0;
  const quadrant = a>0 ? (v>0?1:3) : (v<0?2:4);
  const strength = Math.abs(a*v);
  if(mode===0) return quadrant===1 ? strength : quadrant===2 ? -strength : 0;
  return (mode===quadrant || (mode===5 && quadrant>=3)) ? strength : 0;
}

export function momentumSeries(mode:number,high:ArrayLike<number>,low:ArrayLike<number>,close:ArrayLike<number>,
  volume:ArrayLike<number>,n=14,s=3,times?:ArrayLike<number>,step?:number,positive=1.5,negative=0.5,floor=1,memory=14) {
  const a=signedAdxAtr(high,low,close,n);
  const v=priceVadx(close,volume,n,s,times,step);
  if(mode===8)return memorySeries(a,v,memory,positive,negative,floor,times,step);
  return a.map((value,i)=>mode===7?abundanceValue(value,v[i],positive,negative,floor):mode===6?efficiencyValue(value,v[i],positive,negative,floor):momentumValue(value,v[i],mode));
}
