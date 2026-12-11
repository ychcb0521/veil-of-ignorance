// Parse decimals as integers so the enforced exchange limit never rounds above 102.5%.
function decimal(v:string){
  const match=/^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(v);
  if(!match)return;
  const power=(match[2]?.length??0)-Number(match[3]??0);
  if(!Number.isSafeInteger(power)||Math.abs(power)>40)return;
  const n=BigInt(match[1]+(match[2]??''));
  return {n:n*10n**BigInt(Math.max(0,-power)),s:Math.max(0,power)};
}
export function entryIocCap(basis:number|undefined,tick:string|undefined):string|undefined{
  if(!basis||!Number.isFinite(basis)||basis<=0||!tick)return;
  const b=decimal(String(basis)),t=decimal(tick);if(!b||!t||t.n===0n)return;
  const lots=b.n*1025n*10n**BigInt(t.s)/(1000n*10n**BigInt(b.s)*t.n);
  if(lots===0n)return;
  const raw=String(lots*t.n).padStart(t.s+1,'0');
  return t.s?raw.slice(0,-t.s)+'.'+raw.slice(-t.s):raw;
}
export const LIVE_FIRST_IOC='live-first-ioc-v1' as const;
