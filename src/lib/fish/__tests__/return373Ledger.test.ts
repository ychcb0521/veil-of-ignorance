import {it,expect,vi} from 'vitest';
import {instantCostModel} from '../instantCosts';
import {equityAtAdmission,return373Reader} from '../paperEquityLedger';
const db=vi.hoisted(()=>({jobs:[] as unknown[],progress:[] as unknown[],through:180000}));
vi.mock('../instantCampaignStore',()=>({readEquityJobs:async()=>db.jobs}));
vi.mock('../instantPositionProgress',()=>({readInstantPositionProgress:async()=>db.progress}));
vi.mock('../instantFunding',()=>({loadInstantFunding:async()=>({from:61000,through:db.through,events:[{at:90000,rate:.001,markPrice:100}]})}));
it('uses current fills, peer at the close, fees and funding, rejects stale data',async()=>{
 const job=(recordId:string)=>{
  const input={recordId,source:{symbol:'ABCUSDT'},instantPosition:{paperEquity:{initial:1000}},monitor:{templateId:'new',plan:{paperGap:{return373B:'return373b-v1'}}},buyAt:61000};
  return {input,opened:{...input,entryPrice:100,marginUsdt:30,leverage:20,costs:instantCostModel({makerRate:.0005,takerRate:.0005})}};
 };
 db.jobs=[job('own'),job('peer')];
 const r={status:'open',endTime:180000,entryTime:60000,entryPrice:100,endPrice:120};
 db.progress=[undefined,{monitorResult:r}];
 const read=return373Reader('me','new','own',61000,new AbortController().signal);
 const calc=()=>read(180000,115,[
  {side:'buy',price:100,quantity:6,maker:false,at:60000},
  {side:'sell',price:110,quantity:2,maker:true,at:120000},
  {side:'buy',price:110,quantity:1,maker:false,at:150000}
 ],{held:5,cost:510,realized:20});
 const cash=1000+20-(600+220+110+600)*.0005-1.2;
 const result=await calc();
 expect(result?.free).toBeCloseTo(cash+65+120-1110*.05,9);
 expect(result?.room).toBeCloseTo(cash-1110*.0954775,9);
 r.endTime=120000;
 await expect(calc()).rejects.toThrow();
 r.endTime=180000;
 db.through=179999;
 await expect(calc()).rejects.toThrow();
 db.jobs=[job('peer')];db.progress=[{monitorResult:r}];db.through=181000;
 const entry=await equityAtAdmission('me','new',181000,true);
 expect(entry.paperEquity?.equity).toBeCloseTo(1119.1);
 expect(entry.availableUsdt).toBeCloseTo(1089.1);
});
