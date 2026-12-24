import type {DeepDigFeatureDef} from '../deepDig/features';

export const PRICE_INTRABAR='price-addend-signal-v1';
export const PRICE_3M='adx-price-addend-3m-v1';
const preset=(id:string,name:string,interval:'1m'|'3m'|'5m',formula:string,definition:string):DeepDigFeatureDef=>({
  id,name,short:name,interval,formula,definition,builtin:true,scale:1,unit:'',positive:'1',control:'0',
});

// 价格加项取合成前的涨跌幅 × 10，不含成交量，也不再乘 0.5。
function price(id:string,interval:'1m'|'3m',minutes:number,n:number,s:number,h:number){
  const bars=h*60/minutes;
  return preset(id,`自制ADX价格加项纯正累积（${n},${s} · ${h}h）`,interval,
    `avg(max(1000 * (C / ago(C, ${n*minutes/60}) - 1), 0), ${h}) * ${bars}`,
    `${minutes} 分钟线，逐根取与 ${n} 根前相比的涨幅百分点 × 10，只累加最近 ${bars} 根的正值。平滑 S 仅作用于 VADX，不参与价格加项。`);
}
export const adxEvidence=[
  price(PRICE_3M,'3m',3,28,1,3),
  price('adx-price-addend-1m-v1','1m',1,14,3,24),
  preset('directional-adx-mean-gap-v1','方向ADX avg₂ − avg（14 · 24h）','5m',
    'A = signed_adx_atr(H, L, C, 14)\nM = avg(A, 6)\n(4*M + 3*ago(M, 6) + 2*ago(M, 12) + ago(M, 18))/10 - avg(A, 24)',
    '5 分钟 ATR 方向 ADX，24 小时四段加权均值减普通均值，保留正负号。'),
];
