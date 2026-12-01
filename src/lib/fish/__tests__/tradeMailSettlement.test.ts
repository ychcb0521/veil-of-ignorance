import { expect, it, vi } from 'vitest';
import { settledTradeNotice } from '../tradeMailSettlement';
import { tradeMailContent, type TradeNotice } from '../tradeMailEvents';
import type { UsdtLiveCampaign } from '../usdtLiveCampaign';
import { buildUsdtLiveCampaignData } from '../usdtLiveCampaignProjection';
import { buildCampaignCardData } from '@/lib/campaignListCache';

const archive = vi.hoisted(() => ({ rows: [] as {campaign: UsdtLiveCampaign}[] }));
vi.mock('../usdtLiveCampaignStore', () => ({
  readUsdtCampaigns: async (_owner: string, include: (row: {campaign: UsdtLiveCampaign}) => boolean) => archive.rows.filter(include),
}));
vi.mock('../instantCampaignStore', () => ({ readInstantCampaignJob: async () => undefined }));

it('uses the journal settlement for the exact final Binance order and never takes another campaign or a partial exit', async () => {
  const first = { id:'1', orderId:'100', at:1000, side:'BUY' as const, action:'open' as const,
    quantity:'2', positionQuantity:'2', price:'100', realized:0, commission:0.1, commissionAsset:'USDT' };
  const sale = { ...first, side:'SELL' as const, action:'reduce' as const, id:'2', orderId:'101', at:2000,
    quantity:'1', positionQuantity:'1', price:'105', realized:5 };
  const last = { ...sale, id:'3', orderId:'102', at:3000, price:'98', realized:-2 };
  const campaign: UsdtLiveCampaign = {symbol:'AAAUSDT',direction:'long',positionSide:'BOTH',asset:'USDT',openedAt:1000,
    closedAt:3000,quantity:'0',followId:'fish-instant-a',fills:[first,sale,last]};
  archive.rows = [{campaign}];
  const notice: TradeNotice = {id:'message',campaignId:campaign.followId,market:campaign.symbol,symbol:campaign.symbol,
    route:'liveSell',orderId:last.orderId,fillId:last.id,at:last.at,sellReason:'DBL-5 防守线断裂',fullExit:true};
  const enriched = await settledTradeNotice('owner',notice);
  const card = buildCampaignCardData(buildUsdtLiveCampaignData('owner',campaign));
  expect(enriched.payoffPercent).toBeCloseTo(45);
  expect(enriched.payoffPercent).toBe(card.profitCaptureRatio);
  expect(tradeMailContent(enriched).message).toContain('战役盈亏比 b　0.45');
  for (const patch of [{orderId:sale.orderId,fillId:sale.id,fullExit:false},{fillId:'different'},{campaignId:'other'}]) {
    expect((await settledTradeNotice('owner',{...notice,...patch})).payoffPercent).toBeUndefined();
  }
});
