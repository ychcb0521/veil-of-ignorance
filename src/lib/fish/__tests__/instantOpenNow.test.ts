// 【用户要求】2026-12-07「不用等收盘，直接市价开」：模拟盘开仓价仍取这一分钟开盘价，但不再等这一分钟收盘。
import { expect, it, vi } from 'vitest';
import { freezeInstantPosition, type InstantPositionInput } from '@/lib/fish/instantCampaign';
import { readCurrentMinuteOpen } from '@/lib/fish/instantPositionQuote';
import { estimatePaperMirror, PAPER_FIXED_MIRROR_V1 } from '@/lib/fish/paperRecoveryPolicy';
import { instantPendingConditions } from '@/lib/fish/instantPendingConditions';

const minute = Date.UTC(2026, 11, 7, 0, 46);
const input = { id: 'x', source: { symbol: 'JELLYJELLYUSDT', exchange: 'binance' }, buyAt: minute + 10_430 } as unknown as InstantPositionInput;

it('arms the fixed AKE paper fraction even when the template uses fee sizing in live trading',async()=>{
  const trade={symbol:'AKEUSDT',at:1796994919663,price:.0006041,tradeId:'303018599'}, effectiveAt=1796994945144;
  const clock=vi.spyOn(Date,'now').mockReturnValue(effectiveAt);
  const plan={mirrorTakeProfit:{enabled:true,gainPct:2.5,sellPct:58.3,liveSizing:'mirror-live-fee-breakeven-v1'}};
  const position={...input,id:'fish-instant-1e6z31jb36kmr',buyAt:trade.at,source:{symbol:trade.symbol,exchange:'binance'},
    instantPosition:{version:1,leverage:20,marginPct:5,availableUsdt:500.82360322},
    monitor:{plan},paperAdmission:{version:'paper-recovery-v3',state:'eligible',confirmedAt:1796994919289,trade}} as unknown as InstantPositionInput;
  const load=vi.fn(async()=>{throw Error('expected the paper entry trade');});
  try{
    const opened=await freezeInstantPosition(position,load,new AbortController().signal);
    const order=opened.paperMirrorOrder!;
    expect(order).toMatchObject({sizing:PAPER_FIXED_MIRROR_V1,effectiveAt,trigger:.0006192025,source:'CONTRACT_PRICE'});
    expect(order.quantity).toBeCloseTo(483330.84038612805,7);
    expect(plan.mirrorTakeProfit.liveSizing).toBe('mirror-live-fee-breakeven-v1');
    const bar={openTime:1796997180000,open:.0006151,high:.0006232};
    expect(estimatePaperMirror(order,bar,false,order.initial)).toMatchObject({fraction:.583,price:.0006192025});
    expect(instantPendingConditions(opened)[0]).toMatchObject({mirrorSource:'pre-armed',at:effectiveAt,price:order.trigger,quantity:order.quantity});
    expect(instantPendingConditions({...opened,paperMirrorOrder:undefined})[0]).toMatchObject({mirrorSource:'monitor'});
    expect((await freezeInstantPosition({...position,paperAdmission:undefined},load,new AbortController().signal,async()=>trade.price,trade.at)).paperMirrorOrder).toBeUndefined();
  } finally {clock.mockRestore();}
});

it('这一分钟未收盘时直接读开盘价开仓，不调用需要收盘的历史取数', async () => {
  const load = vi.fn(async () => { throw Error('该信号时刻尚未全部收盘'); });
  const readOpen = vi.fn(async () => 0.0449);
  const opened = await freezeInstantPosition(input, load, new AbortController().signal, readOpen, minute + 20_000);
  expect(opened.entryPrice).toBe(0.0449);
  expect(readOpen).toHaveBeenCalledWith(input.source, minute, expect.anything());
  expect(load).not.toHaveBeenCalled();
});

it('已收盘或没有实时读价时按原方式取收盘后的 K 线', async () => {
  const bar = { openTime: minute, open: 0.0448, high: 0.045, low: 0.0447, close: 0.0449, volume: 1, quoteVolume: 1, takerBuyVolume: 0, takerBuyQuoteVolume: 0 };
  const load = vi.fn(async () => [bar]);
  const readOpen = vi.fn(async () => 1);
  expect((await freezeInstantPosition(input, load, new AbortController().signal, readOpen, minute + 61_000)).entryPrice).toBe(0.0448);
  expect((await freezeInstantPosition(input, load, new AbortController().signal)).entryPrice).toBe(0.0448);
  expect(readOpen).not.toHaveBeenCalled();
});

it('币安 1 分钟 K 线开盘价：核对开盘时刻，非币安市场不读', async () => {
  const request = vi.fn(async () => new Response(JSON.stringify([[minute, '0.04490', '0.0450', '0.0448', '0.0449']])));
  expect(await readCurrentMinuteOpen(input.source, minute, new AbortController().signal, request as typeof fetch)).toBe(0.0449);
  expect(String((request.mock.calls[0] as unknown[])[0])).toContain('startTime=' + minute);
  const wrong = vi.fn(async () => new Response(JSON.stringify([[minute - 60_000, '1']])));
  await expect(readCurrentMinuteOpen(input.source, minute, new AbortController().signal, wrong as typeof fetch)).rejects.toThrow();
  await expect(readCurrentMinuteOpen({ ...input.source, exchange: 'okx' } as InstantPositionInput['source'], minute, new AbortController().signal)).rejects.toThrow();
});
