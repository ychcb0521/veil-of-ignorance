/**
 * 交易战役按亲自交易、持仓监测、即时交易分板块。
 * 持仓监测沿用 quality 标识；旧链接 section=sell / section=detect 继续打开同一板块。
 */
export const CAMPAIGN_SECTIONS = [{ id: 'personal', label: '亲自交易' }, { id: 'quality', label: '持仓监测' }, { id: 'instant', label: '即时交易' }] as const;
export type CampaignSection = typeof CAMPAIGN_SECTIONS[number]['id'];
export type InstantCampaignMode = 'live' | 'sim';
export function instantCampaignMode(campaign: Pick<import('@/types/journal').TradeCampaign, 'comparison'>): InstantCampaignMode {
  return campaign.comparison?.liveUsdt ? 'live' : 'sim';
}
export function campaignSection(search: string): CampaignSection {
  const value = new URLSearchParams(search).get('section');
  if (value === 'personal') return 'personal';
  return value === 'quality' || value === 'sell' || value === 'detect' ? 'quality' : 'instant';
}
/** 战役编号仍按来源区分（固定卖出方案做探测的那场为 detect，其余为 sell），两种都能打开同一场。 */
export function qualityCampaignId(key: string, section: 'sell' | 'detect' = 'sell') { return `fish-${section}-${key}`; }
export const isQualityCampaignId = (id?: string) => /^fish-(sell|detect)-[\w-]+$/.test(id ?? '');
export const isInstantCampaignId = (id?: string) => /^fish-instant-[\w-]+$/.test(id ?? '');
export const isPaperCampaignId = (id?: string) => isQualityCampaignId(id) || isInstantCampaignId(id);
export const campaignSectionLabel = (section: CampaignSection) => CAMPAIGN_SECTIONS.find(item => item.id === section)!.label;
/** Old detection and sell URLs can resolve to the same frozen run. */
export const qualityCampaignTrashKey = (id: string) => id.replace(/^fish-detect-/, 'fish-sell-');
export function qualityCampaignPath(key: string, section: 'sell' | 'detect' = 'sell') { return `/journal/campaigns/${qualityCampaignId(key, section)}?section=quality`; }
