import {campaignDays} from './replayCampaignDays';
import { validDiskRound, type DiskRound } from './localMonitorFiles';

export const pinnedBody = 'recent-v1-f3f28ed309f8d9bf6729a55df7a14619cee2a76a81a1015aad1be4e6fdd211cf';
export const four24 = 'recent-v1-5696ee40b1cb117d84d9865c4960c09bf974640602d232b83ce39dcbadbce360';
export const four25 = 'recent-v1-62777f24edc5bd1e8cfeaa1450664e51a255af0849583dc327e2191b130231d7';
export const a5Four = 'recent-v1-de502b68301b6fdf4960dde14b049b90dd98bf5c76fde39be301c09d80c1c9c3';
export const a5Year25 = 'recent-v1-ffa6133c24a118d172a24f46db1907bff01c58a9e68d62963e735d451e4add47';
export const a5Body = 'recent-v1-abea143bb03d5b7ac06554a52462705ec5b4ec25895711ff40e23232a686597e';
const catalog = new Map<string,{prefix:string;count:number}>([
  ['recent-v1-20593c2ccb1c0eeb45ec05ca98623d0fc18bb6abebd96c2427c014ed74b84873',{prefix:'veil_replay_20270102_756_v1_',count:756}],
  ['recent-v1-957c1a362472e21d1acf243f4387d5866cd3a5d156bb30a2c31abe1a507fa2c4',{prefix:'veil_replay_20270102_381_v1_',count:381}],
  ['recent-v1-2d5438294f3cbe54768b636a16f44a957afcbbd695251a79c08eeff1b8097dbd',{prefix:'veil_replay_20270102_375_v1_',count:375}],
  ['recent-v1-ce4ecefbccd3ff67e611790e04ea94e9a104f4971725db673dd246c07b3bd3e6',{prefix:'veil_replay_20270101_759_v1_',count:759}],
  ['recent-v1-d0dba7a6a75bfd30b27d817448451b05e027bd8e181b605700864de42f74c96a',{prefix:'veil_replay_20270101_381_v1_',count:381}],
  ['recent-v1-0dea63cb485b6397f391067a9f307788d888650c6d1db8087a9f15b33834c1fc',{prefix:'veil_replay_20270101_378_v1_',count:378}],
  ['recent-v1-160c47ae66e7618805cb8fc1dd3595a389a10eac5b7c744549465c6d360b81fd',{prefix:'veil_replay_best26_420_v1_',count:420}],
  ['recent-v1-6d5f25c1a999b9cff93f93029199363c0d8505f61be33f6c3350cd03ae03d430',{prefix:'veil_replay_best26_412_v1_',count:412}],
  ['recent-v1-76a50bab1051a6711e04536b230daa64d9ab391601fc09c69862e6d41b02e85f',{prefix:'veil_replay_best26_832_v1_',count:832}],
  [four24,{prefix:'veil_replay_a5four_24_v1_',count:412}],
  [four25,{prefix:'veil_replay_a5four_25_v1_',count:403}],
  [a5Four,{prefix:'veil_replay_a5four_26_v1_',count:356}],
  [a5Year25,{prefix:'veil_replay_a5c_2025_v1_',count:403}],
  [a5Body,{prefix:'veil_replay_a5c_2026_v1_',count:355}],
  [pinnedBody,{prefix:'veil_replay_904_v1_',count:904}],
]);
export const pinnedBodies = Array.from(catalog.keys());
async function read(owner:string,body:string, part:'index'|'body'|'calendar'|'daily', signal:AbortSignal) {
  const entry=catalog.get(body);
  if(!entry)throw Error('未知回放版本');
  const {supabase}=await import('@/integrations/supabase/client');
  const {data,error}=await supabase.from('user_sim_state').select('value')
    .eq('user_id',owner).eq('key',entry.prefix+part).abortSignal(signal).maybeSingle();
  if(error) throw Error('账号回放读取失败，请重试。');
  return data?.value;
}
export async function pinnedIndex(owner:string,signal:AbortSignal,body:string=pinnedBody){
  const round=await read(owner,body,'index',signal) as unknown as DiskRound;
  if(!round)return;
  if(!validDiskRound(round,owner)||round.bodyId!==body||round.count!==catalog.get(body)?.count)throw Error('回放索引校验失败');
  return round;
}
export async function pinnedFile(round:DiskRound, signal:AbortSignal){
  const value=await read(round.owner,round.bodyId,'body',signal);
  if(typeof value!=='string')throw Error('账号中没有这份回放明细');
  const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  if('recent-v1-'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')!==round.bodyId)
    throw Error('回放文件校验失败');
  return new File([bytes],round.data);
}

export interface ReplayDay {date:string;start:number;end:number;open:number;add:number;close:number;held:number;free:number;dd:number;full:boolean}
function calendarBatch(body:string){
  return catalog.get(body)?.prefix.match(/^veil_replay_(best26|20270101|20270102)_/)?.[1];
}
export function hasPinnedCalendar(body:string){
  return !!calendarBatch(body);
}
export async function pinnedCalendar(round:DiskRound,signal:AbortSignal){
  const value=await read(round.owner,round.bodyId,'calendar',signal) as unknown as {body:string;days:ReplayDay[]};
  if(!value||value.body!==round.bodyId||!Array.isArray(value.days)||!value.days.length||
    value.days.some((d,i)=> !/^\d{4}-\d{2}-\d{2}$/.test(d.date)||![d.start,d.end,d.free,d.dd,d.open,d.close,d.add,d.held].every(Number.isFinite)||
    (i===0?d.start!==1000:Date.parse(d.date)-Date.parse(value.days[i-1].date)!==86400000||d.start!==value.days[i-1].end))||
    value.days.reduce((n,d)=>n+d.open,0)!==round.count)throw Error('回放日历不匹配');
  return value.days;
}

export function calendarBodies(body:string) {
  const batch=calendarBatch(body);
  if(!batch) return [];
  return [body,...pinnedBodies.filter(id=>id!==body && calendarBatch(id)===batch)];
}
export async function calendarGroups(round:DiskRound, signal:AbortSignal) {
  if (!hasPinnedCalendar(round.bodyId)) throw Error('未知日历');
  const ids = calendarBodies(round.bodyId);
  const groups = await Promise.all(ids.map(async id=>{
    const data = await read(round.owner,id,'daily',signal) as unknown as {
      body:string; closes?:Record<string,number>; groupData:{entries:number;days:Record<string,{pnl:number}>}
    } | null;
    if (!data && id!==round.bodyId) return null;
    if (data?.body!==id || data.groupData.entries!==catalog.get(id)?.count ||
        !Object.keys(data.groupData.days).length) throw Error('日历数据校验失败');
    const group=data.groupData;
    try {
      const index=id===round.bodyId?round:await pinnedIndex(round.owner,signal,id);
      if(!index)throw Error('缺少战役索引');
      const campaigns=await campaignDays(await pinnedFile(index,signal),index,group.days,signal,data.closes);
      return {...group,body:id,campaigns};
    } catch {
      signal.throwIfAborted();
      // Preserve the original daily totals even if the detailed archive is unavailable.
      return {...group,body:id,campaigns:undefined};
    }
  }));
  return groups.filter(g=>g!==null);
}
