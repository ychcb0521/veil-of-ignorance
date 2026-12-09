/** account-circuit-breaker-v1：执行端回报的账户熔断状态（见 scripts/usdt-account-breaker.ts）。 */
export const ACCOUNT_BREAKER_VERSION = 'account-circuit-breaker-v1';
export interface AccountBreakerSettings { enabled: boolean; maxLossUsdt?: number; maxDrawdownPct?: number }
export interface AccountBreakerStatus extends AccountBreakerSettings {
  version: string;
  tripped?: { at: number; reason: string; pausedByBreaker: boolean };
  checkedAt?: number;
  lossUsdt?: number;
  equity?: number;
  drawdownPct?: number;
  error?: string;
}

export function isAccountBreakerTriggered(status?: AccountBreakerStatus): boolean {
  if (!status) return false;
  if (status.tripped) return true;
  if (!status.enabled) return false;
  if (status.maxLossUsdt != null && status.lossUsdt != null && Number.isFinite(status.lossUsdt) && status.lossUsdt >= status.maxLossUsdt) {
    return true;
  }
  if (status.maxDrawdownPct != null && status.drawdownPct != null && Number.isFinite(status.drawdownPct)) {
    // 兼容正数回撤（如 10.52 >= 10）或负数回撤（如 -10.52 绝对值 >= 10）
    if (Math.abs(status.drawdownPct) >= status.maxDrawdownPct && status.drawdownPct !== 0) return true;
  }
  return false;
}

/** Parse the page's threshold inputs. Blank means "not used"; at least one is needed to switch on. */
export function accountBreakerSettings(enabled: boolean, loss: string, drawdown: string): AccountBreakerSettings {
  const read = (text: string, max: number, label: string) => {
    if (!text.trim()) return undefined;
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0 || value > max) throw Error(label + '请填大于 0 的数' + (max === 100 ? '（不超过 100）' : ''));
    return value;
  };
  const maxLossUsdt = read(loss, 1e9, '当日亏损上限');
  const maxDrawdownPct = read(drawdown, 100, '权益回撤上限');
  if (enabled && maxLossUsdt === undefined && maxDrawdownPct === undefined) throw Error('请至少填写一条熔断阈值');
  return { enabled, ...(maxLossUsdt !== undefined && { maxLossUsdt }), ...(maxDrawdownPct !== undefined && { maxDrawdownPct }) };
}
