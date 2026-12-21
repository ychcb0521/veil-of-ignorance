import { evaluateProgram, parseFormula, type Program } from './deepDig/formula';

export const VOLUME_ADX = [
  { id:'directional-adx-atr-vd-a-v1', core:'DIRECTIONAL_ADX_ATR_VD_A', name:'带方向的带量的ATR处理后的三因素的ADX', three:true },
  { id:'directional-adx-atr-vd-v1', core:'DIRECTIONAL_ADX_ATR_VD', name:'带方向的带量的ATR处理后的两因素的ADX', three:false },
  { id:'directional-adx-atr-vd-a-smooth-v1', core:'DIRECTIONAL_ADX_ATR_VD_A_SMOOTH', name:'带方向的带量的ATR处理后的三因素的ADX（平滑版）', three:true },
  { id:'directional-adx-atr-vd-smooth-v1', core:'DIRECTIONAL_ADX_ATR_VD_SMOOTH', name:'带方向的带量的ATR处理后的两因素的ADX（平滑版）', three:false },
] as const;
export const isSmoothAdx = (core?:string) => core===VOLUME_ADX[2].core || core===VOLUME_ADX[3].core;
export const isVolumeQuoteOnly = (id?:string) => id===VOLUME_ADX[1].id || id===VOLUME_ADX[3].id;
export function indicatorQuote(def:{id?:string;chartTemplate?:string}|undefined, bar:{quoteVolume?:number|null;volumeAdxQuote?:number;ATI6H_quoteVolume?:number|null}) {
  if(bar.quoteVolume!=null || !isVolumeQuoteOnly(def?.chartTemplate??def?.id)) return bar.quoteVolume;
  return bar.volumeAdxQuote ?? bar.ATI6H_quoteVolume;
}

export type VolumeAdx = typeof VOLUME_ADX[number];

// v1 preserves BSS's directional volume rule. Its two components are still unit-scale here.
export function volumeAdxFormula(spec: VolumeAdx, period = 14, smoothBars?:number) {
  if(isSmoothAdx(spec.core)) {
    const head=spec.three?'smooth_volume_adx3(H, L, C, Q, B, ':'smooth_volume_adx(H, L, C, Q, ';
    return spec.core+' = '+head+period+(smoothBars===undefined?'':', '+smoothBars)+')';
  }
  return [
    'DIRECTIONAL_ADX_ATR = signed_adx_atr(H, L, C, '+period+')',
    'n = 1',
    'M = C / ago(C, n) - 1',
    'V = avg(Q, n) / avg(Q, avgh)',
    'Vz = tanh(zscore(V, avgh))',
    'Vd = if(M > 0, Vz, if(M < 0, min(-Vz, 0), 0)) + 0 * full(Q, bars(n))',
    ...(spec.three ? ['A = (avg(B, n) - avg(S, n)) / avg(Q, n) + 0 * full(B, bars(n))'] : []),
    spec.core+' = 0.5 * DIRECTIONAL_ADX_ATR + '+(spec.three ? '0.25 * (100 * Vd) + 0.25 * (100 * A)' : '0.5 * (100 * Vd)'),
  ].join('\n');
}

const programs = new Map<string,Program>();
export function volumeAdxValues(spec: VolumeAdx, period: number, minutes: number,
  bars: readonly {high:number; low:number; close:number; quoteVolume?:number|null; takerBuyQuoteVolume?:number|null}[], smoothBars?:number) {
  if(!Number.isSafeInteger(period)||period<1)return new Float64Array(bars.length).fill(NaN);
  if(smoothBars!==undefined && (!Number.isSafeInteger(smoothBars)||smoothBars<1))return new Float64Array(bars.length).fill(NaN);
  const key=spec.id+':'+period+':'+(smoothBars??'');
  let program=programs.get(key);
  if(!program){
    program=parseFormula(volumeAdxFormula(spec,period,smoothBars),new Set(['H','L','C','Q','B','S','avgh']));
    if(programs.size>=64)programs.clear();
    programs.set(key,program);
  }
  const input:Record<string,Float64Array|number>={avgh:24,H:Float64Array.from(bars,b=>b.high),L:Float64Array.from(bars,b=>b.low),
    C:Float64Array.from(bars,b=>b.close),Q:Float64Array.from(bars,b=>b.quoteVolume??NaN)};
  if(spec.three){
    input.B=Float64Array.from(bars,b=>b.takerBuyQuoteVolume??NaN);
    input.S=Float64Array.from(bars,b=>(b.quoteVolume??NaN)-(b.takerBuyQuoteVolume??NaN));
  }
  return evaluateProgram(program,input,{barMinutes:minutes}) as Float64Array;
}
