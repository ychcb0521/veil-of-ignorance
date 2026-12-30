import {computeCampaignRealizedPnl} from '../campaignRealizedPnl';
import {buildInstantCampaignData,instantCostModelOf,instantOpeningNotional,instantPositionValuation,type InstantPositionFill} from './instantCampaign';
import {readEquityJobs} from './instantCampaignStore';
import {readInstantPositionProgress} from './instantPositionProgress';
import {validInstantFundingRecord,instantCostFills,instantCosts,validInstantCostModel} from './instantCosts';
import {cachedInstantFunding,loadInstantFunding} from './instantFunding';
import {readInstantPositionSettings} from './instantPositionSettings';
import {paperEquityOrder,return373Balances,type Return373Reader} from './paperEquity';

// New paper series only. No linked balances or gains from other strategies.
export async function equityAtAdmission(owner:string,templateId:string,at:number,strict=false){
  const {initial,settled,held}=await account(owner,templateId,at,strict);
  return paperEquityOrder(initial,settled,held,strict);
}
export function return373Reader(owner:string,templateId:string,id:string,buyAt:number,signal:AbortSignal):Return373Reader{
  return async(at,mark,fills,ledger)=>{
    const {initial,settled,held}=await account(owner,templateId,at,true,{id,buyAt,mark,fills,ledger,signal});
    return return373Balances(initial,settled,held);
  };
}
type Current={id:string;buyAt:number;mark:number;fills:Parameters<Return373Reader>[2];ledger:Parameters<Return373Reader>[3];signal:AbortSignal};
async function account(owner:string,templateId:string,at:number,strict:boolean,current?:Current){
  if(strict&&(!owner||!templateId||!Number.isSafeInteger(at)))throw Error('模拟账户时点无效');
  const jobs=await readEquityJobs(owner,templateId);
  let initial:number|undefined, settled=0;
  const positions:InstantPositionFill[]=[];
  for(const job of jobs){
    const same=job.input.monitor?.templateId===templateId;
    if(job.input.buyAt>at)throw Error('模拟账本已越过开仓时刻');
    if(same){
      if(strict && job.input.monitor?.plan.paperGap?.return373B!=='return373b-v1')throw Error('模拟账本版本不一致');
      const start=job.input.instantPosition?.paperEquity?.initial;
      if(!start||initial!==undefined&&initial!==start)throw Error('模拟初始资金无法核对');
      initial=start;
    }
    if(job.snapshot){
      if(!same)continue;
      if(strict){
        const fees=instantCostModelOf(job.snapshot),funding=job.snapshot.funding;
        if(!validInstantFundingRecord(funding)||funding.unavailable||funding.from>job.snapshot.buyAt||
           funding.through<job.snapshot.sell.at||fees?.makerRate!==.0005||fees.takerRate!==.0005)
          throw Error('平仓费用或资金费未核实');
      }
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
  if(current&&positions.filter(p=>p.recordId===current.id).length!==1)throw Error('当前模拟仓不唯一');
  const held=await Promise.all(positions.map(async(p,i)=>{
    if(strict&&(p.buyAt>at||progress[i]?.manual||progress[i]?.alert))throw Error('模拟成交时间或状态异常');
    if(strict&&(!validInstantCostModel(p.costs)||p.costs.takerRate!==.0005||p.costs.makerRate!==.0005||p.leverage!==20))
      throw Error('模拟成本参数不符');
    const funding=strict?await loadInstantFunding(p.source,p.buyAt,at,current?.signal??new AbortController().signal):cachedInstantFunding(p.source,p.buyAt,at);
    if(strict&&(!funding||funding.unavailable||funding.through<at||funding.from>p.buyAt))throw Error('资金费未覆盖决策时点');
    if(current&&p.recordId===current.id){
      const {ledger,mark,fills}=current;
      if(p.buyAt!==current.buyAt||!validInstantCostModel(p.costs)||!(mark>0)||!Number.isFinite(mark)||!(ledger.held>0)||
        fills[0]?.price!==p.entryPrice||Math.abs(fills[0].quantity*p.entryPrice-instantOpeningNotional(p))>1e-7*Math.max(1,instantOpeningNotional(p))||
        fills.some(f=>f.at>at))throw Error('当前模拟仓与成交明细不符');
      const costs=instantCosts(p.costs,[{...fills[0],at:p.buyAt},...fills.slice(1)],funding,at);
      return {net:ledger.realized-costs.total,pnl:ledger.held*mark-ledger.cost,cost:ledger.cost,margin:ledger.cost*.05};
    }
    const state=progress[i],r=state?.monitorResult;
    if(state?.manual||state?.alert||!validInstantCostModel(p.costs)||r?.status!=='open'||!r.endTime||
       (strict&&r.endTime!==Math.floor(at/60000)*60000)||r.endTime>at||at-r.endTime>60000||!r.endPrice||r.entryPrice!==p.entryPrice||r.openingAdditionPreview)
      throw Error('缺少开仓前最近一分钟的可靠模拟持仓估值');
    const v=instantPositionValuation(p,r,undefined,r.endPrice);
    const fills=instantCostFills({notional:instantOpeningNotional(p),entryPrice:p.entryPrice,
      entryAt:strict?p.buyAt:r.entryTime??p.buyAt,monitor:r,mirror:r.mirrorFill});
    const costs=instantCosts(p.costs,fills,funding,at);
    if(costs.fundingPending||costs.fundingUnavailable)throw Error('模拟资金费未核实');
    return {net:v.realizedPnl-costs.total,pnl:v.pnl!,cost:v.remainingCost,margin:v.margin};
  }));
  return {initial,settled,held};
}
