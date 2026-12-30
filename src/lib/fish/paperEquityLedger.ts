import {computeCampaignRealizedPnl} from '../campaignRealizedPnl';
import {buildInstantCampaignData,instantOpeningNotional,instantPositionValuation,type InstantPositionFill} from './instantCampaign';
import {readEquityJobs} from './instantCampaignStore';
import {readInstantPositionProgress} from './instantPositionProgress';
import {instantCostFills,instantCosts,validInstantCostModel} from './instantCosts';
import {cachedInstantFunding} from './instantFunding';
import {readInstantPositionSettings} from './instantPositionSettings';
import {paperEquityOrder} from './paperEquity';

// New paper series only. No linked balances or gains from other strategies.
export async function equityAtAdmission(owner:string,templateId:string,at:number){
  const jobs=await readEquityJobs(owner,templateId);
  let initial:number|undefined, settled=0;
  const positions:InstantPositionFill[]=[];
  for(const job of jobs){
    const same=job.input.monitor?.templateId===templateId;
    if(job.input.buyAt>at)throw Error('模拟账本已越过开仓时刻');
    if(same){
      const start=job.input.instantPosition?.paperEquity?.initial;
      if(!start||initial!==undefined&&initial!==start)throw Error('模拟初始资金无法核对');
      initial=start;
    }
    if(job.snapshot){
      if(!same)continue;
      if(job.snapshot.sell.at>at)throw Error('模拟平仓时间异常');
      const {campaign,legs,tradeRecords}=buildInstantCampaignData(owner,job.snapshot);
      const result=computeCampaignRealizedPnl(campaign,legs,tradeRecords);
      if(!result.settled||result.total==null||!Number.isFinite(result.total))throw Error('模拟净收益无法核实');
      settled+=result.total;
    }else{
      if(!same||!job.opened||'sell' in job.input)throw Error('存在其他策略模拟仓或未结算委托，无法核实共享权益');
      positions.push(job.opened);
    }
  }
  initial??=readInstantPositionSettings(owner,false)?.availableUsdt;
  if(!initial)throw Error('缺少模拟初始资金');
  const progress=positions.length?await readInstantPositionProgress(owner,positions.map(p=>p.recordId)):[];
  const held=positions.map((p,i)=>{
    const state=progress[i],r=state?.monitorResult;
    if(state?.manual||state?.alert||!validInstantCostModel(p.costs)||r?.status!=='open'||!r.endTime||
       r.endTime>at||at-r.endTime>60000||!r.endPrice||r.entryPrice!==p.entryPrice||r.openingAdditionPreview)
      throw Error('缺少开仓前最近一分钟的可靠模拟持仓估值');
    const v=instantPositionValuation(p,r,undefined,r.endPrice);
    const fills=instantCostFills({notional:instantOpeningNotional(p),entryPrice:p.entryPrice,
      entryAt:r.entryTime??p.buyAt,monitor:r,mirror:r.mirrorFill});
    const costs=instantCosts(p.costs,fills,cachedInstantFunding(p.source,p.buyAt,at),at);
    if(costs.fundingPending||costs.fundingUnavailable)throw Error('模拟资金费未核实');
    return {net:v.realizedPnl-costs.total,pnl:v.pnl!,cost:v.remainingCost,margin:v.margin};
  });
  return paperEquityOrder(initial,settled,held);
}
