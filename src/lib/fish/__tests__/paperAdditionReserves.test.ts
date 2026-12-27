import {it,expect,vi} from 'vitest';
import {readPaperAdditionReserves} from '../paperAdditionReserves';
const mocks=vi.hoisted(()=>({positions:vi.fn(),progress:vi.fn()}));
vi.mock('../instantCampaignStore',()=>({readPaperBudgetPositions:mocks.positions}));
vi.mock('../instantPositionProgress',async original=>({...await original<typeof import('../instantPositionProgress')>(),readInstantPositionProgress:mocks.progress}));
it('requires same-owner, same-time evidence and accounts for peer leverage, fees and losses',async()=>{
 const mine={recordId:'mine',buyAt:60000};
 const other={recordId:'other',buyAt:60000,entryPrice:100,marginUsdt:10,leverage:10,
   instantPosition:{availableUsdt:100},costs:{version:'instant-cost-v1',makerRate:.0002,takerRate:.001}};
 const read=()=>readPaperAdditionReserves('user','mine',60000,120000);
 mocks.positions.mockResolvedValueOnce(null).mockResolvedValueOnce([mine]).mockResolvedValue([mine,other]);
 expect(await read()).toBeNull();
 expect(await read()).toEqual([]);
 const result={status:'open',entryPrice:100,entryTime:60000,endTime:120000,endPrice:98};
 mocks.progress.mockResolvedValueOnce([null]).mockResolvedValueOnce([{monitorResult:{...result,endTime:60000}}])
   .mockResolvedValue([{monitorResult:result}]);
 expect(await read()).toBeNull();
 expect(await read()).toBeNull();
 expect(await read()).toEqual([{at:120000,availableUsdt:100,reserved:12.1}]);
 expect(mocks.progress).toHaveBeenCalledWith('user',['other']);
});
