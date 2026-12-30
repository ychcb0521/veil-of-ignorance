import {it,expect,vi} from 'vitest';
import {equityAtAdmission} from '../paperEquityLedger';
import {sizeInstantEntry} from '../instantPositionSettings';

const jobs=vi.hoisted(()=>vi.fn());
vi.mock('../instantCampaignStore',()=>({readEquityJobs:jobs}));
vi.mock('../instantPositionSettings',async importOriginal=>({
 ...await importOriginal<typeof import('../instantPositionSettings')>(),
 readInstantPositionSettings:()=>({availableUsdt:1000}),
}));
vi.mock('../instantCampaign',()=>({buildInstantCampaignData:()=>({})}));
vi.mock('../../campaignRealizedPnl',()=>({computeCampaignRealizedPnl:()=>({settled:true,total:100})}));
it('只读取此模板模拟净损益，未确认仓位及未来结算阻止新仓',async()=>{
 const read=()=>equityAtAdmission('paper','fixed',3000);
 jobs.mockResolvedValue([]);
 expect(sizeInstantEntry(await read()).marginUsdt).toBe(30);
 const input={buyAt:1,monitor:{templateId:'fixed'},instantPosition:{paperEquity:{initial:1000}}};
 jobs.mockResolvedValue([{input,snapshot:{sell:{at:2000}}}]);
 expect(sizeInstantEntry(await read()).marginUsdt).toBe(33);
 jobs.mockResolvedValue([{input,snapshot:{sell:{at:4000}}}]);
 await expect(read()).rejects.toThrow();
 jobs.mockResolvedValue([{input}]);
 await expect(read()).rejects.toThrow();
});
