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
  // Only the executor knows the loss offset and latched trip. Display readings are rounded.
  return !!status?.tripped;
}

export function breakerDrawdownText(pct?:number) {
  if(pct==null||!Number.isFinite(pct))return '';
  return pct<0 ? ' · 回撤 0%（权益高于风控基准）' : ' · 回撤 '+pct+'%';
}

export function confirmBreakerReset(status:AccountBreakerStatus){
  const trip=status.tripped;
  if(!trip)return false;
  return window.confirm(['确认解除本次账户熔断？',trip.reason,
    '以当前权益和当日累计亏损为新基准，保留原阈值。',
    trip.pausedByBreaker?'将允许新信号开仓及符合条件的加仓，不补开旧信号。':'触发前已暂停，解除后仍保持暂停。',
    '已有持仓保护及其他风控继续生效。'].join('\n'));
}

export function verifyBreakerReset(status?:AccountBreakerStatus){
  if(!status||status.version!==ACCOUNT_BREAKER_VERSION||status.tripped||!status.enabled)
    throw Error('执行端未确认解除熔断并继续监控，请核对账户状态');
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
