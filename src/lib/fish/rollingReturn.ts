import type { DeepDigFeatureDef } from '../deepDig/features';

export const ROLLING_RETURN_ID = 'fish-rolling-return-v1';
export const returnLabel = (hours: number) => hours + '小时涨幅';
export const rollingReturn: DeepDigFeatureDef = {
  id: ROLLING_RETURN_ID, builtin: true, interval: '5m', avgHours: 24,
  name: returnLabel(24), short: returnLabel(24),
  definition: '最新已收盘价相对指定小时数前收盘价的涨跌幅。上涨为正，下跌为负，阈值 5 表示 5%。',
  formula: '100 * (C - ago(C, avgh)) / ago(C, avgh)',
  scale: 1, unit: '%', positive: '1', control: '0',
};
