// Keep the public format numeric. Never serialize a replay object or identifiers.
interface Day {pnl:number;open?:number;end?:number;monthDD?:number;partial?:boolean;risk?:number}
const round=(n:number)=>Number(n.toFixed(4));
const pct=(n:number,b:number)=>b!==0&&Number.isFinite(n/b)?round(100*n/b):null;
export function calendarShare(days:Record<string,Day>,month:string){
 const groups=new Map<string,string[]>();
 for(const key of Object.keys(days).sort()){
   if(!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(key))continue;
   const ym=key.slice(0,7);
   if(!groups.has(ym))groups.set(ym,[]);
   groups.get(ym)!.push(key);
 }
 if(!groups.has(month))throw Error('月份不存在');
 const data=Array.from(groups,([ym,keys])=>{
   const values=keys.map(k=>days[k]);
   const start=Number(values[0].open),end=Number(values.at(-1)!.end);
   return [ym,pct(end-start,start),round(Math.max(...values.map(d=>Number(d.monthDD)))),
     values.map((d,i)=>[Number(keys[i].slice(-2)),pct(d.pnl,Number(d.open)),
       (d.partial?1:0)+(Number(d.risk)>0?2:0)+(d.pnl>0?4:d.pnl<0?8:0)])];
 });
 return {all:btoa(JSON.stringify(data)),count:data.length};
}
export async function calendarFragment(all:string,ym:string){
 const encode=(s:string)=>s.replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 const fallback='v2.'+ym+'.'+encode(all);
 if(typeof CompressionStream==='undefined'||typeof Blob.prototype.stream!=='function')return fallback;
 try{
   const stream=new Blob([atob(all)]).stream().pipeThrough(new CompressionStream('gzip'));
   const bytes=new Uint8Array(await new Response(stream).arrayBuffer());
   let compressed='';
   for(const b of bytes)compressed+=String.fromCharCode(b);
   const packed='gz2.'+ym+'.'+encode(btoa(compressed));
   return packed.length<fallback.length?packed:fallback;
 }catch{return fallback}
}
