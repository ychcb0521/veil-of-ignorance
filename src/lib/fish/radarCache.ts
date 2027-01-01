// Public Binance market readings only. Never feed these back into scans or orders.
const ranks=new Map<string,number>();
const key=(symbol:string,algorithm:string,at:number)=>JSON.stringify([symbol,algorithm,at]);
export function rememberRank(symbol:string,algorithm:string,at:number,value:number){
  if(!Number.isFinite(value)||at>Date.now()||Date.now()-at>4*3600000)return;
  ranks.set(key(symbol,algorithm,at),value);
  if(ranks.size>4096)ranks.delete(ranks.keys().next().value!);
}
export function cachedRank(symbol:string,algorithm:string,at:number){
  return ranks.get(key(symbol,algorithm,at));
}
export async function withRadarTimeout<T>(controller:AbortController,work:()=>Promise<T>){
  let timer:ReturnType<typeof setTimeout>;
  const limit=new Promise<never>((_,reject)=>{
    timer=setTimeout(()=>{reject(Error('行情或同期排名读取超时，已保留可用读数'));controller.abort();},60000);
  });
  try{return await Promise.race([work(),limit]);}
  finally{clearTimeout(timer!);}
}
