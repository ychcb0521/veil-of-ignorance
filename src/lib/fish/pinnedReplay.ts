import { validDiskRound, type DiskRound } from './localMonitorFiles';

export const pinnedBody = 'recent-v1-f3f28ed309f8d9bf6729a55df7a14619cee2a76a81a1015aad1be4e6fdd211cf';
async function read(owner:string, part:'index'|'body', signal:AbortSignal) {
  const {supabase}=await import('@/integrations/supabase/client');
  const {data,error}=await supabase.from('user_sim_state').select('value')
    .eq('user_id',owner).eq('key','veil_replay_904_v1_'+part).abortSignal(signal).maybeSingle();
  if(error) throw Error('账号回放读取失败，请重试。');
  return data?.value;
}
export async function pinnedIndex(owner:string,signal:AbortSignal){
  const round=await read(owner,'index',signal) as unknown as DiskRound;
  if(!round)return;
  if(!validDiskRound(round,owner)||round.bodyId!==pinnedBody||round.count!==904)throw Error('回放索引校验失败');
  return round;
}
export async function pinnedFile(round:DiskRound, signal:AbortSignal){
  const value=await read(round.owner,'body',signal);
  if(typeof value!=='string')throw Error('账号中没有这份回放明细');
  const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  if('recent-v1-'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')!==round.bodyId)
    throw Error('回放文件校验失败');
  return new File([bytes],round.data);
}
