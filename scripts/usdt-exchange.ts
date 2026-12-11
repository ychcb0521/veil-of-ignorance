import { liquidationSafeLeverage } from '../src/lib/fish/usdtLiquidationGuard.ts';
import { createHash, createHmac } from 'node:crypto';
import type { UsdtCampaignLedger, UsdtFill, UsdtOrder } from './usdt-follow-store.ts';

import { readMirrorFees } from './usdt-fee-mirror.ts';

const spot = 'https://api.binance.com';
const futures = 'https://fapi.binance.com';
const tradingPaths = new Set(['/fapi/v1/order', '/fapi/v1/algoOrder', '/fapi/v1/leverage', '/fapi/v1/marginType', '/fapi/v1/positionMargin']);
export type UsdtPositionMode = 'hedge' | 'one-way';
interface UsdtOrderReport {
  exchangeId?: string;
  terminal: boolean;
  fills: UsdtFill[];
  issue?: string;
  insufficientMargin?: true;
}
export interface UsdtMarket {
  symbol: string;
  step: string;
  min: number;
  max: number;
  minNotional: number;
  marketStep?: string;
  priceTick?: string;
}

export class UsdtApiError extends Error {
  readonly status: number;
  readonly code?: number;
  constructor(status: number, code?: number) {
    super('币安 U 本位请求失败（HTTP ' + status + (code == null ? '' : '，代码 ' + code) + '）');
    this.status = status;
    this.code = code;
  }
}
/** A 4xx reply that Binance did not mark as "execution status unknown": the request never created an order. */
export const definitelyRejected = (error: unknown) => error instanceof UsdtApiError && error.status < 500 &&
  typeof error.code === 'number' && error.code < 0 && ![408, 418, 429].includes(error.status) &&
  ![-1000, -1001, -1003, -1006, -1007, -1008, -4111, -4116].includes(error.code ?? 0);
/** Escalate missing-order reconciliation after this delay. Absence never proves zero execution. */
export const USDT_MISSING_ORDER_MS = 60_000;
export const usdtOrderId = (owner: string, campaign: string, action: string) =>
  'veil-' + createHash('sha256').update(JSON.stringify([owner, campaign, action])).digest('hex').slice(0, 30);

/** Binance accepts or rejects a market order at once; 20 minutes of silence plus a flat, trade-free window proves no fill. */
export const USDT_UNFILLED_OPENING_RETIRE_MS = 20 * 60_000;
/** The original ID remains unresolved after a successful read-only check of position and trade history.
 * `retirable`: the read-only window already covers 20 minutes after submission with no order, no fill and no position. */
export class UnresolvedFlatOpening extends Error {
  constructor(message: string, readonly retirable = false) { super(message); }
}

export function pendingOpening(row: UsdtCampaignLedger, owner: string) {
  const open = row.orders.open;
  return row.status.state === 'blocked' && !row.managed && !row.nativeStop && !Object.keys(row.entryGuards ?? {}).length &&
    Object.keys(row.orders).length === 1 && open?.side === 'BUY' && open.terminal === false &&
    !open.exchangeId && !open.fills?.length && open.id === usdtOrderId(owner, row.campaign.id, 'open') &&
    row.campaign.actions[0]?.action === 'open' && Number.isSafeInteger(row.campaign.actions[0].at) && row.campaign.actions[0].at > 0;
}

export function openingLookup(row: UsdtCampaignLedger, order: UsdtOrder) {
  return order === row.orders.open && !order.exchangeId && !order.fills?.length && order.sentAt === undefined
    ? { ...order, sentAt: row.campaign.actions[0].at } : order;
}

const quantityText = /^\d+(?:\.\d+)?$/;
export function quantityUnits(raw: string, step: string) {
  if (!quantityText.test(raw) || !quantityText.test(step)) throw Error('币安委托数量格式无效');
  const decimals = Math.max(raw.split('.')[1]?.length ?? 0, step.split('.')[1]?.length ?? 0);
  const scaled = (value: string) => BigInt(value.replace('.', '') + '0'.repeat(decimals - (value.split('.')[1]?.length ?? 0)));
  const size = scaled(step);
  const units = scaled(raw);
  if (size <= 0n || units % size !== 0n || units / size > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('币安数量与交易步长不一致');
  return Number(units / size);
}
export function formatQuantity(units: number, step: string) {
  if (!Number.isSafeInteger(units) || units < 0 || !quantityText.test(step)) throw Error('币安委托数量无效');
  const decimals = step.split('.')[1]?.length ?? 0;
  const digits = String(BigInt(units) * BigInt(step.replace('.', ''))).padStart(decimals + 1, '0');
  return decimals ? digits.slice(0, -decimals) + '.' + digits.slice(-decimals) : digits;
}

type Json = any;
export class UnsentOrder extends Error {}
export class UnsentLossPause extends UnsentOrder {}
export type UsdtRequest = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, params?: Record<string, string>, beforeDispatch?:()=>void) => Promise<Json>;
export function createUsdtRequest(credentials: { apiKey: string; secret: Buffer }, fetcher: typeof fetch = fetch, authorizeWrite?: () => void): UsdtRequest {
  const clocks = new Map<string, { offset: number; sampled: number }>();
  const send = async (method: Parameters<UsdtRequest>[0], path: string, params: Record<string, string>, beforeDispatch?:()=>void) => {
    const base = path.startsWith('/fapi/') ? futures : spot;
    if (!/^\/(?:fapi|sapi|api)\/v\d+\/(?:[a-zA-Z]+\/)*[a-zA-Z0-9]+$/.test(path)
      || method === 'PUT' && path !== '/fapi/v1/order'
      || method === 'POST' && !tradingPaths.has(path) || method === 'DELETE' && path !== '/fapi/v1/algoOrder' && path !== '/fapi/v1/order')
      throw Error('币安签名请求路径无效');
    const signal = AbortSignal.timeout(10_000);
    let clock = clocks.get(base);
    if (!clock || Date.now() - clock.sampled >= 30_000 || Date.now() < clock.sampled) {
      const response = await fetcher(base + (base === futures ? '/fapi/v1/time' : '/api/v3/time'), { redirect: 'error', signal });
      if (!response.ok) throw new UsdtApiError(response.status);
      const { serverTime } = await response.json();
      if (!Number.isSafeInteger(serverTime) || serverTime <= 0) throw Error('币安服务器时钟不可用');
      clock = { sampled: Date.now(), offset: serverTime - Date.now() };
      clocks.set(base, clock);
    }
    // Recheck after every await and immediately before dispatch. A freeze during clock lookup must fence this request.
    if (method !== 'GET') { authorizeWrite?.(); beforeDispatch?.(); }
    const query = new URLSearchParams({ ...params, recvWindow: method === 'GET' ? '12000' : '5000', timestamp: String(Date.now() + clock.offset) });
    query.set('signature', createHmac('sha256', credentials.secret).update(query.toString()).digest('hex'));
    const response = await fetcher(base + path + (method === 'POST' ? '' : '?' + query), {
      method, redirect: 'error', signal,
      headers: { 'X-MBX-APIKEY': credentials.apiKey, ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      ...(method === 'POST' ? { body: query.toString() } : {}),
    });
    const body = await response.text().then(text => JSON.parse(text, (key, value, context?: { source?: string }) =>
      ['orderId', 'uid', 'id', 'algoId', 'actualOrderId', 'tranId'].includes(key) && typeof value === 'number' && /^\d+$/.test(context?.source ?? '') ? context!.source : value,
    )).catch(() => undefined);
    if (body?.code === -1021) clocks.delete(base);
    if (!response.ok || body?.code < 0) throw new UsdtApiError(response.status, typeof body?.code === 'number' ? body.code : undefined);
    if (body == null) throw Error('币安响应不可识别');
    return body;
  };
  return async (method, path, params = {}, beforeDispatch) => {
    try { return await send(method, path, params,beforeDispatch); }
    catch (error) {
      if (method === 'GET' && (error instanceof TypeError || error instanceof DOMException
        || error instanceof UsdtApiError && (error.code === -1021 || error.status >= 500))) return send(method, path, params);
      throw error;
    }
  };
}

export async function readUsdtMarket(symbol: string, fetcher: typeof fetch = fetch): Promise<UsdtMarket | undefined> {
  if (!/^[A-Z0-9]{1,24}USDT$/.test(symbol)) return;
  const response = await fetcher(futures + '/fapi/v1/exchangeInfo', { signal: AbortSignal.timeout(9000), redirect: 'error' });
  if (!response.ok) throw new UsdtApiError(response.status);
  const body = await response.json();
  if (!Array.isArray(body.symbols)) throw Error('无法读取币安合约规格');
  const contract = body.symbols.find((row: Json) => row.symbol === symbol && row.quoteAsset === 'USDT' && row.marginAsset === 'USDT'
    && row.contractType === 'PERPETUAL' && row.status === 'TRADING');
  if (!contract) return;
  const lot = contract.filters?.find((row: Json) => row.filterType === 'LOT_SIZE');
  const marketLot = contract.filters?.find((row: Json) => row.filterType === 'MARKET_LOT_SIZE');
  const minimum = contract.filters?.find((row: Json) => row.filterType === 'MIN_NOTIONAL');
  const price = contract.filters?.find((row: Json) => row.filterType === 'PRICE_FILTER');
  const step = lot?.stepSize;
  const minNotional = Number(minimum?.notional);
  if (typeof step !== 'string' || Number(step) <= 0 || !Number.isFinite(minNotional) || minNotional < 0) throw Error('合约市价单规格不完整');
  const min = Math.max(1, Math.ceil(Math.max(Number(lot.minQty), Number(marketLot.minQty)) / Number(step) - 1e-9));
  const max = Math.floor(Math.min(Number(lot.maxQty), Number(marketLot.maxQty)) / Number(step) + 1e-9);
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max < min) throw Error('合约市价单数量范围不可用');
  return { symbol, step, min, max, minNotional, marketStep: marketLot?.stepSize, priceTick: price?.tickSize };
}

export async function readUsdtMark(symbol: string, fetcher: typeof fetch = fetch): Promise<string> {
  const query = new URLSearchParams({symbol});
  const reply = await fetcher(futures + '/fapi/v1/premiumIndex?' + query,
    {signal:AbortSignal.timeout(8000),redirect:'error'});
  if (!reply.ok) throw new UsdtApiError(reply.status);
  const mark = await reply.json();
  if (mark.symbol !== symbol || typeof mark.markPrice !== 'string' || !quantityText.test(mark.markPrice) ||
    !Number.isFinite(Number(mark.markPrice)) || Number(mark.markPrice) <= 0) throw Error('币安标记价格无效');
  return mark.markPrice;
}

export function createUsdtExchange(request: UsdtRequest, fetcher: typeof fetch = fetch) {
  const positionSide = (mode: UsdtPositionMode) => mode === 'hedge' ? 'LONG' : 'BOTH';
  /** 计划名义仓位适用的杠杆档位上限，再按 liquidation-guard-v1 让强平线落在止损线外侧（多 0.5%）；名义仓位不变。 */
  const openingLeverage = (tiers: Json, symbol: string, leverage: number, openingNotional: number, stopDistance?: number) => {
    const brackets = Array.isArray(tiers) && tiers.find(item => item.symbol === symbol)?.brackets;
    const tier = Array.isArray(brackets) && brackets.find(item =>
      openingNotional >= Number(item.notionalFloor) && openingNotional < Number(item.notionalCap));
    const maximum = Number(tier?.initialLeverage);
    if (!Number.isSafeInteger(maximum) || maximum < 1) throw Error('币安未确认计划名义仓位适用的杠杆档位，未提交买单');
    const safe = liquidationSafeLeverage(Math.min(leverage, maximum), Number(tier?.maintMarginRatio), stopDistance);
    if (safe < 1) throw Error(`${symbol} 维持保证金率 ${(Number(tier?.maintMarginRatio) * 100).toFixed(2)}%，1 倍杠杆的强平距离也不超过止损 ${(stopDistance! * 100).toFixed(2)}% 加 0.5%，未提交买单`);
    return safe;
  };
  /** 把该合约切到逐仓并设好杠杆；已经一致的项不发写请求。 */
  const applyOpeningSettings = async (symbol: string, config: Json, leverage: number, target: number, confirmOpening?: () => void) => {
    if (config.marginType !== 'ISOLATED') {
      confirmOpening?.();
      try { await request('POST', '/fapi/v1/marginType', { symbol, marginType: 'ISOLATED' }); }
      catch (error) { if (!(error instanceof UsdtApiError) || error.code !== -4046) throw error; }
    }
    if (Number(config.leverage) !== target) {
      confirmOpening?.();
      try {
        const result = await request('POST', '/fapi/v1/leverage', { symbol, leverage: String(target) });
        if (result.symbol !== symbol || Number(result.leverage) !== target) throw Error('币安未确认实盘杠杆');
      } catch (error) {
        if (!(error instanceof UsdtApiError) || error.code !== -4028) throw error;
        const settings = await request('GET', '/fapi/v1/symbolConfig', { symbol });
        const actual = Array.isArray(settings) && settings.find(item => item.symbol === symbol);
        if (actual?.marginType !== 'ISOLATED' || Number(actual.leverage) !== target)
          throw Error(`${symbol} 方案杠杆 ${leverage} 倍，币安未确认实盘杠杆 ${target} 倍（-4028），未提交买单`);
      }
    }
  };
  return {
    mirrorFees(symbol: string, fills: UsdtFill[]) { return readMirrorFees(request, fetcher, symbol, fills); },
    async account() {
      const [user, key, account, mode] = await Promise.all([
        request('GET', '/api/v3/account', { omitZeroBalances: 'true' }),
        request('GET', '/sapi/v1/account/apiRestrictions'),
        request('GET', '/fapi/v3/account'),
        request('GET', '/fapi/v1/positionSide/dual'),
      ]);
      if (!/^[1-9]\d*$/.test(String(user.uid)) || key.enableReading !== true || key.enableFutures !== true || key.ipRestrict !== true
          || typeof mode.dualSidePosition !== 'boolean' || !Array.isArray(account.assets) || !Array.isArray(account.positions)
          || account.canTrade === false) throw Error('币安 U 本位账户、合约权限或 IP 白名单未通过验证');
      return { id: String(user.uid), mode: (mode.dualSidePosition ? 'hedge' : 'one-way') as UsdtPositionMode };
    },
    async market(symbol: string) { return readUsdtMarket(symbol, fetcher); },
    async book(symbol: string, side: UsdtOrder['side']) {
      const p = new URLSearchParams({ symbol });
      const response = await fetcher(futures + '/fapi/v1/ticker/bookTicker?' + p,
        { signal: AbortSignal.timeout(8000), redirect: 'error' });
      if (!response.ok) throw new UsdtApiError(response.status);
      const quote = await response.json();
      const price = String(side === 'BUY' ? quote.askPrice : quote.bidPrice);
      if (quote.symbol !== symbol || !quantityText.test(price) || !Number.isFinite(Number(price)) || Number(price) <= 0) throw Error('币安盘口价格无效');
      return price;
    },
    async check(market: UsdtMarket, mode: UsdtPositionMode, held: number, entry: number, opening: boolean, leverage: number,
      managed?: 'existing-position' | 'manual-position' | 'frozen-leverage' | 'joined-position', knownProtection?: readonly string[], unsettledBuyId?: string, confirmOpening?: () => void, openingNotional?: number, reducing = false,
      /** liquidation-guard-v1：首仓止损距离（比例，如 0.03）。 */ stopDistance?: number) {
      const { symbol } = market;
      const [positions, regular, algo, settings, modes, tiers] = await Promise.all([
        request('GET', '/fapi/v3/positionRisk', { symbol }),
        request('GET', '/fapi/v1/openOrders', { symbol }),
        request('GET', '/fapi/v1/openAlgoOrders', { symbol }),
        request('GET', '/fapi/v1/symbolConfig', { symbol }),
        request('GET', '/fapi/v1/positionSide/dual'),
        (opening || managed==='joined-position') && openingNotional !== undefined ? request('GET', '/fapi/v1/leverageBracket', { symbol }) : undefined,
      ]);
      if (modes.dualSidePosition !== (mode === 'hedge')) throw Error('币安持仓模式已变化');
      if (![positions, regular, algo, settings].every(Array.isArray)) throw Error('币安仓位或挂单读数不可用');
      if (unsettledBuyId && regular.some((order: Json) => order.clientOrderId === unsettledBuyId))
        throw Error('币安仍有这笔买入委托在挂单中，等待完成后退出');
      // manual-exchange-stop-priority-v1: allow the user's Binance manual exit orders (stop/TP/reduceOnly) to coexist on any held position.
      const manualExit = (order: Json) => (managed === 'manual-position' || held > 0) && order.symbol === symbol &&
        order.positionSide === positionSide(mode) && order.side === 'SELL' &&
        (mode === 'hedge' || String(order.reduceOnly) === 'true' || String(order.closePosition) === 'true'
          || ['STOP_MARKET', 'STOP', 'TAKE_PROFIT_MARKET', 'TAKE_PROFIT', 'TRAILING_STOP_MARKET'].includes(String(order.orderType ?? order.type ?? '')));
      if (!reducing && (regular.some((order: Json) => !manualExit(order)) ||
          algo.some((order: Json) => !manualExit(order) && !knownProtection?.includes(order.clientAlgoId))) && (leverage !== 0 || managed))
        throw Error('该合约有外部挂单，需核对仓位');
      const active = positions.filter((row: Json) => Number(row.positionAmt) !== 0);
      const row = active.find((item: Json) => item.symbol === symbol && item.positionSide === positionSide(mode));
      if (active.some((item: Json) => item !== row && !(managed && mode === 'hedge' && item.positionSide === 'SHORT'))
        || (row && Number(row.positionAmt) > 0 ? quantityUnits(String(row.positionAmt), market.step) : row ? -1 : 0) !== held
        || (held > 0 && (!Number.isFinite(Number(row.entryPrice)) || Math.abs(Number(row.entryPrice) - entry) > Math.max(1e-8, entry * 1e-5)))) {
        throw Error('币安实际仓位与本机成交记录不一致');
      }
      if (leverage === 0 || managed === 'existing-position' || managed === 'manual-position') return; // Keep the existing exchange setup of an adopted position.
      const config = settings.find((item: Json) => item.symbol === symbol);
      if (!config) throw Error('币安合约配置不可用');
      if(managed==='joined-position'){
        if(!openingNotional || config.marginType!=='ISOLATED' || Number(config.leverage)!==leverage ||
           openingLeverage(tiers,symbol,leverage,held*Number(market.step)*entry+openingNotional,stopDistance)<leverage)
          throw Error('合并后的保证金、杠杆或保护距离不满足冻结风险要求');
        confirmOpening?.();return leverage;
      }
      if (opening) {
        const target = openingNotional !== undefined ? openingLeverage(tiers, symbol, leverage, openingNotional, stopDistance) : leverage;
        await applyOpeningSettings(symbol, config, leverage, target, confirmOpening);
        return target;
      } else if (config.marginType !== 'ISOLATED' || Number(config.leverage) !== leverage) {
        throw Error('币安逐仓或杠杆设置与冻结方案不一致');
      }
    },
    /** live-addition-fastlane-v1：只读该合约多头一侧的实际持仓数量（按合约数量单位）。 */
    async heldUnits(market: UsdtMarket, mode: UsdtPositionMode) {
      const positions = await request('GET', '/fapi/v3/positionRisk', { symbol: market.symbol });
      if (!Array.isArray(positions)) throw Error('币安仓位读数不可用');
      const row = positions.find((item: Json) => item.symbol === market.symbol && item.positionSide === positionSide(mode));
      const amount = row ? String(row.positionAmt) : '0';
      return Number(amount) > 0 ? quantityUnits(amount, market.step) : Number(amount) < 0 ? -1 : 0;
    },
    /**
     * entry-prewarm-v1：首仓还在等止损价时，先把该合约切到逐仓、设好杠杆（方案杠杆与档位上限取小，
     * 有百分比止损时按它先做强平保护）。该合约在币安上有任何持仓或挂单时不动，返回 undefined。
     * 真正开仓前 check() 仍完整核对一遍；止损价到达后若要求更低杠杆，届时再降。
     */
    async prepareOpening(market: UsdtMarket, leverage: number, openingNotional: number, stopDistance?: number) {
      const { symbol } = market;
      const [positions, regular, algo, settings, tiers] = await Promise.all([
        request('GET', '/fapi/v3/positionRisk', { symbol }),
        request('GET', '/fapi/v1/openOrders', { symbol }),
        request('GET', '/fapi/v1/openAlgoOrders', { symbol }),
        request('GET', '/fapi/v1/symbolConfig', { symbol }),
        request('GET', '/fapi/v1/leverageBracket', { symbol }),
      ]);
      if (![positions, regular, algo, settings].every(Array.isArray)) throw Error('币安仓位或挂单读数不可用');
      if (positions.some((row: Json) => row.symbol === symbol && Number(row.positionAmt) !== 0) || regular.length || algo.length) return;
      const config = settings.find((item: Json) => item.symbol === symbol);
      if (!config) throw Error('币安合约配置不可用');
      const target = openingLeverage(tiers, symbol, leverage, openingNotional, stopDistance);
      await applyOpeningSettings(symbol, config, leverage, target);
      return target;
    },
    async order(market: UsdtMarket, mode: UsdtPositionMode, order: UsdtOrder, send: boolean, beforeDispatch?:()=>void): Promise<UsdtOrderReport | undefined> {
      const { symbol } = market;
      const position = positionSide(mode);
      let report: Json;
      let checkedPosition = false;
      if (send) {
        if(order.entryExecution==='live-first-ioc-v1' && (order.side!=='BUY'|| !order.limitPrice || !quantityText.test(order.limitPrice) || !(Number(order.limitPrice)>0)))throw Error('自动首仓缺少有效的强制限价');
        try {
          report = await request('POST', '/fapi/v1/order', { symbol, side: order.side, positionSide: position,
            ...(order.entryExecution==='live-first-ioc-v1'?{type:'LIMIT',timeInForce:'IOC',price:order.limitPrice}:{type:'MARKET'}),
            quantity: order.quantity, newClientOrderId: order.id, newOrderRespType: 'RESULT',
            ...(mode === 'one-way' && order.side === 'SELL' ? { reduceOnly: 'true' } : {}) },...(beforeDispatch?[beforeDispatch] as const:[]));
        } catch (error) {
          if(error instanceof UnsentOrder)throw error;
          // Any definite rejection ends this order now. Otherwise an unlisted code (e.g. -2027, -4131) left it
          // "unsettled" forever, because Binance can never return an order it did not accept.
          if (error instanceof UsdtApiError && ([-1013, -1021, -1102, -1111, -2014, -2015, -2018, -2019, -2022, -4164].includes(error.code ?? 0)
            || definitelyRejected(error))) {
            return { terminal: true, fills: [], ...((error.code === -2018 || error.code === -2019) ? { insufficientMargin: true as const } : {}), issue: error.message };
          }
        }
      }
      if (!report) {
        try { report = await request('GET', '/fapi/v1/order', { symbol, origClientOrderId: order.id }); }
        catch (error) {
          if (error instanceof UsdtApiError && error.code === -2013) {
            if (order.sentAt === undefined || Date.now() - order.sentAt <= USDT_MISSING_ORDER_MS) return;
            const start = Math.max(0, order.sentAt - 60_000);
            const window = { symbol, startTime: String(start), endTime: String(Math.min(Date.now(), start + 86_400_000)), limit: '1000' };
            const [positions, history, executions] = await Promise.all([
              request('GET', '/fapi/v3/positionRisk', { symbol }),
              request('GET', '/fapi/v1/allOrders', window),
              request('GET', '/fapi/v1/userTrades', window),
            ]);
            if (![positions, history, executions].every(Array.isArray)) throw Error('币安订单、持仓或逐笔成交历史尚未齐全');
            const actual = positions.find((p: Json) => p.symbol === symbol && p.positionSide === position);
            if (actual && !Number.isFinite(Number(actual.positionAmt))) throw Error('币安持仓数量不可核验');
            checkedPosition = true;
            report = history.find((o: Json) => o.clientOrderId === order.id && o.symbol === symbol);
            if (!report) {
              const ids = order.exchangeId ? [order.exchangeId] : [...new Set<string>(executions
                .filter((t: Json) => t.symbol === symbol && t.positionSide === position && t.side === order.side)
                .map((t: Json) => String(t.orderId)))];
              for (const id of ids.slice(0, 8)) {
                if (!/^\d+$/.test(id)) continue;
                try {
                  const candidate = await request('GET', '/fapi/v1/order', {symbol, orderId:id});
                  if (candidate?.clientOrderId === order.id) { report = candidate; break; }
                } catch (lookupError) {
                  if (!(lookupError instanceof UsdtApiError && lookupError.code === -2013)) throw lookupError;
                }
              }
            }
            if (!report && order.side === 'BUY' && !Number(actual?.positionAmt ?? 0) &&
              !executions.length && history.length < 1000 && !order.exchangeId && !order.fills?.length)
              throw new UnresolvedFlatOpening('原委托仍待核对，币安仓位 0，同期逐笔成交 0 笔，尚无法归属原订单',
                Date.now() - order.sentAt >= USDT_UNFILLED_OPENING_RETIRE_MS);
            if (!report) throw Error('原委托仍待核对，币安仓位 ' + (actual?.positionAmt ?? '0') +
              '，同期逐笔成交 ' + executions.length + ' 笔，尚无法归属原订单');
            if (Number(report.executedQty) === 0 && (order.heldBefore === undefined ||
              Number(actual?.positionAmt ?? 0) !== Number(order.heldBefore))) throw Error('实际仓位与原委托前的数量尚未核实，继续对账');
            if (executions.some((t: Json) => String(t.orderId) === String(report.orderId)) && Number(report.executedQty) === 0)
              throw Error('原订单成交量与币安逐笔成交冲突，继续核对');
          } else {
            throw error;
          }
        }
      }
      if (report.symbol !== symbol || report.clientOrderId !== order.id || report.side !== order.side || report.positionSide !== position
        || !/^\d+$/.test(String(report.orderId)) || quantityUnits(String(report.origQty), market.step) !== quantityUnits(order.quantity, market.step)) {
        throw Error('币安订单回报与委托不一致');
      }
      const terminal = ['FILLED', 'EXPIRED', 'EXPIRED_IN_MATCH', 'CANCELED', 'REJECTED'].includes(report.status);
      const filled = quantityUnits(String(report.executedQty), market.step);
      if (!terminal && !['NEW', 'PARTIALLY_FILLED'].includes(report.status)) throw Error('币安订单状态不可识别');
      if (filled > quantityUnits(order.quantity, market.step)
        || report.status === 'FILLED' && filled !== quantityUnits(order.quantity, market.step)) throw Error('币安累计成交量超过委托');
      const overdue = !send && order.sentAt !== undefined && Date.now() - order.sentAt > USDT_MISSING_ORDER_MS;
      if (overdue && !checkedPosition) {
        const positions = await request('GET', '/fapi/v3/positionRisk', {symbol});
        if (!Array.isArray(positions)) throw Error('币安持仓读取失败，继续核对原委托');
        const actual = positions.find((p: Json) => p.symbol === symbol && p.positionSide === position);
        if (!Number.isFinite(Number(actual?.positionAmt ?? 0)) || (!filled &&
          (order.heldBefore === undefined || Number(actual?.positionAmt ?? 0) !== Number(order.heldBefore))))
          throw Error('原单回报与实际仓位尚未核实，继续对账');
      }
      const trades = filled || overdue ? await request('GET', '/fapi/v1/userTrades', { symbol, orderId: String(report.orderId), limit: '1000' }) : [];
      if (!Array.isArray(trades)) throw Error('币安逐笔成交回报无效');
      const ids = new Set<string>();
      const fills: UsdtFill[] = trades.map((trade: Json) => {
        const id = String(trade.id), price = Number(trade.price), at = Number(trade.time);
        const quantity = quantityUnits(String(trade.qty), market.step), commission = Number(trade.commission), realized = Number(trade.realizedPnl);
        if (trade.symbol !== symbol || String(trade.orderId) !== String(report.orderId) || trade.side !== order.side || trade.positionSide !== position
          || !/^\d+$/.test(id) || ids.has(id) || quantity <= 0 || !Number.isFinite(price) || price <= 0
          || !Number.isSafeInteger(at) || at <= 0 || !Number.isFinite(commission) || !Number.isFinite(realized)
          || typeof trade.commissionAsset !== 'string' || !trade.commissionAsset) throw Error('币安成交身份或金额不符');
        ids.add(id);
        return { id, quantity, price, at, commission, commissionAsset: trade.commissionAsset, realized };
      });
      const verified = fills.reduce((units, fill) => units + fill.quantity, 0);
      if (verified !== filled) {
        if (verified > 0 && verified < filled && (order.side === 'BUY' || order.role === 'mirror' || order.role === 'pre-buy-stop'))
          return { exchangeId:String(report.orderId), terminal:false, fills, issue:'已核实部分成交，其余继续按原委托核对' };
        return;
      }
      return { exchangeId: String(report.orderId), terminal, fills, issue: terminal && !filled ? '币安订单已终止，未成交' : undefined };
    },
  };
}
export type UsdtExchange = ReturnType<typeof createUsdtExchange>;
