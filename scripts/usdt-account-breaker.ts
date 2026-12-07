/**
 * account-circuit-breaker-v1（2026-12-07 用户按推荐方案确认）：执行端自己每分钟查一次账户，当日亏损过线就自动「暂停新增」。
 *
 * - 当日亏损 = 北京时间 0 点起，币安账户全部合约的已实现盈亏 + 手续费 + 资金费（含手动下的单）。
 *   只计 USDT、USDC、FDUSD 结算的部分（按 1:1）；用 BNB 抵扣的手续费不计入。
 * - 权益回撤 = 账户总权益（含浮亏，totalMarginBalance）相对当天基准下跌的百分比。
 *   基准是执行端当天第一次读到的权益；执行端当天晚于 0 点启动时，基准就是启动时的权益。
 * - 两条阈值可以只填一条；都不填等于不启用。默认关闭。
 * - 触发后只做「暂停新增」：不新开仓、不加仓。已有仓位的止盈止损、策略退出、接管全平都照常。不平仓、不撤单。
 * - 只能在网页上手动解除，当天和跨天都不会自动解除。解除时以当时的亏损和权益为新起点，再亏一个阈值才会再次触发。
 * - 触发前就已手动暂停的，解除熔断不会替你恢复。
 */
export const ACCOUNT_BREAKER_VERSION = 'account-circuit-breaker-v1';
export const ACCOUNT_BREAKER_INTERVAL_MS = 60_000;
const DAY = 86_400_000, UTC8 = 8 * 3_600_000;
const STABLE = new Set(['USDT', 'USDC', 'FDUSD']);
const COUNTED = new Set(['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE']);

export interface AccountBreakerConfig { enabled: boolean; maxLossUsdt?: number; maxDrawdownPct?: number }
export interface AccountBreakerTrip { at: number; reason: string; pausedByBreaker: boolean }
export interface AccountBreakerState {
  /** Start of the UTC+8 day the baseline belongs to. */
  day: number; equityBase?: number; lossOffset: number; tripped?: AccountBreakerTrip;
}
export interface AccountBreakerReading { at: number; loss: number; equity: number }
type Read = (method: 'GET', path: string, params?: Record<string, string>) => Promise<unknown>;

export const utc8DayStart = (at: number) => Math.floor((at + UTC8) / DAY) * DAY - UTC8;

export function validAccountBreakerConfig(value: unknown): AccountBreakerConfig {
  const v = value as Partial<AccountBreakerConfig> | null;
  if (!v || typeof v !== 'object' || typeof v.enabled !== 'boolean') throw Error('账户熔断设置无效');
  const positive = (n: unknown, max: number, label: string) => {
    if (n === undefined || n === null) return undefined;
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > max) throw Error(label + '无效');
    return n;
  };
  const maxLossUsdt = positive(v.maxLossUsdt, 1e9, '当日亏损上限');
  const maxDrawdownPct = positive(v.maxDrawdownPct, 100, '权益回撤上限');
  if (v.enabled && maxLossUsdt === undefined && maxDrawdownPct === undefined) throw Error('请至少填写一条熔断阈值');
  return { enabled: v.enabled, ...(maxLossUsdt !== undefined && { maxLossUsdt }), ...(maxDrawdownPct !== undefined && { maxDrawdownPct }) };
}

const num = (value: unknown) => typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined;

/** Today's loss (positive = lost) from Binance income records, paged by time. */
export async function readDailyLoss(read: Read, from: number, now: number): Promise<number> {
  let start = from, total = 0;
  for (let page = 0; page < 50; page++) {
    const rows = await read('GET', '/fapi/v1/income', { startTime: String(start), endTime: String(now), limit: '1000' });
    if (!Array.isArray(rows)) throw Error('币安收益记录无效');
    let last = start;
    for (const row of rows as { incomeType?: unknown; income?: unknown; asset?: unknown; time?: unknown }[]) {
      if (typeof row.time === 'number') last = Math.max(last, row.time);
      if (!COUNTED.has(String(row.incomeType)) || !STABLE.has(String(row.asset))) continue;
      const income = num(row.income);
      if (income === undefined) throw Error('币安收益记录无效');
      total += income;
    }
    if (rows.length < 1000) return -total;
    // Records sharing the boundary millisecond would be counted twice on the next page; Binance pages are time-ordered.
    if (last <= start) throw Error('币安收益记录过多，暂无法统计');
    total -= (rows as { time?: unknown; incomeType?: unknown; asset?: unknown; income?: unknown }[])
      .filter(row => row.time === last && COUNTED.has(String(row.incomeType)) && STABLE.has(String(row.asset)))
      .reduce((sum, row) => sum + (num(row.income) ?? 0), 0);
    start = last;
  }
  throw Error('币安收益记录过多，暂无法统计');
}

export async function readEquity(read: Read): Promise<number> {
  const account = await read('GET', '/fapi/v3/account') as { totalMarginBalance?: unknown } | null;
  const equity = num(account?.totalMarginBalance);
  if (equity === undefined || equity < 0) throw Error('币安账户权益无效');
  return equity;
}

/** Why the breaker should trip for this reading, if it should. */
export function accountBreakerReason(config: AccountBreakerConfig, state: AccountBreakerState, reading: AccountBreakerReading) {
  const loss = reading.loss - state.lossOffset;
  if (config.maxLossUsdt !== undefined && loss >= config.maxLossUsdt) return `当日亏损达到上限 ${config.maxLossUsdt} USDT`;
  const base = state.equityBase;
  if (config.maxDrawdownPct !== undefined && base && base > 0 && (base - reading.equity) / base * 100 >= config.maxDrawdownPct)
    return `账户权益比当天基准下跌达到 ${config.maxDrawdownPct}%`;
  return undefined;
}

export function createAccountBreaker(options: {
  read: Read;
  load: () => { config?: AccountBreakerConfig; state?: AccountBreakerState };
  saveConfig: (config: AccountBreakerConfig) => void;
  saveState: (state: AccountBreakerState) => void;
  follower: { readonly paused: boolean; pauseNewOrders(): void; resumeNewOrders(): void };
  clock?: () => number;
}) {
  const clock = options.clock ?? Date.now;
  let last: AccountBreakerReading | undefined;
  let error: { text: string; since: number } | undefined;
  let checking: Promise<void> | undefined, nextAt = 0;
  const config = () => options.load().config ?? { enabled: false };
  const state = () => options.load().state;

  async function measure() {
    const now = clock(), day = utc8DayStart(now);
    const [loss, equity] = await Promise.all([readDailyLoss(options.read, day, now), readEquity(options.read)]);
    return { at: now, day, loss, equity };
  }
  /** Roll the baseline to the reading's day. A trip survives the new day: only the page clears it. */
  function rolled(reading: { day: number; equity: number }): AccountBreakerState {
    const current = state();
    if (current && current.day === reading.day) return { ...current, equityBase: current.equityBase ?? reading.equity };
    return { day: reading.day, equityBase: reading.equity, lossOffset: 0, ...(current?.tripped && { tripped: current.tripped }) };
  }

  async function check() {
    const settings = config();
    if (!settings.enabled) { error = undefined; return; }
    let reading;
    try { reading = await measure(); }
    catch (cause) {
      const text = cause instanceof Error ? cause.message : '账户读取失败';
      error = { text, since: error?.since ?? clock() };
      return;
    }
    error = undefined;
    last = { at: reading.at, loss: reading.loss, equity: reading.equity };
    const next = rolled(reading);
    if (!next.tripped) {
      const reason = accountBreakerReason(settings, next, last);
      if (reason) {
        const pausedByBreaker = !options.follower.paused;
        if (pausedByBreaker) options.follower.pauseNewOrders();
        next.tripped = { at: reading.at, reason, pausedByBreaker };
      }
    } else if (!options.follower.paused) options.follower.pauseNewOrders();
    options.saveState(next);
  }

  return {
    /** Called every second; reads Binance at most once a minute. */
    poll() {
      if (checking || clock() < nextAt) return checking;
      nextAt = clock() + ACCOUNT_BREAKER_INTERVAL_MS;
      checking = check().finally(() => { checking = undefined; });
      return checking;
    },
    get tripped() { return !!config().enabled && !!state()?.tripped; },
    configure(value: unknown) {
      const next = validAccountBreakerConfig(value);
      options.saveConfig(next);
      // Turning the breaker off drops the trip; any pause stays until resumed by hand.
      const current = state();
      if (!next.enabled && current?.tripped) options.saveState({ ...current, tripped: undefined });
      nextAt = 0;
    },
    /** Manual release from the page: today's loss and equity at this moment become the new zero point. */
    async reset() {
      const current = state();
      if (!current?.tripped) return;
      const reading = await measure();
      if (current.tripped.pausedByBreaker && options.follower.paused) options.follower.resumeNewOrders();
      const next = rolled(reading);
      options.saveState({ day: next.day, equityBase: reading.equity, lossOffset: reading.loss });
      last = { at: reading.at, loss: reading.loss, equity: reading.equity };
      nextAt = clock() + ACCOUNT_BREAKER_INTERVAL_MS;
    },
    incident: () => {
      const settings = config(), current = state();
      if (!settings.enabled) return undefined;
      if (current?.tripped) return { text: '账户熔断已触发：' + current.tripped.reason + '，已暂停新开仓和加仓', since: current.tripped.at, failed: false };
      if (error) return { text: '账户熔断无法读取账户：' + error.text.slice(0, 120), since: error.since, failed: true };
      return undefined;
    },
    describe: () => {
      const settings = config(), current = state();
      return { version: ACCOUNT_BREAKER_VERSION, ...settings,
        ...(current?.tripped && settings.enabled && { tripped: current.tripped }),
        ...(last && settings.enabled && { checkedAt: last.at, lossUsdt: Math.round((last.loss - (current?.lossOffset ?? 0)) * 100) / 100,
          equity: Math.round(last.equity * 100) / 100,
          ...(current?.equityBase && { drawdownPct: Math.round((current.equityBase - last.equity) / current.equityBase * 10_000) / 100 }) }),
        ...(error && settings.enabled && { error: error.text }) };
    },
  };
}
