/**
 * 即时交易模拟仓的资金费结算记录：读取币安 U 本位合约历史资金费率（/fapi/v1/fundingRate）。
 *
 * 【用户要求】2026-12-07 即时交易模拟盘要考虑交易费用，参照币安的资金费率设置。
 * - 平仓时 loadInstantFunding 读一次并冻结进战役快照，之后不再变。
 * - 未平仓的估算只读本机缓存（cachedInstantFunding），由 refreshInstantFunding 定时补读，避免渲染时请求币安。
 * - 非币安合约没有对应的资金费数据，记为 unavailable（资金费按 0，界面注明）。
 */
import { assertBinancePublicAllowed, noteBinanceRateLimit } from '@/lib/binanceRateLimit';
import { isTuringCupSymbol } from '@/lib/turingCupSymbol';
import { INSTANT_FUNDING_RECORD, type InstantFundingEvent, type InstantFundingRecord } from './instantCosts';
import type { InstantPositionInput } from './instantCampaign';

type Source = InstantPositionInput['source'];
const PAGE = 1000;
/** 未平仓估算允许的缓存陈旧度；超过则视为待读取。 */
export const INSTANT_FUNDING_FRESH_MS = 60 * 60_000;

interface Cached { from: number; through: number; events: InstantFundingEvent[] }
const cache = new Map<string, Cached>();

/** 币安合约名；不是币安合约时返回 undefined。 */
export function instantFundingContract(source: Source): string | undefined {
  if ((source.exchange ?? 'binance') !== 'binance') return;
  const symbol = source.symbol.toUpperCase();
  if (isTuringCupSymbol(symbol) || !/^[\p{L}\d_]+USDT$/u.test(symbol)) return;
  return source.binanceSymbol ?? symbol;
}

const record = (contract: string | undefined, from: number, through: number, events: readonly InstantFundingEvent[], unavailable = false): InstantFundingRecord => ({
  version: INSTANT_FUNDING_RECORD, ...(contract ? { contract } : {}), from, through,
  events: events.filter(event => event.at >= from && event.at <= through), ...(unavailable ? { unavailable: true } : {}),
});

/** 只读缓存；没有足够新的缓存时返回 undefined（成本标为“资金费待读取”）。 */
export function cachedInstantFunding(source: Source, from: number, through: number, now = Date.now()): InstantFundingRecord | undefined {
  const contract = instantFundingContract(source);
  if (!contract) return record(undefined, from, through, [], true);
  const hit = cache.get(contract);
  if (!hit || hit.from > from) return;
  if (hit.through < through && now - hit.through > INSTANT_FUNDING_FRESH_MS) return;
  return record(contract, from, Math.min(through, hit.through), hit.events);
}

async function fetchFunding(contract: string, from: number, through: number, signal: AbortSignal, request: typeof fetch): Promise<InstantFundingEvent[]> {
  const events: InstantFundingEvent[] = [];
  for (let start = from; start <= through;) {
    assertBinancePublicAllowed();
    const response = await request('https://fapi.binance.com/fapi/v1/fundingRate?' + new URLSearchParams({
      symbol: contract, startTime: String(start), endTime: String(through), limit: String(PAGE) }), { signal, cache: 'no-store' });
    const body = await response.json().catch(() => undefined);
    if (!response.ok) {
      if (response.status === 418 || response.status === 429) noteBinanceRateLimit(response, body);
      throw Error('币安资金费率暂不可用（HTTP ' + response.status + '）');
    }
    if (!Array.isArray(body)) throw Error('币安资金费率返回格式无效');
    const rows = body.flatMap((row: { symbol?: string; fundingTime?: unknown; fundingRate?: unknown; markPrice?: unknown }) => {
      const at = Number(row?.fundingTime), rate = Number(row?.fundingRate), mark = Number(row?.markPrice);
      if (row?.symbol !== contract || !Number.isFinite(at) || !Number.isFinite(rate)) return [];
      return [{ at, rate, ...(mark > 0 && Number.isFinite(mark) ? { markPrice: mark } : {}) }];
    });
    events.push(...rows);
    if (body.length < PAGE || !rows.length) break;
    start = rows.at(-1)!.at + 1;
  }
  return [...new Map(events.map(event => [event.at, event])).values()].sort((a, b) => a.at - b.at);
}

function remember(contract: string, from: number, through: number, events: InstantFundingEvent[]) {
  const prior = cache.get(contract);
  // 只在区间相接时合并，避免中间留下没读过的空档。
  if (prior && prior.from <= through && from <= prior.through) {
    const merged = new Map([...prior.events, ...events].map(event => [event.at, event]));
    cache.set(contract, { from: Math.min(from, prior.from), through: Math.max(through, prior.through), events: [...merged.values()].sort((a, b) => a.at - b.at) });
  } else if (!prior || through >= prior.through) cache.set(contract, { from, through, events });
}

/** 读取 from..through 的全部结算并写入缓存；平仓冻结用。读取失败抛错，由调用方稍后重试。 */
export async function loadInstantFunding(source: Source, from: number, through: number, signal: AbortSignal, request: typeof fetch = fetch): Promise<InstantFundingRecord> {
  const contract = instantFundingContract(source);
  if (!contract) return record(undefined, from, through, [], true);
  const hit = cache.get(contract);
  if (hit && hit.from <= from && hit.through >= through) return record(contract, from, through, hit.events);
  const start = hit && hit.from <= from && hit.through >= from ? hit.through + 1 : from;
  const events = await fetchFunding(contract, start, through, signal, request);
  remember(contract, start, through, events);
  const merged = cache.get(contract)!;
  return record(contract, from, through, merged.from <= from ? merged.events : events);
}

/** 为未平仓的计费模拟仓补读资金费（每个合约在缓存足够新时跳过）。 */
export async function refreshInstantFunding(positions: readonly { source: Source; buyAt: number }[], signal: AbortSignal, now = Date.now(), request: typeof fetch = fetch) {
  const earliest = new Map<string, { source: Source; from: number }>();
  for (const position of positions) {
    const contract = instantFundingContract(position.source);
    if (!contract) continue;
    const prior = earliest.get(contract);
    if (!prior || position.buyAt < prior.from) earliest.set(contract, { source: position.source, from: position.buyAt });
  }
  for (const [contract, { source, from }] of earliest) {
    if (signal.aborted) return;
    const hit = cache.get(contract);
    if (hit && hit.from <= from && now - hit.through < INSTANT_FUNDING_FRESH_MS / 2) continue;
    await loadInstantFunding(source, from, now, signal, request);
  }
}

export function resetInstantFundingCacheForTests() { cache.clear(); }
