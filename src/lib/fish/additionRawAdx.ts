import {directionalTwoAdx,twoAdxReturn} from '../directionalTwoAdx';

export const RAW_STEP=900000;
type Bar={openTime:number;high:number;low:number;close:number;volume:number};
export function rawAdxReason(original:number,custom:number){
  if(!Number.isFinite(original)||!Number.isFinite(custom))return '双 ADX 原值缺读数';
  if(Math.min(original,custom)<-4)return '15 分钟双 ADX 原值低于 −4 · 原版 '+original+' · 自制 '+custom;
}
export function additionRawAdx(rows:readonly Bar[],cut:number){
  const bars:Bar[]=[];
  for(let i=rows.length%3;i<rows.length;i+=3){
    const a=rows[i],b=rows[i+1],c=rows[i+2];
    if(b.openTime!==a.openTime+300000||c.openTime!==a.openTime+600000)return '双 ADX 行情缺失';
    bars.push({openTime:a.openTime,high:Math.max(a.high,b.high,c.high),low:Math.min(a.low,b.low,c.low),
      close:c.close,volume:a.volume+b.volume+c.volume});
  }
  if(!bars.length||bars.some((b,i)=>b.openTime!==cut-(bars.length-i)*RAW_STEP||
    ![b.high,b.low,b.close,b.volume].every(Number.isFinite)))return '双 ADX 行情缺失';
  const h=bars.map(b=>b.high),l=bars.map(b=>b.low),c=bars.map(b=>b.close),v=bars.map(b=>b.volume),t=bars.map(b=>b.openTime);
  return rawAdxReason(directionalTwoAdx(h,l,c,v,14,3,t,RAW_STEP).at(-1)??NaN,
    twoAdxReturn(h,l,c,v,14,3,10,.1,t,RAW_STEP).at(-1)??NaN);
}
