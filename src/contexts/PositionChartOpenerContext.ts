import { createContext } from 'react';
import type { InstantPositionFill } from '@/lib/fish/instantCampaign';

/** 【用户要求】2026-12-07 渔面板里的币安实盘持仓可直接打开该持仓的盘面（与底部仓位列表同一入口）。 */
export type OpenPositionChart = (symbol: string, source?: InstantPositionFill['source'], livePositionKey?: string, instantPositionId?: string) => void;
export const PositionChartOpenerContext = createContext<OpenPositionChart | null>(null);
