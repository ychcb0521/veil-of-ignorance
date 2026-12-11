export const LOSS_PAUSE_VERSION = 'live-account-loss-streak-v1' as const;
export const LOSS_PAUSE_SKIP = '实盘连亏暂停，跳过自动首仓';
export type LossSettlement = {
  id: string; symbol: string; opened: number; closed: number;
  outcome: 'loss' | 'profit' | 'flat' | 'manual' | 'pending';
  net?: number; orderIds?: string[]; trades?: string[]; funding?: number; fees?: number;
};
export type LossPauseStatus = {
  version: typeof LOSS_PAUSE_VERSION; enabledAt: number; resetAt: number; revision: number; threshold: number;
  count: number; pending: number; locked: boolean; trigger: LossSettlement[];
};
export type LossPauseState = LossPauseStatus & { events: Record<string,LossSettlement> };
export const initialLossPause = (at: number): LossPauseState => ({
  version: LOSS_PAUSE_VERSION, enabledAt: at, resetAt: 0, revision: 0, threshold: 3,
  count: 0, pending: 0, locked: false, trigger: [], events: {},
});
export function lossAdmission(s: LossPauseStatus, capturedAt: number) {
  if (s.locked || s.resetAt && capturedAt <= s.resetAt) return LOSS_PAUSE_SKIP;
}
function ordered(s: LossPauseState) {
  return Object.values(s.events).filter(e=>e.opened>=s.enabledAt && e.closed>s.resetAt)
    .sort((a,b)=>a.closed-b.closed || a.id.localeCompare(b.id,'en'));
}
function tally(s:LossPauseState, newEvents:boolean, resolved=new Set<string>()) {
  let streak:LossSettlement[]=[];
  const rows=ordered(s);
  s.pending=rows.filter(e=>e.outcome==='pending').length;
  for(const e of rows){
    // Never cross an unresolved settlement when proving consecutive losses.
    if(e.outcome==='pending')break;
    if(e.outcome==='profit')streak=[];
    if(e.outcome==='loss'){
      streak.push(e);
      if(newEvents && !s.locked && streak.length>=s.threshold && !resolved.has(JSON.stringify(streak.slice(-s.threshold).map(x=>x.id)))){
        s.locked=true;s.trigger=streak.slice(-s.threshold);s.revision++;
      }
    }
  }
  s.count=streak.length;
  if(!newEvents && !s.locked && streak.length>=s.threshold){s.locked=true;s.trigger=streak.slice(-s.threshold);s.revision++;}
}
export function settleLossBatch(prev:LossPauseState, events:LossSettlement[]):LossPauseState{
  const next={...prev,events:{...prev.events}};
  let changed=false;
  for(const e of events){
    if(e.opened<prev.enabledAt || e.closed<=prev.resetAt)continue;
    const old=next.events[e.id];
    if(old && old.outcome!=='pending' || JSON.stringify(old)===JSON.stringify(e))continue;
    next.events[e.id]=e;changed=true;
  }
  if(!changed)return prev;
  const resolved=new Set<string>();let oldRun:string[]=[];
  for(const e of ordered(prev)){
    if(e.outcome==='pending')break;
    if(e.outcome==='profit')oldRun=[];
    if(e.outcome==='loss'){oldRun.push(e.id);if(oldRun.length>=prev.threshold)resolved.add(JSON.stringify(oldRun.slice(-prev.threshold)));}
  }
  tally(next,true,resolved);return next;
}
export function editLossPause(prev:LossPauseState, revision:number, action:{threshold:number}|{reset:true},now:number){
  if(revision!==prev.revision)throw Error('状态已变化，请重新核对');
  if('reset' in action){
    if(!prev.locked)throw Error('当前没有连亏暂停');
    return {...prev,resetAt:Math.max(now,prev.resetAt),revision:prev.revision+1,count:0,locked:false,pending:0,trigger:[],events:{}};
  }
  if(!Number.isSafeInteger(action.threshold)||action.threshold<1)throw Error('连续亏损次数必须为正整数');
  if(action.threshold===prev.threshold)return prev;
  const next={...prev,threshold:action.threshold,revision:prev.revision+1};
  tally(next,false);return next;
}
