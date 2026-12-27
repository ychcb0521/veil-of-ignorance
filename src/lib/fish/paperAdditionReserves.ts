import {readPaperBudgetPositions} from './instantCampaignStore';
import {readInstantPositionProgress} from './instantPositionProgress';
import {instantOpeningNotional,instantPositionValuation} from './instantCampaign';
import {instantCostFills,validInstantCostModel} from './instantCosts';
import type {PaperReserve} from './paperAdditionBudget';

// Only completed checkpoints at the decision time can establish another position's usage.
// Two concurrent adds cannot both spend a stale pre-add balance: an unfinished peer blocks sizing.
export async function readPaperAdditionReserves(owner:string,recordId:string,buyAt:number,at:number):Promise<PaperReserve[]|null>{
  if(!owner || !recordId || !(at>=buyAt)) return null;
  const positions=await readPaperBudgetPositions(owner);
  if(!positions || positions.filter(p=>p.recordId===recordId && p.buyAt===buyAt).length!==1) return null;
  if(positions.filter(p=>p.recordId===recordId).length!==1) return null;
  const peers=positions.filter(p=>p.recordId!==recordId);
  if(!peers.length) return [];
  const progress=await readInstantPositionProgress(owner,peers.map(p=>p.recordId));
  const reserves:PaperReserve[]=[];
  for(const [i,p] of peers.entries()){
    const state=progress[i], result=state?.monitorResult, costs=p.costs;
    if(!p.instantPosition || !validInstantCostModel(costs) || state?.manual || state?.alert ||
       result?.status!=='open' || result.endTime!==at || !Number.isFinite(result.endPrice) || !(result.endPrice!>0) ||
       p.buyAt>at || result.entryPrice!==p.entryPrice || result.openingAdditionPreview) return null;
    const held=instantPositionValuation(p,result,undefined,result.endPrice);
    const fills=instantCostFills({notional:instantOpeningNotional(p),entryPrice:p.entryPrice,
      entryAt:result.entryTime??p.buyAt,monitor:result,mirror:result.mirrorFill});
    const fees=fills.reduce((sum,f)=>sum+f.quantity*f.price*(f.maker?costs.makerRate:costs.takerRate),0);
    // Do not lend another position's gains. Reserve its losses in addition to its occupied margin.
    const reserved=held.margin+fees+Math.max(0,-held.realizedPnl)+Math.max(0,-held.pnl!);
    reserves.push({at,availableUsdt:p.instantPosition.availableUsdt,reserved});
  }
  return reserves;
}
