export const LOSS_PAUSE_VERSION = 'live-account-loss-streak-v1' as const;
export const LOSS_PAUSE_SKIP = '实盘连亏暂停，跳过自动首仓';
export type LossSettlement = {
  id: string; symbol: string; opened: number; closed: number;
  outcome: 'loss' | 'profit' | 'flat' | 'manual' | 'pending';
  pendingReason?:string; net?: number; orderIds?: string[]; trades?: string[]; funding?: number; fees?: number;
  income?: {id:string; at:number; amount:string; kind:string; ambiguous?:true}[];
};
type Observation = {at:number; changes:{before?:LossSettlement; after:LossSettlement}[];
  wasLocked:boolean; locked:boolean; previousTrigger:string[]; trigger:string[]; reason:string};
export type LossPauseStatus = {
  version: typeof LOSS_PAUSE_VERSION; enabledAt: number; resetAt: number; revision: number; threshold: number;
  count: number; pending: number; locked: boolean; trigger: LossSettlement[];
  resumeAfter?:number; correction?:{at:number;reason:string};
};
export type LossPauseState = LossPauseStatus & { events: Record<string,LossSettlement>;
  thresholds?:{at:number;n:number}[]; observations?:Observation[] };
export const initialLossPause = (at: number): LossPauseState => ({
  version: LOSS_PAUSE_VERSION, enabledAt: at, resetAt: 0, revision: 0, threshold: 3,
  count: 0, pending: 0, locked: false, trigger: [], events: {}, thresholds:[{at,n:3}],
});
export function lossAdmission(s: LossPauseStatus, capturedAt: number) {
  if (s.locked || capturedAt <= Math.max(s.resetAt,s.resumeAfter ?? 0)) return LOSS_PAUSE_SKIP;
}

function replay(state:LossPauseState) {
  // Replay threshold edits as well as closes: raising N later cannot undo an earlier valid trigger.
  const thresholds=state.thresholds ?? [{at:state.resetAt || state.enabledAt,n:state.threshold}];
  const events=Object.values(state.events).filter(e=>e.opened>=state.enabledAt && e.closed>state.resetAt)
    .sort((a,b)=>a.closed-b.closed || a.id.localeCompare(b.id,'en'));
  let index=1,n=thresholds[0].n,pending=0;
  let streak:LossSettlement[]=[],trigger:LossSettlement[]=[];
  const check=()=>{if(!trigger.length && streak.length>=n)trigger=streak.slice(-n);};
  function edits(through:number){
    while(index<thresholds.length && thresholds[index].at<=through){n=thresholds[index++].n;check();}
  }
  for(const e of events){
    edits(e.closed-1);
    if(e.outcome==='pending'){pending++;continue;}
    if(e.outcome==='profit')streak=[];
    if(e.outcome==='loss'){streak.push(e);check();}
  }
  edits(Infinity);
  return {count:streak.length,pending,trigger,locked:trigger.length>0};
}
function update(previous:LossPauseState,state:LossPauseState,at:number,changes:Observation['changes'],reason:string){
  const next={...state,...replay(state),revision:previous.revision+1};
  const previousTrigger=previous.trigger.map(e=>e.id),trigger=next.trigger.map(e=>e.id);
  if(previous.locked && !next.locked){
    reason='成交或费用复核后，本轮已无有效达线记录，自动解除本项暂停';
    next.resumeAfter=Math.max(previous.resumeAfter??0,at);
    next.correction={at,reason};
  }else if(previous.locked && JSON.stringify(previousTrigger)!==JSON.stringify(trigger)){
    reason='按最终平仓时间重算，已更正触发暂停的战役';next.correction={at,reason};
  }
  next.observations=[...(previous.observations??[]),{at,changes,wasLocked:previous.locked,locked:next.locked,previousTrigger,trigger,reason}];
  return next;
}
export function settleLossBatch(previous:LossPauseState,events:LossSettlement[],at=Date.now()):LossPauseState{
  const updates=new Map(events.filter(e=>e.opened>=previous.enabledAt && e.closed>previous.resetAt).map(e=>[e.id,e]));
  const changes:Observation['changes']=[];
  for(const [id,after] of updates){
    const before=previous.events[id];
    if(JSON.stringify(before)!==JSON.stringify(after))changes.push({before,after});
  }
  if(!changes.length)return previous;
  const ledger={...previous.events};
  for(const {after} of changes)ledger[after.id]=after;
  return update(previous,{...previous,events:ledger},at,changes,'按交易所回报核对结算');
}
export function editLossPause(previous:LossPauseState,revision:number,action:{threshold:number}|{reset:true},now:number):LossPauseState{
  if(revision!==previous.revision)throw Error('状态已变化，请重新核对');
  if('reset' in action){
    if(!previous.locked)throw Error('当前没有连亏暂停');
    const at=Math.max(now,previous.resetAt);
    const edit:Observation={at,changes:[],wasLocked:true,locked:false,previousTrigger:previous.trigger.map(e=>e.id),trigger:[],reason:'用户解除暂停并重新计数'};
    return {...previous,resetAt:at,revision:previous.revision+1,count:0,locked:false,pending:0,trigger:[],events:{},
      correction:undefined,thresholds:[{at,n:previous.threshold}],observations:[...(previous.observations??[]),edit]};
  }
  if(!Number.isSafeInteger(action.threshold)||action.threshold<1)throw Error('连续亏损次数必须为正整数');
  if(action.threshold===previous.threshold)return previous;
  const thresholds=[...(previous.thresholds??[{at:previous.resetAt||previous.enabledAt,n:previous.threshold}]),{at:now,n:action.threshold}];
  return update(previous,{...previous,threshold:action.threshold,thresholds},now,[],'调整连续亏损阈值至 '+action.threshold);
}
