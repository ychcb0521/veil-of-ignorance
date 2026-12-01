import {formatUTC8} from '@/lib/timeFormat';
import {qualityAdditionFills} from './qualityAddition';
import {shortFishHash} from './algorithm';
import type {FishCdaTracking} from '@/hooks/useFishCdaTracking';
import type {readLocalInstantCampaignJobs} from './instantCampaignStore';
import type {UsdtFollowStatus} from './usdtFollow';
import {tradeMailLabels,type MailRoute} from './tradeMailRoutes';

import {usdtMirrorRevision,type UsdtMirrorSnapshot,type UsdtMirrorHistory} from './usdtPositionMirror';

type Job = Awaited<ReturnType<typeof readLocalInstantCampaignJobs>>[number];
type Tracking = Pick<FishCdaTracking,'mirrorFills'|'monitorResults'|'manualPositions'> & Partial<Pick<FishCdaTracking,'alerts'>>;
export interface TradeFill {at:number;price:number;quantity?:number}
export interface TradeNotice {id:string;route:MailRoute;symbol:string;at:number;paper?:TradeFill;exchange?:TradeFill;orderId?:string;unexpectedExit?:UsdtFollowStatus['unexpectedExit']}
const positive=(v:number)=>Number.isFinite(v)&&v>0;
function confirmed(fill:TradeFill){return positive(fill.price)&&Number.isSafeInteger(fill.at)&&fill.at>0;}
export function tradeMailEvents(jobs:readonly Job[],tracking:Tracking,statuses:readonly UsdtFollowStatus[],
  snapshot?:UsdtMirrorSnapshot,histories?:ReadonlyMap<string,UsdtMirrorHistory>){
  const result=new Map<string,TradeNotice>();
  const paper=new Map<string,TradeNotice>();
  const exits=new Map<string,number>();
  for(const job of jobs){
    const {input,snapshot}=job;
    const open=snapshot??job.opened??('sell' in input?input.opened:undefined);
    if(!open)continue;
    const {id,recordId}=input;
    const symbol=input.source.symbol;
    const add=(action:string,route:'paperBuy'|'paperSell',fill:TradeFill)=>{
      if(!confirmed(fill))return;
      const key=JSON.stringify([id,action]);
      const notice={id:key,route,symbol,at:fill.at,paper:{at:fill.at,price:fill.price,...(fill.quantity&&positive(fill.quantity)?{quantity:fill.quantity}:{})}};
      result.set(key,notice);paper.set(key,notice);
    };
    add('open','paperBuy',{at:input.buyAt,price:open.entryPrice});
    const sell=snapshot?.sell??('sell' in input?input.sell:undefined);
    const monitor=snapshot?.monitorResult??('sell' in input?input.monitorResult:undefined)??tracking.monitorResults?.get(recordId);
    const manual=sell?.manual??tracking.manualPositions?.get(recordId);
    const mirror=monitor?.mirrorFill??sell?.mirror??tracking.mirrorFills?.get(recordId);
    const exitAt=sell?.at??tracking.alerts?.get(recordId)?.at??manual?.fills.find(fill=>fill.fraction===1)?.at??(mirror?.fraction===1?mirror.at:undefined);
    if(exitAt && exitAt>=input.buyAt)exits.set(id,exitAt);
    if(mirror)add('mirror','paperSell',mirror);
    qualityAdditionFills(monitor??{}).forEach((fill,i)=>{
      const evidence=fill.structureEvidence;
      const impulse=evidence?.guardPlus?.early_impulse_event;
      const action=evidence?.impulseClassification?'add-class-'+shortFishHash(evidence.eventId):impulse?'add-'+impulse.impulse_id:'add-'+(i+1);
      add(action,'paperBuy',fill);
    });
    monitor?.additionReductions?.forEach((fill,i)=>add('support-'+(i+1),'paperSell',fill));
    manual?.fills.forEach((fill,i)=>add('manual-'+(i+1),'paperSell',fill));
    if(snapshot&&mirror?.fraction!==1&&!manual?.fills.some(fill=>fill.fraction===1)){
      add('close','paperSell',{at:snapshot.sell.at,price:snapshot.exitPrice});
    }
  }
  for(const status of statuses){
    const symbol=status.market??status.symbol;
    let issue=status.unexpectedExit;
    const exitAt=exits.get(status.id);
    const opening=status.executions?.find(order=>order.actionId==='open'&&order.side==='BUY'&&order.fills.some(fill=>confirmed(fill)&&positive(fill.quantity)));
    if(!issue && exitAt && status.withheldExitAt!==exitAt && opening && snapshot && snapshot.observedAt>=exitAt+60_000
        && status.state!=='closed' && status.state!=='ignored'){
      const position=snapshot.positions.find(row=>row.symbol===symbol&&row.direction==='long'&&positive(Number(row.quantity)));
      const first=position && histories?.get(usdtMirrorRevision(position))?.fills[0];
      if(position && (!first || first.orderId===opening.orderId && opening.fills.some(fill=>fill.id===first.id))){
        issue={exitAt,observedAt:snapshot.observedAt,quantity:position.quantity,issue:status.issue};
      }
    }
    if(issue){
      const id=JSON.stringify([status.id,'unexpected-exit']);
      result.set(id,{id,route:'unexpected',symbol,at:issue.exitAt+60_000,unexpectedExit:issue});
    }
    for(const execution of status.executions??[]){
      if(!execution.orderId||!['BUY','SELL'].includes(execution.side))continue;
      const simulated=paper.get(JSON.stringify([status.id,execution.actionId.replace(/:\d+$/,'')]));
      if(!simulated||simulated.route!==(execution.side==='BUY'?'paperBuy':'paperSell'))continue;
      const fill=execution.fills.filter(f=>confirmed(f)&&positive(f.quantity)).sort((a,b)=>a.at-b.at)[0];
      if(!fill)continue;
      const id=JSON.stringify([status.id,execution.orderId,execution.side]);
      result.set(id,{id,route:execution.side==='BUY'?'liveBuy':'liveSell',symbol:simulated.symbol,at:Math.max(simulated.at,fill.at),
        paper:simulated.paper,exchange:{at:fill.at,price:fill.price,quantity:fill.quantity},orderId:execution.orderId});
    }
  }
  return [...result.values()].sort((a,b)=>a.at-b.at);
}
export function tradeMailContent(notice:TradeNotice){
  const subject=tradeMailLabels[notice.route]+' · '+notice.symbol;
  const lines=[subject];
  function describe(label:string,fill?:TradeFill){
    if(fill)lines.push(label+' '+formatUTC8(fill.at)+'（北京时间） · 成交价 '+fill.price+(fill.quantity?' · 数量 '+fill.quantity:''));
  }
  describe('模拟成交',notice.paper);
  describe('币安首笔成交',notice.exchange);
  if(notice.orderId)lines.push('币安订单号 '+notice.orderId);
  if(notice.unexpectedExit){
    const {exitAt,observedAt,quantity,issue}=notice.unexpectedExit;
    lines.push('模拟全部退出 '+formatUTC8(exitAt)+'（北京时间）',
      '核对时间 '+formatUTC8(observedAt)+'（北京时间），当时币安同合约多仓数量 '+quantity+'。');
    if(issue)lines.push('执行器回报 '+issue);
  }
  const message=lines.join('\n');
  const escaped=message.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return {subject,message,message_html:'<pre>'+escaped+'</pre>',count:1};
}
