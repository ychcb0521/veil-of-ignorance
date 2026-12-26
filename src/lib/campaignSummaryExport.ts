/**
 * 【用户要求】交易战役导出 Excel 汇总表：排序方式与盈亏概览里的全部参数，一场战役一行，用于统计分析、找相关性。
 * 数值一律写成数字（不带单位、不按屏幕取整），单位写在表头；读不出的格子留空（不是 0）。
 * 每一列与卡片 / 详情页「盈亏概览」读同一个函数，导出的数与页面上的字一致（只差显示精度）。
 */
import { EXECUTION_WEAR_COMPONENT_RULES, EXECUTION_WEAR_FORMULA, EXECUTION_WEAR_RULE } from '@/lib/campaignExecutionWear';
import { campaignLimitedDrawdownText } from './fish/qualityCampaignRisk';
import { STATIC_DRAWDOWN_SELL_LABEL } from './fish/qualityStaticDrawdownSell';
import { ENTRY_EFFECTIVE_RISE_FORMULA, GEOMETRIC_GROWTH_METHOD_ONE, GEOMETRIC_GROWTH_METHOD_THREE, GEOMETRIC_GROWTH_METHOD_TWO, GEOMETRIC_GROWTH_RULE, POSITION_PROFIT_FORMULA, UNIT_METRICS_MISSING_RULE, UNIT_PROFIT_FORMULA, UNIT_PROFIT_RULE, UNIT_RISE_FORMULA, UNIT_RISE_RULE } from '@/lib/campaignUnitProfit';
import {
  rowExecutionWear,
  campaignLeverage,
  importanceValue,
  rowAddCount,
  rowAddEfficiency,
  rowMainPriceEfficiency,
  rowMirrorTpRank,
  rowPayoffRatio,
  rowPositionAmplification,
  rowPositionGeometricMultiple,
  rowPositionGeometricMultipleTheoretical,
  rowUnitRise,
  rowEntryEffectiveRisePct,
  rowGeometricGrowth,
  rowGeometricGrowthMagic,
  rowGeometricGrowthTheoretical,
  rowUnitProfit,
  rowPositionProfit,
  rowPositionProfitTheoretical,
  rowRelativePriceChange,
  rowMagicB,
  rowUnrealizedPriceChangePct,
  selfRatingLabel,
  type CampaignSortRow,
} from '@/lib/campaignListSort';
import { computeAsymmetricRiskContributionRates } from '@/lib/asymmetricRiskMetrics';
import { campaignOperationTime } from '@/lib/objectiveOperationTime';
import { formatBeijingTime } from '@/lib/timeFormat';
import type { XlsxCell, XlsxSheet } from '@/lib/xlsxWorkbook';
import { EFFECTIVE_PRICE_CHANGE_FORMULA, EFFECTIVE_PRICE_CHANGE_RULE, MAGIC_B_METHODS_DESCRIPTION, MAGIC_B_RULE, POSITION_GEOMETRIC_ALPHA_RULE } from '@/lib/campaignGeometricMetrics';
import { computeCampaignExpectanciesFromMagicB } from '@/lib/campaignMetrics';
import { classifyInstantCampaignExit } from '@/lib/fish/instantCampaignClassification';

type AsymmetricSummary = Parameters<typeof computeAsymmetricRiskContributionRates>[1];

export type CampaignSummaryExportOptions = {
  /** 镜像止盈的文字（与卡片同一个读数，由页面给，免得两处各写一套档名）。 */
  mirrorTpLabel: (row: CampaignSortRow) => string;
  /** 全表 DSI / USI 汇总（与统计概览「不对称风险」同一份），算每场的贡献率。 */
  asymmetricSummary: AsymmetricSummary;
};

const STATUS_LABEL: Record<string, string> = {
  active: '进行中',
  closed_profit: '盈利结束',
  closed_loss: '亏损结束',
  closed_breakeven: '打平结束',
  abandoned: '已放弃',
};

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

const timeText = (value: string | number | null | undefined): string | null => {
  const text = formatBeijingTime(value ?? null);
  return text === '—' ? null : text.slice(0, 16);
};

type Column = {
  header: string;
  width?: number;
  /** 「说明」工作表里这一列的口径。 */
  note: string;
  value: (row: CampaignSortRow, index: number) => XlsxCell;
};

export function campaignSummaryColumns(options: CampaignSummaryExportOptions): Column[] {
  const contribution = (row: CampaignSortRow) => computeAsymmetricRiskContributionRates(
    { campaign: row.campaign, payoffRatio: rowPayoffRatio(row) },
    options.asymmetricSummary,
  );
  return [
    { header: '序号', width: 6, note: '按导出时列表的排序次序编号。', value: (_row, index) => index + 1 },
    { header: '战役编号', width: 30, note: '战役的唯一编号（campaign_code）。', value: row => row.campaign.campaign_code ?? row.campaign.id },
    { header: '标题', width: 28, note: '战役标题。', value: row => row.campaign.title },
    { header: '标的', width: 14, note: '交易对。', value: row => row.campaign.symbol },
    { header: '方向', width: 6, note: '主多 / 主空。', value: row => (row.campaign.direction === 'main_short' ? '主空' : '主多') },
    { header: '状态', width: 9, note: '盈利结束 / 亏损结束 / 打平结束 / 进行中 / 已放弃。', value: row => STATUS_LABEL[row.campaign.status] ?? row.campaign.status },
    { header: '操作时间（北京）', width: 17, note: '客观操作时间（真实发生的时刻，北京时间），不是时光机里的模拟时间。', value: row => timeText(campaignOperationTime(row.legs, row.tradeRecords)) },
    { header: '开始（K线时间）', width: 17, note: '战役开始的 K 线（模拟）时间，北京时间。', value: row => timeText(row.campaign.opened_at) },
    { header: '结束（K线时间）', width: 17, note: '战役结束的 K 线（模拟）时间，北京时间；进行中为空。', value: row => timeText(row.campaign.closed_at) },
    {
      header: '持续（小时）', width: 10, note: '结束 − 开始，按 K 线时间算；进行中为空。',
      value: (row) => {
        const start = Date.parse(row.campaign.opened_at ?? '');
        const end = Date.parse(row.campaign.closed_at ?? '');
        return Number.isFinite(start) && Number.isFinite(end) && end >= start ? (end - start) / 3_600_000 : null;
      },
    },
    { header: '杠杆倍数', width: 8, note: '战役记录的初始杠杆，没记时取各腿里最大的那个（与卡片杠杆标签同一个数）。', value: row => { const v = campaignLeverage(row.campaign, row.legs); return v > 0 ? v : null; } },
    { header: '自评（0–5）', width: 9, note: '五点自评：1 非常差 · 2 很差 · 3 一般 · 4 很好 · 5 非常好；0 = 未评。', value: row => importanceValue(row.campaign) },
    { header: '自评（文字）', width: 9, note: '自评的量表文字；未评为空。', value: row => selfRatingLabel(importanceValue(row.campaign)) },
    { header: '镜像止盈', width: 13, note: '镜像止盈结果：已实现 / 未实现 × 盈利 / 持平 / 亏损（|b| ≤ 0.1 记持平），与卡片同一个读数。', value: row => options.mirrorTpLabel(row) },
    { header: '镜像止盈档位（0–5）', width: 12, note: '镜像止盈排序用的六档：0–2 = 未实现·亏损 / 持平 / 盈利，3–5 = 已实现·亏损 / 持平 / 盈利。', value: row => rowMirrorTpRank(row) },
    { header: '预期回撤（%）', width: 11, note: '主力开仓价到初始对冲边界的距离，占开仓价的百分数（3.35 表示 3.35%）。', value: row => (row.initialExpectedMaxDrawdownPct > 0 ? row.initialExpectedMaxDrawdownPct : null) },
    { header: '首仓涨跌幅（%）', width: 16, note: '战役的首仓涨跌幅，按主力方向计（空单价跌为正），百分数；主力未平仓为空。', value: row => finite(row.mainPriceChangePct) },
    { header: '首仓涨跌幅倍数 η', width: 18, note: '首仓涨跌幅 ÷ 预期回撤（倍）。', value: row => rowMainPriceEfficiency(row) },
    { header: '加仓效用', width: 9, note: 'b ÷ |η|，正负跟随 b；只算做过加仓的战役，首仓涨跌幅倍数显示为 0.00 时不算。', value: row => rowAddEfficiency(row) },
    { header: '加仓次数', width: 8, note: '真的成交过的加仓腿条数；没加仓为 0。', value: row => rowAddCount(row) },
    { header: '算术期望（R）', width: 12, note: '单场算术期望 Eᵢ = 50% × 盈亏比 − 50%。', value: row => computeCampaignExpectanciesFromMagicB(rowPayoffRatio(row)).arithmeticExpectancy },
    { header: '最大预期亏损（USDT）', width: 14, note: '初始最大预期亏损 L：主力从开仓价跌到初始对冲边界时的亏损（盈亏概览同名项）。', value: row => (row.initialExpectedMaxLoss > 0 ? row.initialExpectedMaxLoss : null) },
    { header: '已实现 P&L（USDT）', width: 14, note: '已实现盈亏（含平仓价校正，与盈亏概览同名项）。', value: row => finite(row.campaign.final_realized_pnl) },
    { header: '峰值涨幅（%）', width: 11, note: '主力有效持仓窗口内按方向计算的最大有利价格涨幅。', value: row => finite(row.peakPriceChangePct) },
    // 【用户要求】几何期望（原「几何增长」与「几何期望」合并）：三种算法各一列
    { header: '几何期望', width: 10, note: `${GEOMETRIC_GROWTH_METHOD_ONE}。${GEOMETRIC_GROWTH_RULE}`, value: row => finite(rowGeometricGrowth(row)) },
    { header: '几何期望（几何仓位）', width: 16, note: GEOMETRIC_GROWTH_METHOD_TWO, value: row => finite(rowGeometricGrowthMagic(row)) },
    { header: '几何期望（理论）', width: 14, note: GEOMETRIC_GROWTH_METHOD_THREE, value: row => finite(rowGeometricGrowthTheoretical(row)) },
    { header: '涨幅未兑现（%）', width: 12, note: '峰值涨幅 − 最终首仓涨跌幅。', value: row => rowUnrealizedPriceChangePct(row) },
    { header: '动态最大回撤（%）', width: 13, note: '有效持仓期间此前峰值到此后谷值的最大回撤；最后一次滚动对冲与主力同平时，窗口结束于该对冲开仓。', value: row => finite(row.dynamicMaxDrawdownPct) },
    // 【用户要求】2026-10-26 静态最大回撤紧跟动态最大回撤
    { header: '静态最大回撤（%）', width: 13, note: '有效持仓期间最不利价格离买入价的跌幅 ÷ 买入价：主多 = (买入价 − 最低价) ÷ 买入价，主空看最高价；从未跌破买入价为 0。与动态最大回撤同一窗口。', value: row => finite(row.staticMaxDrawdownPct) },
    { header: '仓位放大（倍）', width: 11, note: '（主方向总名义仓位 − 镜像止盈名义仓位）÷ 初始开仓名义仓位；分母保留最初主力与镜像合计敞口，各项都是名义仓位（开仓价 × 币量），单位 USDT。', value: row => finite(rowPositionAmplification(row)) },
    { header: '几何仓位（倍）', width: 25, note: `实际几何仓位取最后一次加仓后的即时几何仓位。最后一次加仓后市值 ÷ 首仓按该成交价折算的市值（USDT），首仓含初始主力和镜像。${POSITION_GEOMETRIC_ALPHA_RULE}`, value: row => finite(rowPositionGeometricMultiple(row)) },
    { header: '几何仓位（理论）', width: 24, note: '几何仓位（理论），即理论仓位几何累积倍数。(1−αf) × ∏(1+α理论)；首次计入落袋预算，后续按实际加仓前成本线推算，不扣 G。', value: row => finite(rowPositionGeometricMultipleTheoretical(row)) },
    { header: '相对涨幅（倍）', width: 12, note: `${EFFECTIVE_PRICE_CHANGE_FORMULA}，按倍数导出公式比值。${EFFECTIVE_PRICE_CHANGE_RULE}`, value: row => finite(rowRelativePriceChange(row)) },
    { header: '盈亏比', width: 12, note: '已实现净盈亏 ÷ 初始最大预期亏损 L₀；没有加仓的战役同样计算。', value: row => finite(rowPayoffRatio(row)) },
    { header: '神奇的 b', width: 12, note: `${MAGIC_B_METHODS_DESCRIPTION} ${MAGIC_B_RULE}`, value: row => finite(rowMagicB(row)) },
    // 【用户要求】L_磨损：多空平仓价差、对冲委托/成交差、对冲数量差，与中途对冲磨损合并
    { header: 'L_磨损', width: 10, note: `与盈亏比同一单位（金额 ÷ 初始最大预期亏损 L₀）。${EXECUTION_WEAR_FORMULA}。${Object.values(EXECUTION_WEAR_COMPONENT_RULES).join('')}${EXECUTION_WEAR_RULE}`, value: row => finite(rowExecutionWear(row).total) },
    { header: 'L_磨损·中途对冲', width: 14, note: 'L_磨损括号里的第一部分（÷ L₀）：中途对冲空单（不含锁住行情的那几张）的已实现盈亏之和。', value: row => finite(rowExecutionWear(row).hedge) },
    { header: 'L_磨损·最终对冲', width: 14, note: 'L_磨损括号里的第二部分（÷ L₀）：多空平仓价差 + 对冲委托/成交差 + 对冲数量差。', value: row => finite(rowExecutionWear(row).total == null ? null : rowExecutionWear(row).other) },
    { header: '开仓价的有效涨幅（%）', width: 24, note: `${ENTRY_EFFECTIVE_RISE_FORMULA}；开仓价取初始主力与镜像同批仓位的币量加权价，不使用后续加仓价或持仓均价。缺少依据时留空。`, value: row => finite(rowEntryEffectiveRisePct(row)) },
    { header: '单位涨幅 ΔP', width: 12, note: `${UNIT_RISE_FORMULA}。${UNIT_RISE_RULE}${UNIT_METRICS_MISSING_RULE}`, value: row => finite(rowUnitRise(row)) },
    { header: '单位利润 U（USDT）', width: 14, note: `${UNIT_PROFIT_FORMULA}。${UNIT_PROFIT_RULE}`, value: row => finite(rowUnitProfit(row)) },
    { header: '仓位利润 W（USDT）', width: 14, note: `${POSITION_PROFIT_FORMULA}，几何仓位取实际值。单位 USDT。`, value: row => finite(rowPositionProfit(row)) },
    { header: '仓位利润 W（理论，USDT）', width: 16, note: 'W（理论）= U × 几何仓位（理论）。单位 USDT。', value: row => finite(rowPositionProfitTheoretical(row)) },
    { header: 'DSI 贡献（%）', width: 10, note: '这场亏损战役 b² 占全表亏损组平方和的比例（百分数）；盈利战役为空。', value: row => finite(contribution(row).dsiContributionPct) },
    { header: 'USI 贡献（%）', width: 10, note: '这场盈利战役 b² 占全表盈利组平方和的比例（百分数）；亏损战役为空。', value: row => finite(contribution(row).usiContributionPct) },
    // 【用户要求】2026-12-09 增量补齐 4 列（追加在原 47 列之后，不破坏既有列顺序与字段语义）
    { header: '选鱼源', width: 20, note: '触发开仓的选鱼算法来源（如 BSS 原值、ADX-自制 原值或组合）。', value: row => classifyInstantCampaignExit(row.campaign, row.tradeRecords).detectorSource || null },
    { header: '手续费与毛净盈亏拆分', width: 38, note: '毛盈亏、手续费/资金费与净盈亏拆分（USDT）。', value: row => classifyInstantCampaignExit(row.campaign, row.tradeRecords).feePnlSplitText || null },
    { header: '退出原因与退出分类', width: 34, note: '区分「正常退出」「巡检确认漏退（离线迟退）」「手动卖出/接管」，并给出具体触发规则名。', value: row => classifyInstantCampaignExit(row.campaign, row.tradeRecords).exitSummaryText || null },
    { header: '理论触发时间与价格', width: 44, note: '离线迟退单同时记录历史理论触发点与实际补平点，便于量化离线滑点损耗。', value: row => classifyInstantCampaignExit(row.campaign, row.tradeRecords).theoreticalTriggerText || null },
  ];
}

/** 两张工作表：「战役汇总」（一场一行）与「说明」（逐列口径）。 */
export function buildCampaignSummarySheets(rows: readonly CampaignSortRow[], options: CampaignSummaryExportOptions): XlsxSheet[] {
  const columns = campaignSummaryColumns(options);
  if (rows.some(row => campaignLimitedDrawdownText(row.campaign) !== '—')) {
    const index = columns.findIndex(column => column.header === '静态最大回撤（%）');
    columns.splice(index + 1, 0, { header: STATIC_DRAWDOWN_SELL_LABEL, width: 25,
      note: '从该场交易冻结的组合算法读取设置。分段组合分别显示前段和后段。',
      value: row => campaignLimitedDrawdownText(row.campaign) });
  }
  return [
    {
      name: '战役汇总',
      columns: columns.map(column => ({ header: column.header, width: column.width })),
      rows: rows.map((row, index) => columns.map(column => {
        try {
          return column.value(row, index);
        } catch {
          return null;
        }
      })),
    },
    {
      name: '说明',
      columns: [{ header: '列', width: 24 }, { header: '口径', width: 100 }],
      rows: columns.map(column => [column.header, column.note]),
    },
  ];
}
