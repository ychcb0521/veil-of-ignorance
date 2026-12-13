/** 计算器已选定位置与增量后才有 T、K 和数量。两项成交条件只约束本次新增仓位。 */
export const ADDITION_CONTINUATION_VERSION = 'addition-continuation-v1' as const;
export const ADDITION_CONTINUATION_V2 = 'addition-continuation-v2' as const;

export interface AdditionContinuationRule {
  version: typeof ADDITION_CONTINUATION_VERSION | typeof ADDITION_CONTINUATION_V2;
  /** 收盘价间隔数。斜率与延续价差共用 bars + 1 个已完成的 5 分钟收盘价。 */
  bars: number;
  slopeEnabled: boolean;
  minSlope: number;
  rewardRiskEnabled: boolean;
  minRR: number;
  /** v2 专用。仅策略第 1 轮覆盖 minRR，含备选分支。 */
  firstRoundMinRR?: number;
  /** 单边假设成本，基点。只用于延续收益风险比。 */
  feeBps: number;
}

export const defaultAdditionContinuation = (): AdditionContinuationRule => ({
  version: ADDITION_CONTINUATION_VERSION, bars: 36,
  slopeEnabled: true, minSlope: 0, rewardRiskEnabled: true, minRR: 0.25, feeBps: 5,
});

export function validateAdditionContinuation(rule: AdditionContinuationRule, calculator = true) {
  if (rule?.version !== ADDITION_CONTINUATION_VERSION && rule?.version !== ADDITION_CONTINUATION_V2)
    throw Error('加仓趋势与性价比执行版本不可用');
  if (rule.version === ADDITION_CONTINUATION_V2) {
    if (typeof rule.firstRoundMinRR !== 'number' || !Number.isFinite(rule.firstRoundMinRR) || rule.firstRoundMinRR < 0)
      throw Error('首轮加仓收益风险比下限须为非负有限数字');
  } else if (rule.firstRoundMinRR !== undefined) throw Error('首轮独立收益风险比需要加仓趋势与性价比 v2');
  if (typeof rule.slopeEnabled !== 'boolean' || typeof rule.rewardRiskEnabled !== 'boolean')
    throw Error('加仓趋势与性价比开关无效');
  if (!calculator && (rule.slopeEnabled || rule.rewardRiskEnabled))
    throw Error('加仓趋势与性价比条件仅适用于计算器定量');
  if (!Number.isInteger(rule.bars) || rule.bars < 1 || rule.bars > 280)
    throw Error('加仓趋势窗口须为 1 到 280 的整数');
  if (!Number.isFinite(rule.minSlope)) throw Error('加仓对数斜率下限须为有限数字');
  if (!Number.isFinite(rule.minRR) || rule.minRR < 0) throw Error('加仓收益风险比下限须为非负有限数字');
  if (!Number.isFinite(rule.feeBps) || rule.feeBps < 0 || rule.feeBps >= 10000)
    throw Error('单边费用须为大于等于 0 且小于 10000 的基点数');
}

export const additionContinuationIdentity = (rule: AdditionContinuationRule) =>
  [rule.version, rule.bars, rule.slopeEnabled, rule.minSlope, rule.rewardRiskEnabled, rule.minRR, rule.feeBps,
    ...(rule.version === ADDITION_CONTINUATION_V2 ? [rule.firstRoundMinRR] : [])];

export function additionContinuationLabel(rule: AdditionContinuationRule) {
  const rounds = rule.version === ADDITION_CONTINUATION_V2 ? `第 1 轮 ≥ ${rule.firstRoundMinRR}，第 2 轮起` : '';
  return `全部轮次与分支 · ${rule.bars} 个 5 分钟间隔（${rule.bars * 5} 分钟）` +
    ` · 对数斜率${rule.slopeEnabled ? ' ≥ ' + rule.minSlope + '% / 5分钟' : '关闭'}` +
    ` · 延续收益风险比${rule.rewardRiskEnabled ? rounds + ' ≥ ' + rule.minRR + '，单侧 ' + rule.feeBps + ' 基点' : '关闭'}`;
}

const STEP = 300_000;
interface Candidate {
  /** 由计算器提供，含带入的轮次与占轮的拒加信号。 */
  roundNo?: number;
  at: number;
  price: number;
  support: number;
  quantity: number;
  series: readonly { bar: { openTime: number; high: number; close: number } }[];
}

/** G_n36rr25 原始计算顺序。可能在另一条分支扫描时已预读较晚行情，必须按当前候选的时间截断。 */
export function additionContinuationBlock(rule: AdditionContinuationRule, candidate: Candidate) {
  validateAdditionContinuation(rule);
  if (!rule.slopeEnabled && !rule.rewardRiskEnabled) return;
  const { roundNo, at, price: T, support: K, quantity, series } = candidate;
  if (rule.version === ADDITION_CONTINUATION_V2 && (roundNo === undefined || !Number.isInteger(roundNo) || roundNo < 1))
    throw Error('首轮独立收益风险比需要有效的策略加仓轮次');
  if (!(T > K && K > 0 && quantity > 0) || ![at, T, K, quantity].every(Number.isFinite))
    throw Error('加仓趋势与性价比计算需要有效的成交价、支撑和新增数量');
  const cut = Math.floor(at / STEP) * STEP;
  const n = rule.bars;
  let end = series.length;
  while (end && series[end - 1].bar.openTime + STEP > cut) --end;
  const first = end - n - 1;
  const history = { kind: 'continuation-history', label: '加仓趋势与性价比历史不足',
    reading: `需要连续 ${n + 1} 根已收盘的 5 分钟 K 线` };
  if (first < 0) return history;
  let sy = 0, sx = 0;
  for (let j = 0; j <= n; j++) {
    const bar = series[first + j].bar;
    if (bar.openTime !== cut - (n + 1 - j) * STEP || !Number.isFinite(bar.close) ||
      bar.close <= 0 || !Number.isFinite(bar.high) || bar.high < bar.close) return history;
    sy += (j - n / 2) * Math.log(bar.close);
    sx += (j - n / 2) ** 2;
  }
  const slope = 100 * sy / sx;
  if (rule.slopeEnabled && slope < rule.minSlope) return {
    kind: 'continuation-slope', label: '加仓对数斜率不足',
    reading: `${slope}% / 5分钟 < ${rule.minSlope}% / 5分钟`,
  };
  if (!rule.rewardRiskEnabled) return;
  // 假设过去窗口的正向价差再出现一次。两端费用按成交名义各自计入。
  const move = Math.max(0, series[end - 1].bar.close - series[first].bar.close);
  const fee = rule.feeBps / 10000;
  const reward = quantity * (move - fee * (2 * T + move));
  const risk = quantity * (T - K + fee * (T + K));
  const rr = reward / risk;
  if (!Number.isFinite(rr)) throw Error('加仓延续收益风险比无法计算');
  const minRR = rule.version === ADDITION_CONTINUATION_V2 && roundNo === 1 ? rule.firstRoundMinRR! : rule.minRR;
  if (rr < minRR) return {
    kind: 'continuation-reward-risk', label: '加仓延续收益风险比不足',
    reading: `${rr} < ${minRR}，成交价 ${T}，支撑 ${K}，延续价差 ${move}`,
  };
}
