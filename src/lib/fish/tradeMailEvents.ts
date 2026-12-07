import {formatUTC8} from '@/lib/timeFormat';
import { screenedSellReason } from './screenedCda';
import { instantManualReason } from './instantManualExecution';
import { instantOpeningNotional, instantPositionValuation, sizedInstantPosition } from './instantCampaign';
import {formatCampaignPayoffRatio} from '@/lib/campaignAnalysis';
import {qualityAdditionFills} from './qualityAddition';
import {shortFishHash} from './algorithm';
import type {FishCdaTracking} from '@/hooks/useFishCdaTracking';
import type {readLocalInstantCampaignJobs} from './instantCampaignStore';
import type {UsdtFollowStatus} from './usdtFollow';
import {tradeMailLabels,type MailRoute} from './tradeMailRoutes';

import {usdtMirrorRevision,type UsdtMirrorSnapshot,type UsdtMirrorHistory} from './usdtPositionMirror';

type Job = Awaited<ReturnType<typeof readLocalInstantCampaignJobs>>[number];
type Tracking = Pick<FishCdaTracking,'mirrorFills'|'monitorResults'|'manualPositions'> & Partial<Pick<FishCdaTracking,'alerts'>>;
export interface TradeFill {at:number;price:number;quantity?:number;amount?:number}
export interface TradeNotice {id:string;route:MailRoute;symbol:string;at:number;paper?:TradeFill;exchange?:TradeFill;orderId?:string;campaignId?:string;market?:string;fillId?:string;sellReason?:string;mirrorReduction?:true;fullExit?:boolean;payoffPercent?:number|null;unexpectedExit?:UsdtFollowStatus['unexpectedExit']}
const positive=(v:number)=>Number.isFinite(v)&&v>0;
function confirmed(fill:TradeFill){return positive(fill.price)&&Number.isSafeInteger(fill.at)&&fill.at>0;}
/** 跟随实盘监测的退出最迟应在：模拟退出 + 实盘建仓延迟（取整到分钟）+ 两分钟（一分钟判定、一分钟成交与核对）。 */
export const LIVE_EXIT_ALARM_VERSION='live-exit-alarm-v2';
const MINUTE=60_000;
export function liveExitAlarmAt(exitAt:number,buyAt:number|undefined,opening?:{fills:readonly {at:number}[]}){
  const first=opening?.fills.reduce((min,fill)=>Math.min(min,fill.at),Infinity);
  const lag=buyAt!==undefined && first!==undefined && Number.isFinite(first) ? Math.max(0,Math.ceil(first/MINUTE)*MINUTE-buyAt) : 0;
  return exitAt+lag+2*MINUTE;
}
export function tradeMailEvents(jobs:readonly Job[],tracking:Tracking,statuses:readonly UsdtFollowStatus[],
  snapshot?:UsdtMirrorSnapshot,histories?:ReadonlyMap<string,UsdtMirrorHistory>,now=Date.now()){
  const result=new Map<string,TradeNotice>();
  const buyTimes=new Map<string,number>();
  const paper=new Map<string,TradeNotice>();
  const exits=new Map<string,number>();
  for(const job of jobs){
    const {input,snapshot}=job;
    const open=snapshot??job.opened??('sell' in input?input.opened:undefined);
    if(!open)continue;
    const {id,recordId}=input;
    const symbol=input.source.symbol;
    const add=(action:string,route:'paperBuy'|'paperSell',fill:TradeFill,sellReason?:string,fullExit?:boolean)=>{
      if(!confirmed(fill))return;
      const key=JSON.stringify([id,action]);
      const amount=fill.amount ?? (fill.quantity == null ? undefined : fill.quantity * fill.price);
      const notice={id:key,route,symbol,at:fill.at,campaignId:id,sellReason,fullExit,...(action==='mirror' && fullExit===false && {mirrorReduction:true as const}),paper:{at:fill.at,price:fill.price,...(amount && positive(amount)?{amount}:{})}};
      result.set(key,notice);paper.set(key,notice);
    };
    const position=sizedInstantPosition(open);
    add('open','paperBuy',{at:input.buyAt,price:open.entryPrice,amount:instantOpeningNotional(position)});
    const sell=snapshot?.sell??('sell' in input?input.sell:undefined);
    const monitor=snapshot?.monitorResult??('sell' in input?input.monitorResult:undefined)??tracking.monitorResults?.get(recordId);
    const manual=sell?.manual??tracking.manualPositions?.get(recordId);
    const mirror=monitor?.mirrorFill??sell?.mirror??tracking.mirrorFills?.get(recordId);
    const exitAt=sell?.at??tracking.alerts?.get(recordId)?.at??manual?.fills.find(fill=>fill.fraction===1)?.at??(mirror?.fraction===1?mirror.at:undefined);
    if(exitAt && exitAt>=input.buyAt)exits.set(id,exitAt);
    buyTimes.set(id,input.buyAt);
    // Old or incomplete simulation records can still produce a notice without a valuation.
    let valuation:ReturnType<typeof instantPositionValuation>|undefined;
    if(mirror || manual?.fills.length || snapshot){
      try { valuation=instantPositionValuation(position,monitor,mirror); } catch { /* Keep the recorded fill time and price. */ }
    }
    if(mirror)add('mirror','paperSell',{...mirror,quantity:valuation?.mirrorQuantity},'镜像止盈',mirror.fraction===1);
    qualityAdditionFills(monitor??{}).forEach((fill,i)=>{
      const evidence=fill.structureEvidence;
      const impulse=evidence?.guardPlus?.early_impulse_event;
      const action=evidence?.impulseClassification?'add-class-'+shortFishHash(evidence.eventId):impulse?'add-'+impulse.impulse_id:'add-'+(i+1);
      add(action,'paperBuy',fill);
    });
    monitor?.additionReductions?.forEach((fill,i)=>add('support-'+(i+1),'paperSell',fill,'加仓支撑下移减仓',fill.fraction===1));
    let remaining=valuation?.remainingQuantity;
    manual?.fills.forEach((fill,i)=>{
      const quantity=remaining == null ? undefined : remaining * fill.fraction;
      add('manual-'+(i+1),'paperSell',{...fill,quantity},instantManualReason(fill.reason),fill.fraction===1);
      if(remaining != null)remaining*=1-fill.fraction;
    });
    if(snapshot&&mirror?.fraction!==1&&!manual?.fills.some(fill=>fill.fraction===1)){
      add('close','paperSell',{at:snapshot.sell.at,price:snapshot.exitPrice,quantity:remaining},screenedSellReason(snapshot.sell),true);
    }
  }
  for(const status of statuses){
    const symbol=status.market??status.symbol;
    const exitAt=exits.get(status.id);
    const opening=status.executions?.find(order=>order.actionId==='open'&&order.side==='BUY'&&order.fills.some(fill=>confirmed(fill)&&positive(fill.quantity)));
    const followed=!!status.followMonitorTemplateId;
    // live-exit-alarm-v2：跟随实盘监测按币安实际首仓时间计时，退出天然晚于模拟盘一个建仓延迟；超过该延迟再加宽限仍有余仓才报警。
    const sourceExit=status.unexpectedExit?.exitAt ?? exitAt;
    const due=sourceExit===undefined ? undefined : followed ? liveExitAlarmAt(sourceExit,buyTimes.get(status.id) ?? status.entryTrace?.capturedAt,opening) : sourceExit+60_000;
    let issue=status.unexpectedExit;
    if(issue && followed && (status.state==='closed' || status.state==='ignored' || !((status.quantity ?? 1)>0)
        || due===undefined || now<due))issue=undefined;
    if(!issue && exitAt && due!==undefined && status.withheldExitAt!==exitAt && opening && snapshot && snapshot.observedAt>=due
        && status.state!=='closed' && status.state!=='ignored'){
      const position=snapshot.positions.find(row=>row.symbol===symbol&&row.direction==='long'&&positive(Number(row.quantity)));
      const first=position && histories?.get(usdtMirrorRevision(position))?.fills[0];
      if(position && (!first || first.orderId===opening.orderId && opening.fills.some(fill=>fill.id===first.id))){
        issue={exitAt,observedAt:snapshot.observedAt,quantity:position.quantity,issue:status.issue};
      }
    }
    if(issue){
      const id=JSON.stringify([status.id,'unexpected-exit']);
      result.set(id,{id,route:'unexpected',symbol,at:followed && due!==undefined ? due : issue.exitAt+60_000,unexpectedExit:issue});
    }
    for(const execution of status.executions??[]){
      if(!execution.orderId||!['BUY','SELL'].includes(execution.side))continue;
      const simulated=paper.get(JSON.stringify([status.id,execution.actionId.replace(/:\d+$/,'')]));
      if(!simulated||simulated.route!==(execution.side==='BUY'?'paperBuy':'paperSell'))continue;
      const fills=[...new Map(execution.fills.filter(f=>confirmed(f)&&positive(f.quantity)).map(f=>[f.id,f])).values()].sort((a,b)=>a.at-b.at);
      const fill=fills[0];
      if(!fill)continue;
      const amount=fills.reduce((sum,f)=>sum+f.quantity*f.price,0);
      const quantity=fills.reduce((sum,f)=>sum+f.quantity,0);
      const id=JSON.stringify([status.id,execution.orderId,execution.side]);
      if ((result.get(id)?.exchange?.amount ?? 0) >= amount) continue;
      result.set(id,{id,route:execution.side==='BUY'?'liveBuy':'liveSell',symbol:simulated.symbol,at:Math.max(simulated.at,fill.at),
        campaignId:status.id,market:symbol.replace('/','').toUpperCase(),fillId:fill.id,sellReason:simulated.sellReason,mirrorReduction:simulated.mirrorReduction,fullExit:simulated.fullExit,exchange:{at:fill.at,price:amount/quantity,amount},orderId:execution.orderId});
    }
  }
  return [...result.values()].sort((a,b)=>a.at-b.at);
}
const mailAmounts = new Intl.NumberFormat('zh-CN', {minimumFractionDigits:2,maximumFractionDigits:8});

export function tradeMailContent(notice:TradeNotice){
  const rows: [string,string][] = [];
  const live = notice.route === 'liveSell' || notice.route === 'liveBuy';
  const fill = live ? notice.exchange : notice.paper;
  const amount=fill?.amount ?? (fill?.quantity == null ? undefined : fill.price * fill.quantity);
  const amountText=amount != null && positive(amount) ? mailAmounts.format(amount)+' USDT' : undefined;
  const isUnexpected = notice.route === 'unexpected';
  const buy=notice.route === 'liveBuy' || notice.route === 'paperBuy';
  const heading=isUnexpected ? tradeMailLabels.unexpected : '【'+(buy?'买入':'卖出')+'】'+(live?'币安实盘':'模拟');
  const subject=[heading,notice.symbol,...(!isUnexpected && amountText ? [amountText] : [])].join(' · ');
  if (!isUnexpected) rows.push([live && fill?.amount == null && fill?.quantity != null ? '首笔成交金额' : '成交金额',amountText ?? '暂无成交金额']);
  if (notice.route === 'liveSell' || notice.route === 'paperSell') {
    rows.push(['卖出理由', notice.sellReason || '未记录'],
      ['战役盈亏比 b', notice.payoffPercent == null
        ? (notice.fullExit === false ? '部分减仓，待整场结算' : '暂无结算数据')
        : formatCampaignPayoffRatio(notice.payoffPercent)]);
  }
  if (fill) {
    rows.push([live ? '币安首笔成交' : '成交时间', formatUTC8(fill.at)],
      [live && fill.amount != null ? '成交均价' : '成交价', String(Number(fill.price.toPrecision(15)))]);
  }
  if (notice.orderId) rows.push(['币安订单号', notice.orderId]);
  if (notice.unexpectedExit) {
    const {exitAt,observedAt,quantity,issue} = notice.unexpectedExit;
    rows.push(['策略退出时间',formatUTC8(exitAt)], ['持仓核对时间',formatUTC8(observedAt)],
      ['币安剩余多仓',String(quantity)]);
    if (issue) rows.push(['执行器回报',issue]);
  }
  const message = [...(isUnexpected ? ['⚠️⚠️⚠️'] : []), subject, '', ...rows.map(([label,value]) => label+'　'+value), '', '时间均为北京时间'].join('\n');
  const escape = (value:string) => value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const message_html = '<div style="max-width:520px;font:15px/1.55 Arial,sans-serif;color:#1d2939">'
    + (isUnexpected ? '<p style="margin:0 0 6px;color:#eab308;font-size:24px;font-weight:bold;line-height:1.2">！！！</p>' : '')
    + '<h2 style="margin:0 0 12px;font-size:19px">'+escape(subject)+'</h2>'
    + '<table style="width:100%;border-collapse:collapse;table-layout:fixed">'
    + rows.map(([label,value]) => '<tr><th scope="row" style="width:104px;padding:8px 8px 8px 0;border-top:1px solid #e5e7eb;text-align:left;vertical-align:top;color:#475467;font-weight:500">'+escape(label)
      + '</th><td style="padding:8px 0;border-top:1px solid #e5e7eb;overflow-wrap:anywhere">'+escape(value)+'</td></tr>').join('')
    + '</table><p style="margin:10px 0 0;font-size:12px;color:#667085">时间均为北京时间</p></div>';
  return {subject,message,message_html,count:1,...(!isUnexpected && {name:heading})};
}
