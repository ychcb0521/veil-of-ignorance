import { expect, it, vi } from 'vitest';
import { changeOpenOrder, createOpenOrderReader } from '../../../../scripts/usdt-open-orders';
import { instantPendingConditions } from '../instantPendingConditions';
import type { InstantPositionFill } from '../instantCampaign';
import type { QualityResult } from '../quality';
import { defaultBoxStop } from '../qualityBoxStop';
import { DBL5_MIRROR_MODE } from '../qualityMirror';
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

it('keeps low-price trigger prices that Binance returns in scientific notation (AKEUSDT 2026-12-07)', async () => {
  const order = { symbol:'AKEUSDT', side:'SELL', positionSide:'LONG', updateTime:2, algoStatus:'NEW', orderType:'STOP_MARKET' };
  const request = vi.fn().mockResolvedValueOnce([])
    .mockResolvedValueOnce([{...order,algoId:'1',triggerPrice:'4.87E-4',quantity:'564533'},{...order,algoId:'2',triggerPrice:'5.293e-4',closePosition:true}]);
  const { orders } = await createOpenOrderReader(request, () => 1)();
  expect(orders.map(order => order.trigger)).toEqual(['0.000487', '0.0005293']);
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

it('counts only priced protections and selects the first full-position stop a falling price reaches', () => {
  const veto = {enabled:true, direction:'>=', label:'回撤', kind:'static-drawdown'};
  const position = {id:'paper',source:{symbol:'ADAUSDT'},buyAt:100,entryPrice:2,marginUsdt:10,leverage:10,
    monitor:{plan:{rule:{metric:'raw',direction:'<',threshold:-10}, holdingVetoes:[
      {...veto,id:'loose',threshold:10},{...veto,id:'tight',threshold:5},
      {...veto,id:'trail',kind:'dynamic-drawdown',threshold:10},
      {...veto,id:'indicator',kind:'indicator',threshold:25},
      {...veto,id:'box',kind:'box-stop',boxStop:{...defaultBoxStop(),confirmation:'touch'}},
    ], mirrorTakeProfit:{enabled:true,mode:DBL5_MIRROR_MODE,sellPct:50}}}} as unknown as InstantPositionFill;
  const result = {endTime:200,openingAdditionPreview:{at:200,round:1,price:1.9,quantity:7},
    boxStopStates:{box:{confirmedAt:201,line:1.99}},peakPct:0} as unknown as QualityResult;
  const rows = instantPendingConditions(position,result);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({kind:'stop',price:1.9,quantity:50});
  expect(instantPendingConditions(position,{...result, endTime:201})[0].price).toBe(1.99);
  expect(instantPendingConditions(position,{...result, peakPct:20})[0].price).toBeCloseTo(2.16);
  const onlySignals = {...position, monitor:{...position.monitor!,plan:{...position.monitor!.plan,holdingVetoes:[]}}};
  expect(instantPendingConditions(onlySignals,result)).toEqual([]);
  const event={...onlySignals,monitor:{...onlySignals.monitor,plan:{...onlySignals.monitor.plan,
    mirrorTakeProfit:{enabled:true,mode:'event-mirror-v1',gainPct:5,sellPct:50}}}} as unknown as InstantPositionFill;
  expect(instantPendingConditions(event,result)).toEqual([]);
});

it('amends only the selected limit order and rejects a stale revision before a write', async () => {
  const order = {source:'regular' as const, symbol:'ABCUSDT', id:'9007199254740993888', type:'LIMIT', side:'SELL' as const, updatedAt:22};
  const row = {...order, orderId:order.id, updateTime:22, origQty:'10', executedQty:'2', status:'PARTIALLY_FILLED'};
  const request = vi.fn().mockResolvedValue(row);
  const action = {kind:'limit' as const, quantity:'6', price:'1.0370'};
  await changeOpenOrder(request,{ order, action });
  expect(request.mock.calls[1]).toEqual(['PUT','/fapi/v1/order',{symbol:order.symbol,orderId:order.id,side:'SELL',quantity:'6',price:'1.0370'}]);
  request.mockClear().mockResolvedValue({...row, updateTime:23});
  await expect(changeOpenOrder(request,{ order, action })).rejects.toThrow('已变化');
  expect(request).toHaveBeenCalledTimes(1);
});

it('cancels just the verified algo id and checks the exchange acknowledgement', async () => {
  const order = {source:'algo' as const, symbol:'ABCUSDT', id:'321', type:'STOP_MARKET', side:'SELL' as const, updatedAt:22};
  const request = vi.fn().mockResolvedValueOnce({...order, algoId:order.id, orderType:order.type, algoStatus:'NEW',updateTime:22})
    .mockResolvedValueOnce({algoId:'999',code:'200'});
  await expect(changeOpenOrder(request,{order,action:{kind:'cancel'}})).rejects.toThrow('待核实');
  expect(request.mock.calls[1]).toEqual(['DELETE','/fapi/v1/algoOrder',{algoId:'321'}]);
});
