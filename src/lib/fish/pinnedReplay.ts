import { validDiskRound, type DiskRound } from './localMonitorFiles';

export const pinnedBody = 'recent-v1-f3f28ed309f8d9bf6729a55df7a14619cee2a76a81a1015aad1be4e6fdd211cf';
export const a5Four = 'recent-v1-de502b68301b6fdf4960dde14b049b90dd98bf5c76fde39be301c09d80c1c9c3';
export const a5Year25 = 'recent-v1-ffa6133c24a118d172a24f46db1907bff01c58a9e68d62963e735d451e4add47';
export const a5Body = 'recent-v1-abea143bb03d5b7ac06554a52462705ec5b4ec25895711ff40e23232a686597e';
async function read(owner:string,body:string, part:'index'|'body', signal:AbortSignal) {
  const {supabase}=await import('@/integrations/supabase/client');
  const {data,error}=await supabase.from('user_sim_state').select('value')
    .eq('user_id',owner).eq('key',(body===a5Four?'veil_replay_a5four_26_v1_':body===a5Year25?'veil_replay_a5c_2025_v1_':body===a5Body?'veil_replay_a5c_2026_v1_':'veil_replay_904_v1_')+part).abortSignal(signal).maybeSingle();
  if(error) throw Error('账号回放读取失败，请重试。');
  return data?.value;
}
export async function pinnedIndex(owner:string,signal:AbortSignal,body:string=pinnedBody){
  const round=await read(owner,body,'index',signal) as unknown as DiskRound;
  if(!round)return;
  if(!validDiskRound(round,owner)||round.bodyId!==body||round.count!==(body===a5Four?356:body===a5Year25?403:body===a5Body?355:904))throw Error('回放索引校验失败');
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
