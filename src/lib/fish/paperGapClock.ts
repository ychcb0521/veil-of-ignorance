import {supabase} from '@/integrations/supabase/client';
import {gapDecision,type PaperGap} from './paperGap';
import {readInstantPositionLedger} from './instantCampaignStore';

type Clock={at:number;id:string;skip:boolean;nonce:string};
const key='idb:paper-account-gap-v1';
export async function claimPaperGap(owner:string,g:PaperGap,id:string,at:number){
  const ledger=await readInstantPositionLedger(owner);
  const latest=[...ledger.history,...ledger.positions].reduce((m,x)=>Math.max(m,x.buyAt),0);
  const table=()=>supabase.from('user_sim_state');
  const read=await table().select('value').eq('user_id',owner).eq('key',key).abortSignal(AbortSignal.timeout(5000)).maybeSingle();
  if(read.error)throw Error('模拟开仓计时读取失败');
  const prev=read.data?.value as Clock|undefined;
  if(prev&&(!prev.nonce||!Number.isSafeInteger(prev.at)))throw Error('模拟开仓计时记录无效');
  if(prev?.id===id&&prev.skip)return '模拟开仓间隔已否决该标的';
  const last=Math.max(latest,prev?.at??0)||undefined;
  const {skip,anchor,window}=gapDecision(g,at,last);
  const message=window?'模拟开仓间隔否决 · '+window.from+'～'+(window.until??'∞')+' 小时'+(window.reset?'，已重新计时':'，不重置'):'';
  if(skip&&!window?.reset)return message;
  if(prev?.id===id)return '';
  const value={id,skip,at:anchor!,nonce:crypto.randomUUID()};
  const change=prev?table().update({value}).eq('user_id',owner).eq('key',key).eq('value->>nonce',prev.nonce)
    :table().insert({user_id:owner,key,value});
  const result=await change.select('key').abortSignal(AbortSignal.timeout(5000));
  if(result.error||result.data?.length!==1)throw Error('模拟开仓计时冲突，未获准开仓');
  if(skip)return message;
  return async()=>{
    const rollback=prev?table().update({value:prev}):table().delete();
    const r=await rollback.eq('user_id',owner).eq('key',key).eq('value->>nonce',value.nonce).select('key');
    if(r.error||r.data?.length!==1)throw Error('未能确认模拟计时恢复');
  };
}
