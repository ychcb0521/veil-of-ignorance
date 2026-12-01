import { expect, it, vi } from 'vitest';
import { createOpenOrderReader } from '../../../../scripts/usdt-open-orders';
import { instantPendingConditions } from '../instantPendingConditions';
import type { InstantPositionFill } from '../instantCampaign';
import type { QualityResult } from '../quality';
import { mirrorHardStopStage } from '../qualityMirrorHardStopStages';

it('reads all symbols in both books, preserves IDs, shares concurrent reads and replaces removed orders', async () => {
  let now = 1;
  const order = { symbol:'OTHERUSDT', side:'SELL', positionSide:'LONG', updateTime:2 };
  const request = vi.fn().mockResolvedValueOnce([{...order,type:'LIMIT',status:'PARTIALLY_FILLED',orderId:'9007199254740993123',origQty:'3.4',executedQty:'1.2'}])
    .mockResolvedValueOnce([{...order,orderType:'STOP_MARKET',algoStatus:'NEW',algoId:'9007199254740993123',triggerPrice:'0.1982',closePosition:true}]);
  const read = createOpenOrderReader(request, () => now);
  const [a,b] = await Promise.all([read(), read()]);
  expect(request.mock.calls).toEqual([['GET','/fapi/v1/openOrders'],['GET','/fapi/v1/openAlgoOrders']]);
  expect(a).toBe(b);
  expect(a.orders).toMatchObject([{source:'regular',id:'9007199254740993123',executed:'1.2'}, {source:'algo',trigger:'0.1982',closePosition:true}]);
  now += 16_000;
  request.mockResolvedValueOnce([]).mockRejectedValueOnce(Error('offline'));
  await expect(read()).rejects.toThrow('offline');
  now += 16_000;
  request.mockResolvedValue([]);
  expect((await read()).orders).toEqual([]);
});

it('projects the active simulated mirror and stop, then switches to the after-mirror condition', () => {
  const veto = { enabled:true,kind:'static-drawdown',direction:'>=',label:'回撤' };
  const position = { id:'paper',source:{symbol:'ADAUSDT'},buyAt:100,marginUsdt:10,leverage:10,entryPrice:2,
    monitor:{plan:{mirrorTakeProfit:{enabled:true,gainPct:5,sellPct:40},holdingVetoes:[
      {...veto,id:'before',threshold:8,mirrorStage:mirrorHardStopStage('before')},
      {...veto,id:'after',threshold:3,mirrorStage:mirrorHardStopStage('after')}]}} } as InstantPositionFill;
  expect(instantPendingConditions(position)).toMatchObject([{price:2.1,quantity:20},{price:1.84,quantity:50}]);
  const result = {endTime:200,mirrorFill:{at:190,atOpen:true,price:2.1,fraction:.4,gainPct:5}} as QualityResult;
  expect(instantPendingConditions(position,result)).toMatchObject([{price:1.94,quantity:30}]);
  expect(instantPendingConditions(position,{...result,status:'closed'})).toEqual([]);
});
