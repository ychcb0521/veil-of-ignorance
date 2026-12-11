import Decimal from 'decimal.js-light';
import { randomUUID } from 'node:crypto';
import { usdtStopReceipts } from './usdt-stop-receipts.ts';
import { followStopCoverage } from './usdt-stop-coverage.ts';
import { decodePositions } from './usdt-position-reader.ts';
import { definitelyRejected, formatQuantity, quantityUnits, UsdtApiError, usdtOrderId, type UsdtMarket, type UsdtRequest } from './usdt-exchange.ts';
import type { openUsdtFollowStore, UsdtCampaignLedger, UsdtEntryGuard } from './usdt-follow-store.ts';
import type { createUsdtCampaignReader } from './usdt-campaign-reader.ts';
import { deskOrderParameters, validDeskOrder } from './usdt-order-desk.ts';
import { isUsdtLiveCampaignId, usdtLiveCampaignId, type UsdtLiveCampaign } from '../src/lib/fish/usdtLiveCampaign.ts';
import { usdtMirrorRevision, usdtPositionDecimal, type UsdtMirrorPosition, type UsdtMirrorSnapshot } from '../src/lib/fish/usdtPositionMirror.ts';
import { plainDecimal } from '../src/lib/fish/plainDecimal.ts';
import { assertSystemOrderMutable, isSystemUsdtOrder } from '../src/lib/fish/usdtManualExchangeOrders.ts';
import type {
  UsdtPositionControlRequest, UsdtPositionControlResult, UsdtPositionTarget, UsdtProtectionOrder,
} from '../src/lib/fish/usdtPositionControls.ts';

const riskPath = '/fapi/v3/positionRisk';
const openAlgoPath = '/fapi/v1/openAlgoOrders';
const algoPath = '/fapi/v1/algoOrder';
const orderPath = '/fapi/v1/order';
const configPath = '/fapi/v1/symbolConfig';
const leveragePath = '/fapi/v1/leverage';
const marginPath = '/fapi/v1/positionMargin';
const numberId = /^\d{1,25}$/;
const marketSymbol = /^[A-Z0-9]{1,24}USDT$/;
const positiveDecimal = /^\d{1,20}(?:\.\d{1,18})?$/;
const closingSide = (position: Pick<UsdtPositionTarget, 'direction'>) => position.direction === 'long' ? 'SELL' : 'BUY';
const matchingLeg = (row: UsdtMirrorPosition, target: Pick<UsdtPositionTarget, 'symbol' | 'positionSide' | 'direction'>) =>
  row.symbol === target.symbol && row.positionSide === target.positionSide && row.direction === target.direction;
const matchingLegOrder = (order:Record<string,unknown>, target:Pick<UsdtPositionTarget,'symbol'|'direction'|'positionSide'>) =>
  order.symbol===target.symbol && order.positionSide===target.positionSide && order.side===closingSide(target) &&
  (order.orderType==='STOP' || order.orderType==='STOP_MARKET');
const percent = (value: number) => Number.isFinite(value) && value > 0 && value <= 1;

type Algo = UsdtProtectionOrder & { clientId?: string };
type Step = { method: 'POST' | 'DELETE'; path: string; params: Record<string, string>;
  exchangeRejected?: boolean; rejectionCode?: number; replacementId?: string; state?: 'sent' | 'done' | 'failed'; sentAt?: number;
  issue?: string; filledQuantity?: string; retired?: boolean };
type Stored = { origin?:'automatic'|'manual'; id: string; target: UsdtPositionTarget; fingerprint: string; steps: Step[]; checkedRevision?: string };
type Store = ReturnType<typeof openUsdtFollowStore>;
const isDone = (step: Step) => step.state === 'done';
const isTrackedProtection = (step: Step) => step.method === 'POST' && step.path === algoPath && !step.retired
  && (step.state === 'sent' || step.state === 'done');

function parseCommand(value: UsdtPositionControlRequest, now: number) {
  const { id, target, action } = value ?? {};
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !target || !marketSymbol.test(target.symbol) ||
    !['BOTH', 'LONG', 'SHORT'].includes(target.positionSide) || !['long', 'short'].includes(target.direction) ||
    !Number.isSafeInteger(target.openedAt) || target.openedAt <= 0 || target.openedAt > now ||
    typeof target.revision !== 'string' || target.revision.length > 300 || !isUsdtLiveCampaignId(target.campaignId) ||
    !action) throw Error('币安实盘操作参数无效');
  switch (action.kind) {
    case 'close': if (percent(action.fraction) && (action.order === undefined || validDeskOrder(action.order))) return value; break;
    case 'protect':
      if (percent(action.fraction) && (action.tp !== null || action.sl !== null) &&
        [action.tp, action.sl].every(price => price === null || Number.isFinite(price) && price > 0)) return value;
      break;
    case 'edit-trigger':
      if (numberId.test(action.orderId) && positiveDecimal.test(action.previousPrice) && positiveDecimal.test(action.triggerPrice) &&
        Number(action.triggerPrice) > 0 && Number.isSafeInteger(action.updatedAt)) return value;
      break;
    case 'cancel': if (typeof action.orderId === 'string' && numberId.test(action.orderId)) return value; break;
    case 'leverage': if (Number.isInteger(action.leverage) && action.leverage >= 1 && action.leverage <= 125) return value; break;
    case 'margin': if (Number.isFinite(action.delta) && action.delta !== 0 && positiveDecimal.test(String(Math.abs(action.delta)))) return value; break;
  }
  throw Error('币安实盘操作参数无效');
}

function quantityFor(raw: string, fraction: number, market: UsdtMarket) {
  const step = market.marketStep && Number(market.marketStep) > 0 ? market.marketStep : market.step;
  const lots = quantityUnits(raw, market.step);
  const factor = Number(step) / Number(market.step);
  const marketLots = Math.min(lots, Math.floor(lots * fraction + 1e-9));
  const quantity = formatQuantity(Math.floor(marketLots / factor + 1e-9), step);
  const checked = quantityUnits(quantity, market.step);
  if (checked < market.min || checked > market.max || checked > lots) throw Error('数量不符合币安市价委托上下限，请调整比例');
  if (fraction === 1 && checked !== lots) throw Error('全部平仓的数量与币安市价步长不符，请核对余仓');
  return quantity;
}

function protectionRows(raw: unknown, position: UsdtMirrorPosition): Algo[] {
  if (!Array.isArray(raw)) throw Error('币安止盈止损委托暂不可读');
  return raw.flatMap(row => {
    const tp = row.orderType === 'TAKE_PROFIT_MARKET' || row.orderType === 'TAKE_PROFIT';
    const sl = row.orderType === 'STOP_MARKET' || row.orderType === 'STOP' || row.orderType === 'TRAILING_STOP_MARKET';
    const triggerRaw = row.orderType === 'TRAILING_STOP_MARKET' ? (row.activatePrice ?? row.activationPrice ?? row.triggerPrice) : row.triggerPrice;
    if ((!tp && !sl) || row.symbol !== position.symbol || row.side !== closingSide(position) || row.positionSide !== position.positionSide ||
      !(row.closePosition === true || row.reduceOnly === true || row.positionSide !== 'BOTH') ||
      !numberId.test(String(row.algoId)) || !(Number(plainDecimal(triggerRaw)) > 0)) return [];
    const clientId = typeof row.clientAlgoId === 'string' && row.clientAlgoId ? row.clientAlgoId : undefined;
    return [{
      id: String(row.algoId), clientId,
      ...(clientId ? { clientOrderId: clientId } : {}),
      origin: isSystemUsdtOrder(clientId) ? 'system' as const : 'manual' as const,
      orderType: String(row.orderType),
      closePosition: row.closePosition === true,
      kind: tp ? 'tp' : 'sl', triggerPrice: plainDecimal(triggerRaw)!,
      quantity: row.closePosition === true ? undefined : String(row.quantity),
      workingType: row.workingType === 'MARK_PRICE' ? 'MARK_PRICE' : 'CONTRACT_PRICE',
    }];
  });
}

export function createUsdtPositionControls(request: UsdtRequest, store: Store, owner: string,
  readMarket: (symbol: string) => Promise<UsdtMarket | undefined>, readCampaigns: ReturnType<typeof createUsdtCampaignReader>,
  invalidate: () => void, clock = Date.now, readBook?: (symbol: string, side: 'BUY' | 'SELL') => Promise<string>) {
  const receipts = usdtStopReceipts(store);
  request = receipts.observe(request);
  const rawOrders = (symbol: string) => request('GET', openAlgoPath, { symbol });
  const stopOrders = async (target:Pick<UsdtPositionTarget,'symbol'|'direction'|'positionSide'>) => {
    const rows = await rawOrders(target.symbol);
    if (!Array.isArray(rows)) return rows;
    const matching=rows.filter(o=>matchingLegOrder(o,target));
    receipts.assertCurrent(matching);
    return matching;
  };
  const riskKey = (p:Pick<UsdtMirrorPosition,'symbol'|'positionSide'|'direction'>) => [p.symbol,p.positionSide,p.direction].join(':');
  const latest = new Map<string,{revision:string;at:number}>();
  const risk = async (symbol:string) => {
    const positions = decodePositions(await request('GET',riskPath,{symbol}));
    const observed = new Set<string>();
    for (const p of positions) {
      const key=riskKey(p), prior=latest.get(key), revision=usdtMirrorRevision(p);
      observed.add(key);
      if (prior && p.updatedAt<prior.at) throw Error('币安返回较早的仓位修订，暂停加仓');
      if (prior?.revision!==revision) latest.set(key,{revision,at:p.updatedAt});
    }
    for (const key of latest.keys()) if (key.startsWith(symbol+':') && !observed.has(key)) latest.delete(key);
    return positions;
  };
  const activeCampaign = async (target: UsdtPositionTarget) => (await readCampaigns(Math.max(1, target.openedAt - 1000),
    [{ symbol: target.symbol, openedAt: target.openedAt }], target.symbol)).campaigns
    .find(row => usdtLiveCampaignId(row) === target.campaignId);

  async function freshTarget(target: UsdtPositionTarget) {
    const evidence = await activeCampaign(target);
    const current = (await risk(target.symbol)).find(row => matchingLeg(row, target));
    if (!evidence || evidence.closedAt || evidence.openedAt !== target.openedAt || !current ||
      usdtPositionDecimal(evidence.quantity) !== usdtPositionDecimal(current.quantity) || usdtMirrorRevision(current) !== target.revision)
      throw Error('这笔实盘仓位已变化，请同步后重新确认');
    return current;
  }

  const readDetails = async (snapshot: UsdtMirrorSnapshot) => {
    for (const position of snapshot.positions) {
      const key=riskKey(position), prior=latest.get(key);
      if (!prior || position.updatedAt>prior.at)
        latest.set(key,{revision:usdtMirrorRevision(position),at:position.updatedAt});
      receipts.observations.position(position);
    }
    const symbols = [...new Set(snapshot.positions.map(row => row.symbol))];
    const details = new Map(await Promise.all(symbols.map(async symbol => {
      const [orders, settings] = await Promise.allSettled([rawOrders(symbol), request('GET', configPath, { symbol })]);
      return [symbol, { orders, settings }] as const;
    })));
    return { ...snapshot, positions: snapshot.positions.map(position => {
      const { orders, settings } = details.get(position.symbol)!;
      const config = settings.status === 'fulfilled' && Array.isArray(settings.value) ?
        settings.value.find(row => row.symbol === position.symbol) : undefined;
      const leverage = Number(config?.leverage);
      let protectionOrders: UsdtProtectionOrder[] | undefined;
      let protectionIssue: string | undefined;
      try {
        protectionOrders = protectionRows(orders.status === 'fulfilled' ? orders.value : undefined, position)
          .map(({ clientId, ...order }) => order);
      } catch { protectionIssue = '币安止盈止损暂未同步'; }
      return { ...position, leverage: leverage > 0 ? leverage : position.leverage,
        marginMode: config?.marginType === 'ISOLATED' ? 'isolated' as const : config?.marginType === 'CROSSED' || config?.marginType === 'CROSS' ?
          'cross' as const : position.marginMode, protectionOrders, protectionIssue };
    }) };
  };

  const save = (row: Stored) => {
    store.savePositionControl(row.id, row, row.steps.some(step =>
      isTrackedProtection(step) || trackedLimit(step) || step.state === 'sent'));
    const leverage = row.steps.find(step => step.path === leveragePath && isDone(step));
    if (leverage?.sentAt !== undefined)
      store.savePositionLeverage(row.target.campaignId, { leverage: Number(leverage.params.leverage), at: leverage.sentAt });
  };
  const matchedOrder = (row: any, step: Step) => row?.symbol === step.params.symbol && row?.side === step.params.side &&
    row?.positionSide === step.params.positionSide;
  const protectionMatches = (row: any, step: Step) => matchedOrder(row, step) && row.clientAlgoId === step.params.clientAlgoId &&
    (row.orderType ?? row.type) === step.params.type && Number(row.triggerPrice) === Number(step.params.triggerPrice) &&
    row.workingType === step.params.workingType && (step.params.closePosition === 'true'
      ? row.closePosition === true
      : row.closePosition !== true && Number(row.quantity) === Number(step.params.quantity) &&
        (step.params.reduceOnly !== 'true' || row.reduceOnly === true));

  async function accept(step: Step, response: any) {
    if (step.path === orderPath) {
      if (!matchedOrder(response, step) || response.clientOrderId !== step.params.newClientOrderId ||
        !positiveDecimal.test(String(response.executedQty)) || Number(response.executedQty) > Number(step.params.quantity)) return;
      step.filledQuantity = String(response.executedQty);
      if (step.params.type === 'LIMIT' && ['NEW','PARTIALLY_FILLED'].includes(response.status) &&
        ['GTC','GTX'].includes(step.params.timeInForce)) step.state = 'done';
      if (['FILLED', 'CANCELED', 'EXPIRED', 'EXPIRED_IN_MATCH', 'REJECTED'].includes(response.status)) {
        step.state = 'done';
        if (Number(step.filledQuantity) !== Number(step.params.quantity))
          step.issue = '币安平仓未全部成交，余仓以实际同步为准';
      }
    } else if (step.method === 'DELETE' && numberId.test(String(response?.algoId)) && String(response.algoId) === step.params.algoId) {
      step.state = 'done';
    } else if (step.path === algoPath && protectionMatches(response, step)) {
      if (response.algoStatus === 'NEW') step.state = 'done';
      else if (['CANCELED', 'EXPIRED', 'REJECTED', 'TRIGGERING', 'TRIGGERED', 'FINISHED'].includes(response.algoStatus)) {
        step.state = 'failed';
        step.exchangeRejected = response.algoStatus === 'REJECTED';
        step.issue = '币安未确认新保护单仍在挂单中';
      }
    } else if (step.path === leveragePath && response?.symbol === step.params.symbol && Number(response.leverage) === Number(step.params.leverage)) {
      step.state = 'done';
    } else if (step.path === marginPath && Number(response?.code) === 200 && Number(response.amount) === Number(step.params.amount) &&
      Number(response.type) === Number(step.params.type)) {
      step.state = 'done';
    }
  }

  async function recover(step: Step) {
    try {
      if (step.path === orderPath) {
        await accept(step, await request('GET', orderPath, { symbol: step.params.symbol, origClientOrderId: step.params.newClientOrderId }));
      } else if (step.method === 'DELETE') {
        const orders = await rawOrders(step.params.symbol);
        if (Array.isArray(orders) && !orders.some(row => String(row.algoId) === step.params.algoId)) step.state = 'done';
      } else if (step.path === algoPath) {
        await accept(step, await request('GET', algoPath, { clientAlgoId: step.params.clientAlgoId }));
      } else if (step.path === marginPath && step.sentAt !== undefined) {
        const rows = await request('GET', marginPath + '/history', { symbol: step.params.symbol, type: step.params.type,
          startTime: String(step.sentAt), endTime: String(clock()), limit: '100' });
        if (Array.isArray(rows) && rows.some(row => row.symbol === step.params.symbol && row.positionSide === step.params.positionSide &&
          Number(row.type) === Number(step.params.type) && Math.abs(Number(row.amount)) === Number(step.params.amount) &&
          Number(row.time) >= step.sentAt! && Number(row.time) <= step.sentAt! + 30_000)) step.state = 'done';
      } else {
        const rows = await request('GET', configPath, { symbol: step.params.symbol });
        if (Array.isArray(rows)) await accept(step, rows.find(row => row.symbol === step.params.symbol));
      }
    } catch (error) {
      if (error instanceof UsdtApiError && (error.code === -2011 || error.code === -2013) &&
        step.path !== algoPath && step.path !== orderPath && step.sentAt !== undefined && clock() - step.sentAt > 60_000) {
        step.state = 'failed';
        step.issue = '币安查询不到原委托，已结束核对，请确认当前仓位后重新操作';
      }
    }
  }

  const trackedLimit = (step: Step) => step.path === orderPath && step.params.type === 'LIMIT' &&
    ['GTC','GTX'].includes(step.params.timeInForce) && isDone(step) && !step.retired;

  async function execute(value: UsdtPositionControlRequest, preserveExisting = false, workingType = 'MARK_PRICE', quantityStop = false): Promise<UsdtPositionControlResult> {
    const { id, target, action } = parseCommand(value, clock());
    const fingerprint = JSON.stringify([target, action]);
    let row = store.getPositionControl<Stored>(id);
    if (row && row.fingerprint !== fingerprint) throw Error('同一实盘请求编号的参数不一致');
    if (!row) {
      const previous = store.pendingPositionControls<Stored>().filter(item => item.target.symbol === target.symbol && item.target.positionSide === target.positionSide);
      for (const item of previous) {
        for (const step of item.steps.filter(step => step.state === 'sent')) await recover(step);
        save(item);
      }
      if (previous.some(item => item.steps.some(step => step.state === 'sent'))) throw Error('上一笔实盘操作等待币安回报');
      const position = await freshTarget(target);
      const base = { symbol: position.symbol, positionSide: position.positionSide, side: closingSide(position) };
      const reduce = position.positionSide === 'BOTH' ? { reduceOnly: 'true' } : {};
      const steps: Step[] = [];
      if (action.kind === 'cancel') {
        if (!protectionRows(await rawOrders(position.symbol), position).some(order => order.id === action.orderId))
          throw Error('这张止盈止损单已成交或已撤销');
        steps.push({ method: 'DELETE', path: algoPath, params: { symbol: position.symbol, algoId: action.orderId } });
      } else if (action.kind === 'edit-trigger') {
        const orders = await rawOrders(position.symbol);
        const prior = protectionRows(orders, position).find(order => order.id === action.orderId);
        const raw = orders.find((order: any) => String(order.algoId) === action.orderId);
        if (!prior || !['STOP_MARKET', 'TAKE_PROFIT_MARKET'].includes(raw.orderType) || raw.algoStatus !== 'NEW' ||
            Number(raw.updateTime || raw.createTime) !== action.updatedAt || action.previousPrice !== prior.triggerPrice ||
            !['MARK_PRICE','CONTRACT_PRICE'].includes(raw.workingType)) throw Error('原保护单已变化，请同步后重新确认');
        const market = await readMarket(position.symbol);
        if (!market?.priceTick || !quantityUnits(action.triggerPrice, market.priceTick)) throw Error('触发价与币安价格步长不符');
        const replacementId = usdtOrderId(owner, target.campaignId, id + prior.kind);
        const size: Record<string, string> = raw.closePosition ? { closePosition: 'true' } : { quantity: prior.quantity! };
        if (!raw.closePosition && position.positionSide === 'BOTH') size.reduceOnly = 'true';
        steps.push({ method: 'POST', path: algoPath, params: {
          ...base, ...size, algoType: 'CONDITIONAL', type: raw.orderType, workingType: prior.workingType,
          priceProtect: String(raw.priceProtect === true || raw.priceProtect === 'TRUE').toUpperCase(),
          triggerPrice: action.triggerPrice, clientAlgoId: replacementId,
        }});
        steps.push({ method: 'DELETE', path: algoPath, replacementId, params: {symbol: position.symbol, algoId: prior.id} });
      } else if (action.kind === 'leverage') {
        steps.push({ method: 'POST', path: leveragePath, params: { symbol: position.symbol, leverage: String(action.leverage) } });
      } else if (action.kind === 'margin') {
        const config = await request('GET', configPath, { symbol: position.symbol });
        if (!Array.isArray(config) || !config.some(row => row.symbol === position.symbol && row.marginType === 'ISOLATED'))
          throw Error('只有币安逐仓仓位可以调整单独保证金');
        steps.push({ method: 'POST', path: marginPath, params: { symbol: position.symbol, positionSide: position.positionSide,
          amount: String(Math.abs(action.delta)), type: action.delta > 0 ? '1' : '2' } });
      } else {
        const market = await readMarket(position.symbol);
        if (!market) throw Error('无法核对币安 USDT 永续交易规格');
        if (action.kind === 'close') {
          const side = closingSide(position);
          const wire = await deskOrderParameters(action.order ?? {type:'market'}, market, side,
            usdtOrderId(owner, target.campaignId, id), Number(position.markPrice), () => {
              if (!readBook) throw Error('盘口价格读取不可用');
              return readBook(position.symbol, side);
            });
          const spec = wire.params.type === 'LIMIT' ? { ...market, marketStep:market.step } : market;
          const params = Object.fromEntries(Object.entries(wire.params).filter(([, value]) => typeof value === 'string')) as Record<string,string>;
          steps.push({ method:'POST', path:wire.path, params:{ ...base, ...reduce, ...params,
            quantity:quantityFor(position.quantity, action.fraction, spec) } });
        } else {
          const size = action.fraction === 1 && !quantityStop ? { closePosition: 'true' } :
            { quantity: quantityFor(position.quantity, action.fraction, market), ...reduce };
          const mark = Number(position.markPrice);
          const existing = protectionRows(await rawOrders(position.symbol), position);
          for (const [kind, value] of [['sl', action.sl], ['tp', action.tp]] as const) {
            if (value === null) continue;
            if (workingType === 'MARK_PRICE' && (!(mark > 0) || ((position.direction === 'long') === (kind === 'tp') ? value <= mark : value >= mark)))
              throw Error('触发价与当前币安标记价格方向不符');
            if (!market.priceTick || !quantityUnits(String(value), market.priceTick)) throw Error('触发价与币安价格步长不符');
            const replacementId = usdtOrderId(owner, target.campaignId, id + kind);
            steps.push({ method: 'POST', path: algoPath, params: { ...base, ...size, algoType: 'CONDITIONAL',
              type: kind === 'tp' ? 'TAKE_PROFIT_MARKET' : 'STOP_MARKET', workingType,
              triggerPrice: String(value), clientAlgoId: replacementId } });
            for (const order of existing.filter(order => !preserveExisting && order.kind === kind)) {
              steps.push({ method: 'DELETE', path: algoPath, replacementId, params: { symbol: position.symbol, algoId: order.id } });
            }
          }
        }
      }
      row = { id, target, fingerprint, steps, origin:preserveExisting?'automatic':'manual' };
      save(row);
    }
    await advance(row, action.kind === 'protect' || action.kind === 'edit-trigger');
    const pending = row.steps.some(step => step.state === 'sent');
    const filledQuantity = row.steps.find(step => step.path === orderPath)?.filledQuantity;
    let issue = row.steps.find(step => step.issue)?.issue;
    if (action.kind === 'close' && !pending && Number(filledQuantity) > 0) {
      try { await cleanup(target.symbol); }
      catch { issue ||= '平仓成交已收到，原仓位的条件单等待核对'; }
    }
    return { pending, issue, filledQuantity: Number(filledQuantity) > 0 ? filledQuantity : undefined };
  }

  async function advance(row: Stored, protecting: boolean, onlyReplacement = false) {
    for (const step of row.steps) {
      if (step.state === 'failed') break;
      if (step.state === 'done') continue;
      if (step.state === 'sent') {
        if (onlyReplacement) break;
        await recover(step);
      } else {
        if (onlyReplacement && !step.replacementId) break;
        // A resumed multi-step request must still target the original, verified current position.
        try {
          if (protecting && step.method === 'DELETE' && !step.replacementId) throw Error('旧版替换请求已停止，请重新确认止盈止损');
          await freshTarget(row.target);
          if (step.replacementId) {
            const replacement = row.steps.find(candidate => candidate.params.clientAlgoId === step.replacementId);
            const orders = await rawOrders(row.target.symbol);
            if (Array.isArray(orders) && replacement) receipts.assertCurrent(orders.filter(o=>o.clientAlgoId===replacement.params.clientAlgoId));
            if (!Array.isArray(orders) || !replacement || !isDone(replacement) || !orders.some(order =>
              order.algoStatus === 'NEW' && protectionMatches(order, replacement))) {
              throw Error('币安未确认新保护单，未发送旧单撤销请求');
            }
            if (!orders.some(order => String(order.algoId) === step.params.algoId)) {
              step.state = 'done';
              save(row);
              continue;
            }
          }
        } catch (error) {
          step.state = 'failed';
          step.issue = error instanceof Error ? error.message : '无法核对当前实盘仓位';
          save(row);
          break;
        }
        step.state = 'sent';
        step.sentAt = clock();
        save(row);
        try {
          const params = step.method === 'DELETE' ? { algoId: step.params.algoId } : step.params;
          await accept(step, await request(step.method, step.path, params));
        }
        catch (error) {
          if (definitelyRejected(error)) {
            step.exchangeRejected = true;
            if (error instanceof UsdtApiError) step.rejectionCode = error.code;
            step.state = 'failed';
            step.issue = error instanceof Error ? error.message : '币安拒绝实盘委托';
          } else await recover(step);
        }
        invalidate();
      }
      save(row);
      if (!isDone(step)) break;
    }
  }

  async function cleanup(symbol?: string) {
    const rows = store.pendingPositionControls<Stored>();
    for (const row of rows) {
      if (symbol && row.target.symbol !== symbol) continue;
      const awaiting = row.steps.filter(step => step.state === 'sent');
      for (const step of awaiting) await recover(step);
      if (row.steps.some(step => step.replacementId && !step.state)) await advance(row, true, true);
      const linked = row.steps.filter(step => isTrackedProtection(step) && step.state === 'done');
      const limits = row.steps.filter(trackedLimit);
      if (limits.length) {
        const orders = await request('GET','/fapi/v1/openOrders',{symbol:row.target.symbol});
        if (!Array.isArray(orders)) throw Error('币安限价挂单暂不可读');
        const active = limits.filter(step => orders.some(order => order.clientOrderId === step.params.newClientOrderId));
        for (const step of limits.filter(step => !active.includes(step))) step.retired = true;
        if (active.length && (await activeCampaign(row.target))?.closedAt) {
          for (const step of active) {
            const order = orders.find(order => order.clientOrderId === step.params.newClientOrderId);
            if (!matchedOrder(order,step)) continue;
            const canceled = await request('DELETE',orderPath,{symbol:row.target.symbol,origClientOrderId:step.params.newClientOrderId});
            if (canceled?.status === 'CANCELED' && canceled.clientOrderId === step.params.newClientOrderId) step.retired = true;
          }
        }
      }
      if (linked.length) {
        const active = await rawOrders(row.target.symbol);
        if (!Array.isArray(active)) continue;
        const present = linked.filter(step => active.some(order => order.clientAlgoId === step.params.clientAlgoId));
        for (const step of linked.filter(step => !present.includes(step))) {
          // An open-orders snapshot can lag an accepted stop. Retire only on the original order's terminal report.
          try {
            const report = await request('GET',algoPath,{clientAlgoId:step.params.clientAlgoId});
            if (protectionMatches(report,step) && ['CANCELED','EXPIRED','REJECTED','FINISHED'].includes(report.algoStatus)) step.retired = true;
          } catch (error) {
            if (!(error instanceof UsdtApiError && (error.code === -2011 || error.code === -2013))) throw error;
          }
        }
        if (present.length) {
          const position = (await risk(row.target.symbol)).find(item => matchingLeg(item, row.target));
          const revision = position && usdtMirrorRevision(position);
          if (symbol || !revision || revision !== (row.checkedRevision ?? row.target.revision)) {
            const campaign = await activeCampaign(row.target);
            if (campaign?.closedAt) {
              for (const step of present) {
                if (!active.some(order => protectionMatches(order, step))) continue;
                const result = await request('DELETE', algoPath, { clientAlgoId: step.params.clientAlgoId });
                if (result?.clientAlgoId === step.params.clientAlgoId && String(result.code) === '200') {
                  step.retired = true;
                  save(row);
                }
              }
              invalidate();
            } else if (campaign && revision) row.checkedRevision = revision;
          }
        }
      }
      save(row);
    }
  }

  async function beforeOpening(symbol: string) {
    await cleanup(symbol);
    if (store.pendingPositionControls<Stored>().some(row => row.target.symbol === symbol &&
      row.steps.some(step => isTrackedProtection(step) || trackedLimit(step) || step.path === orderPath && step.state === 'sent')))
      throw Error('原实盘仓位的平仓或保护委托待核对，暂缓新开仓');
  }

  // A stored acknowledgement alone cannot establish that coverage still exists on Binance.
  type StopProof = {at:number; algoId:string; clientAlgoId:string};
  async function confirmFollowStop(id: string, target: UsdtPositionTarget, triggerPrice: number, workingType = 'MARK_PRICE',
    onConfirmed?: (proof: StopProof) => void, verifyRevision?:()=>Promise<void>) {
    const clientAlgoId = usdtOrderId(owner, target.campaignId, id + 'sl');
    const check = async () => {
      const orders = await stopOrders(target);
      if (!Array.isArray(orders)) throw Error('币安保护单状态暂不可读');
      const order = orders.find(order => order.clientAlgoId === clientAlgoId && numberId.test(String(order.algoId)) &&
        order.symbol === target.symbol && order.positionSide === target.positionSide && order.side === closingSide(target) &&
        order.algoStatus === 'NEW' && order.orderType === 'STOP_MARKET' && order.closePosition === true &&
        order.workingType === workingType && Number(order.triggerPrice) === triggerPrice);
      if (order && order.actualOrderId && String(order.actualOrderId)!=='0') return false;
      if (order) await verifyRevision?.();
      if (order) receipts.assertCurrent([order]);
      if (order) onConfirmed?.({at:clock(), algoId:String(order.algoId), clientAlgoId});
      return !!order;
    };
    if (!store.getPositionControl<Stored>(id)) await freshTarget(target);
    if (await check()) return true;
    await execute({ id, target, action: { kind: 'protect', fraction: 1, tp: null, sl: triggerPrice } }, true, workingType);
    return check();
  }

  // This state is local to a verified account and a single opening fill. A remount or
  // a changed native-stop control ID must not give the handoff another time window.
  type Handoff = {
    startedAt:number; nextAttemptAt:number; attempts:number; target:number; revision:string;
    attemptId?:string; guards:Record<string,string>; pendingSellIds?:string[]; completed?:boolean; immediateExit?:true;
  };
  const handoffKey = (actual:UsdtLiveCampaign) => 'mark-stop-handoff-v1:'+usdtLiveCampaignId(actual);
  const handoffLimit = 60_000;
  const backoff = [5_000,10_000,20_000] as const;

  // Query conditional parents by exchange ID as well as open children. In particular
  // a triggered parent may disappear from openAlgoOrders before its sale reaches our ledger.
  async function checkHandoffExit(actual:UsdtLiveCampaign, quantity:string,
    scoped?:Pick<UsdtCampaignLedger,'nativeStop'|'entryGuards'>) {
    const mark = store.local?.<Handoff>(handoffKey(actual));
    const stop = scoped?.nativeStop;
    const frozenExit = stop?.price && (!mark || mark.completed);
    const key = frozenExit ? 'frozen-stop-exit-v1:'+usdtLiveCampaignId(actual)+':'+stop.id : handoffKey(actual);
    const state = frozenExit ? store.local?.<Handoff>(key) ?? {
      startedAt:clock(),nextAttemptAt:0,attempts:0,target:stop.price!,revision:'',guards:{},immediateExit:true
    } as Handoff : mark;
    if (!state || state.completed) return;
    const fail=()=>Error('止损交接退出前正在核对币安委托及逐笔成交');
    if (stop) {
      // A parent can vanish from the open list before its child is settled.
      const known = new Map<string,string|undefined>();
      for (const guard of Object.values(scoped?.entryGuards ?? {}).flat()) {
        if (guard.type==='STOP_MARKET' && guard.state!=='retired' && guard.state!=='planned') known.set(guard.id,guard.exchangeId);
      }
      for (const id of [stop.id,...stop.replacement?.previous ?? [],stop.replacement?.bridge]) {
        const record = id && store.getPositionControl<Stored>(id);
        for (const step of record?.steps ?? []) {
          if (step.params.type==='STOP_MARKET' && step.sentAt && !step.exchangeRejected && !step.retired)
            known.set(step.params.clientAlgoId,undefined);
        }
      }
      for (const [clientAlgoId,algoId] of known) {
        const parent=await request('GET',algoPath,algoId ? {algoId} : {clientAlgoId});
        if (!matchingLegOrder(parent ?? {},actual) || parent.clientAlgoId!==clientAlgoId || !numberId.test(String(parent.algoId)) ||
          (algoId && String(parent.algoId)!==algoId)) throw fail();
        state.guards[String(parent.algoId)]=clientAlgoId;
      }
      store.setLocal(key,state);
    }
    const leg=async()=>{
      const p=(await risk(actual.symbol)).find(p=>matchingLeg(p,actual));
      if (!p || usdtPositionDecimal(p.quantity)!==usdtPositionDecimal(quantity)) throw fail();
      return usdtMirrorRevision(p);
    };
    const sameExitLeg=(o:Record<string,any>)=>o?.symbol===actual.symbol && o.positionSide===actual.positionSide && o.side===closingSide(actual);
    const rememberSell=(o:Record<string,any>)=>{
      const id=String(o.orderId);
      if (!numberId.test(id)) return;
      const saved=store.local?.<Handoff>(key) ?? state;
      const ids=new Set([...(saved.pendingSellIds ?? []),...(state.pendingSellIds ?? []),id]);
      const changed=saved.pendingSellIds?.length!==ids.size || !saved.pendingSellIds.includes(id);
      state.pendingSellIds=[...ids];
      if (changed)
        store.setLocal(key,{...saved,pendingSellIds:[...ids]});
    };
    const awaitChild=(o:Record<string,any>)=>{
      if (!['FILLED','EXPIRED','CANCELED','REJECTED','EXPIRED_IN_MATCH'].includes(o.status)) {
        rememberSell(o);
        throw fail();
      }
      const filled=actual.fills.filter(f=>String(f.orderId)===String(o.orderId) && f.side===o.side)
        .reduce((sum,f)=>sum.plus(f.quantity),new Decimal(0));
      if (!filled.eq(usdtPositionDecimal(String(o.executedQty)))) {rememberSell(o);throw fail();}
    };
    let baseline:string|undefined;
    const failOnChange=receipts.observations.begin(actual,{
      ordinary(raw) {
        if (!Array.isArray(raw)) throw fail();
        const selling=raw.filter(sameExitLeg);
        for (const order of selling) rememberSell(order);
        if (selling.length) throw fail();
      },
      child(raw) {
        if (!raw || typeof raw!=='object') throw fail();
        const order=raw as Record<string,any>;
        if (sameExitLeg(order) && (state.pendingSellIds?.includes(String(order.orderId)) ||
          !order.time || Number(order.time)>=actual.openedAt)) awaitChild(order);
      },
      risk(raw) {
        if (!Array.isArray(raw)) throw fail();
        const pos=decodePositions(raw).find(p=>matchingLeg(p,actual));
        if (!pos || usdtPositionDecimal(pos.quantity)!==usdtPositionDecimal(quantity) || baseline && usdtMirrorRevision(pos)!==baseline) throw fail();
      },
      orders(raw) {
        if (!Array.isArray(raw) || raw.some(o=>matchingLegOrder(o,actual) &&
          (o.algoStatus==='TRIGGERING' || o.algoStatus==='TRIGGERED' || Number(o.actualOrderId)>0))) throw fail();
        if (followStopCoverage(actual,raw,state.target,'CONTRACT_PRICE').full) throw Error('正式止损已恢复，重新核验交接');
      },
      position(pos) {if (matchingLeg(pos,actual) && usdtPositionDecimal(pos.quantity)!==usdtPositionDecimal(quantity)) throw fail();},
    });
    const before=baseline=await leg();
    const latestOrders=await stopOrders(actual);
    if (!Array.isArray(latestOrders)) throw fail();
    if (state.attemptId) {
      const step=store.getPositionControl<Stored>(state.attemptId)?.steps[0];
      if (step?.sentAt && !step.exchangeRejected) {
        const result=await request('GET',algoPath,{clientAlgoId:step.params.clientAlgoId});
        if (!protectionMatches(result,step) || !numberId.test(String(result.algoId))) throw fail();
        state.guards[String(result.algoId)]=step.params.clientAlgoId;
      }
    }
    for (const o of latestOrders) {
      if (!numberId.test(String(o.algoId)) || !o.clientAlgoId) throw fail();
      state.guards[String(o.algoId)]=String(o.clientAlgoId);
    }
    store.setLocal(key,state);
    if (followStopCoverage(actual,latestOrders,state.target,'CONTRACT_PRICE').full) {
      const formal=await inspectFollowStop(actual,state.target,'CONTRACT_PRICE');
      if (formal.full) {formal.assertCurrent?.();return 'restored' as const;}
      throw fail();
    }
    const witnesses:Record<string,any>[]=[];
    const open=await request('GET','/fapi/v1/openOrders',{symbol:actual.symbol});
    if (!Array.isArray(open) || open.some(o=>o.symbol===actual.symbol && o.positionSide===actual.positionSide &&
      o.side===closingSide(actual))) throw fail();
    for (const orderId of state.pendingSellIds ?? []) {
      const child=await request('GET',orderPath,{symbol:actual.symbol,orderId});
      if (!child || !sameExitLeg(child) || String(child.orderId)!==orderId) throw fail();
      awaitChild(child);
    }
    for (const [algoId,clientAlgoId] of Object.entries(state.guards)) {
      const parent=await request('GET',algoPath,{algoId});
      if (!parent || String(parent.algoId)!==algoId || parent.clientAlgoId!==clientAlgoId ||
          !matchingLegOrder(parent,actual)) throw fail();
      const childId=String(parent.actualOrderId || '0');
      if (childId==='0') {
        if (!['NEW','CANCELED','EXPIRED','REJECTED'].includes(parent.algoStatus)) throw fail();
        if (parent.algoStatus==='NEW') witnesses.push(parent);
        continue;
      }
      const child=await request('GET',orderPath,{symbol:actual.symbol,orderId:childId});
      if (String(child?.orderId)!==childId || child.symbol!==actual.symbol || child.positionSide!==actual.positionSide ||
          child.side!==closingSide(actual) || !['FILLED','EXPIRED','CANCELED','REJECTED','EXPIRED_IN_MATCH'].includes(child.status)) throw fail();
      const executed=usdtPositionDecimal(String(child.executedQty));
      const fills=actual.fills.filter(f=>String(f.orderId)===childId && f.side===child.side);
      if (!fills.reduce((n,f)=>n.plus(f.quantity),new Decimal(0)).eq(executed)) throw fail();
    }
    if (!state.immediateExit && clock()<state.startedAt+handoffLimit && followStopCoverage(actual,
      witnesses.filter(o=>o.orderType==='STOP_MARKET' && String(o.priceProtect).toLowerCase()!=='true'),
      state.target,'MARK_PRICE').full) {
      if (await leg()!==before) throw fail();
      receipts.assertCurrent(witnesses);
      return 'restored' as const;
    }
    if (await leg()!==before) throw fail();
    const permit=()=>{receipts.assertCurrent(witnesses);failOnChange();};
    permit();
    return permit;
  }

  type Replacement = NonNullable<NonNullable<UsdtCampaignLedger['nativeStop']>['replacement']>;
  async function guardFollowPosition(id: string, actual: UsdtLiveCampaign, triggerPrice: number, workingType = 'MARK_PRICE',
    replacement?: Replacement, exact = false, onConfirmed?: (proof: StopProof) => void, sizedOnly=false) {
    receipts.observations.invalidate(actual,Error('正式止损正在重新核验，暂停加仓'));
    const targetId = usdtLiveCampaignId(actual);
    const position = (await risk(actual.symbol)).find(p => matchingLeg(p, actual));
    if (!position || actual.closedAt || usdtPositionDecimal(actual.quantity) !== usdtPositionDecimal(position.quantity))
      throw Error('币安余仓等待核对，暂不能确认交易所止损');
    const target = {symbol:actual.symbol, direction:actual.direction, positionSide:actual.positionSide,
      openedAt:actual.openedAt, campaignId:targetId, revision:usdtMirrorRevision(position)};
    const readOrders=async()=>{
      const rows=await stopOrders(actual);
      if(!Array.isArray(rows))throw Error('币安止损委托待核，暂停加仓');
      return rows;
    };
    const initial=await readOrders();
    const coverage=followStopCoverage(position,initial,triggerPrice,workingType);
    const manual=followStopCoverage(position,initial.filter(o=>!isSystemUsdtOrder(o.clientAlgoId)),triggerPrice,workingType);
    const sameRevision=async()=>{
      const fresh=(await risk(actual.symbol)).find(p=>matchingLeg(p,actual));
      if(!fresh || usdtMirrorRevision(fresh)!==target.revision)throw Error('币安余仓已变化，止损覆盖待重新核实，暂停加仓');
    };
    const stateKey=handoffKey(actual);
    let handoff=store.local?.<Handoff>(stateKey);
    const saveHandoff=()=>store.setLocal(stateKey,handoff);
    const seenKey=stateKey+':mark-parents';
    const markParents=store.local?.<Record<string,string>>(seenKey) ?? {};
    if (workingType==='CONTRACT_PRICE') {
      let added=false;
      for (const o of initial) {
        if (o.orderType!=='STOP_MARKET' || o.workingType!=='MARK_PRICE' || !numberId.test(String(o.algoId)) || !o.clientAlgoId) continue;
        if (markParents[String(o.algoId)]===String(o.clientAlgoId)) continue;
        markParents[String(o.algoId)]=String(o.clientAlgoId);added=true;
      }
      if (added) store.setLocal(seenKey,markParents);
    }
    const finishHandoff=()=>{
      if (handoff && !handoff.completed) {handoff.completed=true;saveHandoff();}
    };
    // Several fixed-size stops can cover the target together. Keep every contributing
    // guard live; a pre-buy stop must not be retired on the strength of its own quantity.
    if(!manual.full && !replacement && coverage.full && coverage.targetOrders>1){await sameRevision();receipts.assertCurrent(initial);return 'covered-retain' as const;}
    const covered = async () => {
      const rows = await readOrders();
      const summary = followStopCoverage(position,rows.filter(o=>o.orderType==='STOP_MARKET' && o.closePosition===true),triggerPrice,workingType);
      if (summary.full) {await sameRevision();receipts.assertCurrent(rows);}
      return summary.full;
    };
    const hasManualClosePositionStop = async () => {
      const rows = await stopOrders(actual);
      if (!Array.isArray(rows)) return false;
      return rows.some(order => order.symbol === actual.symbol && order.positionSide === actual.positionSide &&
        order.side === closingSide(target) && order.algoStatus === 'NEW' && !isSystemUsdtOrder(order.clientAlgoId) &&
        order.closePosition === true && ['STOP_MARKET', 'STOP'].includes(String(order.orderType)));
    };
    // 当 P_sys > P_manual 且用户手动单占用了 closePosition=true 槽位时，系统改挂等量 reduceOnly 止损单以抬升保护，不触发币安 -4130 且不撤手动单。
    const owned = (controlId: string) => {
      const saved = store.getPositionControl<Stored>(controlId);
      if (!saved) return;
      if ((saved.target.campaignId !== targetId && (controlId === id || !replacement?.closedCampaignIds?.includes(saved.target.campaignId))) || saved.target.symbol !== target.symbol ||
        saved.target.positionSide !== target.positionSide) throw Error('待交接的止损不属于本次首仓');
      const step = saved.steps.find(s => s.method === 'POST' && s.path === algoPath && s.params.type === 'STOP_MARKET' &&
        s.params.clientAlgoId === usdtOrderId(owner,saved.target.campaignId,controlId + 'sl'));
      return step && {saved, step};
    };
    const activeProof = async (controlId: string, exactPrice: boolean) => {
      const item = owned(controlId);
      if (!item || item.step.retired) return false;
      const orders = await stopOrders(target);
      if (!Array.isArray(orders)) throw Error('币安保护单状态暂不可读');
      followStopCoverage(position,orders,triggerPrice,workingType);
      return orders.find(o => {
        if (!protectionMatches(o,item.step) || o.algoStatus !== 'NEW' || (o.actualOrderId && String(o.actualOrderId) !== '0')) return false;
        if (o.closePosition !== true && usdtPositionDecimal(String(o.quantity)) !== usdtPositionDecimal(actual.quantity)) return false;
        const coverage = followStopCoverage(position,[o],triggerPrice,workingType);
        return exactPrice ? coverage.full && o.workingType === workingType && Number(o.triggerPrice) === triggerPrice
          : coverage.total === usdtPositionDecimal(actual.quantity);
      });
    };
    const retire = async (controlId: string, proofId?: string) => {
      const item = owned(controlId);
      if (!item || item.step.retired || item.step.exchangeRejected || item.step.state === 'failed' && !item.step.sentAt) return;
      const {saved,step} = item;
      const report = await request('GET',algoPath,{clientAlgoId:step.params.clientAlgoId});
      if (!protectionMatches(report,step)) throw Error('原止损身份待核实');
      if (report.algoStatus === 'NEW') {
        assertSystemOrderMutable(step.params.clientAlgoId, '托管止损轮换');
        await freshTarget(target);
        const witness = proofId ? await activeProof(proofId,true) : undefined;
        if (proofId && !witness) throw Error('币安尚未确认新整仓止损，保留原保护');
        const qualifies = (o:Record<string,any>) => o.orderType === 'STOP_MARKET' && String(o.priceProtect).toLowerCase() !== 'true' &&
          (witness ? String(o.algoId) === String(witness.algoId) && o.clientAlgoId === witness.clientAlgoId :
            !!o.clientAlgoId && !isSystemUsdtOrder(o.clientAlgoId));
        const independent = await inspectFollowStop(actual,triggerPrice,workingType,[],qualifies);
        if (!independent.full || independent.revision !== target.revision) throw Error('新保护或余仓待核，保留原止损');
        const permit = () => independent.assertCurrent?.();
        permit();
        const ack = await request('DELETE',algoPath,{clientAlgoId:step.params.clientAlgoId},permit);
        if (ack?.clientAlgoId !== step.params.clientAlgoId || String(ack.code) !== '200') throw Error('原止损撤销回报待确认');
        if (ack.algoId!=null && String(ack.algoId)!==String(report.algoId)) throw Error('原止损撤销回报身份不符');
        if (numberId.test(String(report.algoId))) receipts.remember({symbol:target.symbol,algoId:String(report.algoId),clientAlgoId:step.params.clientAlgoId,status:'CANCELED'});
      } else if (!['CANCELED','EXPIRED','REJECTED','FINISHED'].includes(report.algoStatus)) throw Error('原止损正在触发，等待成交核对');
      step.retired = true;
      save(saved);
      invalidate();
    };
    if (manual.full) {
      await sameRevision();
      receipts.assertCurrent(initial);
      for (const prior of new Set([...(replacement?.previous ?? []), ...(replacement?.bridge ? [replacement.bridge] : [])])) {
        if (prior !== id) await retire(prior);
      }
      finishHandoff();
      return 'covered' as const;
    }
    const handoffAfterRejection=async (rejected?:Step) => {
      if (workingType!=='CONTRACT_PRICE') return 'exit' as const;
      const rows=await readOrders();
      const marks=rows.filter(o=>o.orderType==='STOP_MARKET' && o.workingType==='MARK_PRICE');
      if (!marks.length && !Object.keys(markParents).length && (!handoff || handoff.completed)) return 'exit' as const;
      const formal=followStopCoverage(position,rows,triggerPrice,workingType);
      if (formal.full) {
        await sameRevision();receipts.assertCurrent(rows);finishHandoff();
        return 'covered-retain' as const;
      }
      const now=clock();
      if (!handoff || handoff.completed) {
        const alreadySized=!!rejected?.params.quantity;
        handoff={startedAt:now,nextAttemptAt:alreadySized?now+backoff[0]:now,attempts:alreadySized?1:0,
          target:triggerPrice,revision:target.revision,guards:{...markParents}};
      }
      if (handoff.target!==triggerPrice || handoff.revision!==target.revision) {
        handoff.target=triggerPrice;handoff.revision=target.revision;
        const old=handoff.attemptId && owned(handoff.attemptId);
        if (!old || old.step.state!=='sent') delete handoff.attemptId;
        saveHandoff();
      }
      if (rejected?.rejectionCode===-2021) handoff.immediateExit=true;
      // Keep even a disappearing or triggered parent's identity for exit reconciliation.
      for (const o of [...initial,...rows]) if (o.orderType==='STOP_MARKET' && numberId.test(String(o.algoId)) && o.clientAlgoId)
        handoff.guards[String(o.algoId)]=String(o.clientAlgoId);
      saveHandoff();
      if (clock()>=handoff.startedAt+handoffLimit || rejected?.rejectionCode===-2021) return 'exit' as const;
      if (!marks.length && Object.keys(markParents).length) {
        // Absence from an open list does not alone prove cancellation. If a single lookup still
        // shows sufficient active protection, wait for a coherent snapshot before progressing.
        for (const [algoId,clientAlgoId] of Object.entries(markParents)) {
          const report=await request('GET',algoPath,{algoId});
          if (!report || report.clientAlgoId!==clientAlgoId || String(report.algoId)!==algoId) throw Error('原标记价止损身份待核，暂停加仓');
          if (followStopCoverage(position,[report],triggerPrice,'MARK_PRICE').full) throw Error('币安止损清单与单笔回报不一致，暂停加仓');
        }
      }
      const witnesses:Record<string,any>[]=[];
      for (const o of marks) {
        if (!followStopCoverage(position,[o],triggerPrice,'MARK_PRICE').targetOrders || String(o.priceProtect).toLowerCase()==='true') continue;
        const single=await request('GET',algoPath,{algoId:String(o.algoId)});
        if (String(single?.algoId)!==String(o.algoId) || !o.clientAlgoId || single.clientAlgoId!==o.clientAlgoId ||
            single.orderType!=='STOP_MARKET' || String(single.priceProtect).toLowerCase()==='true' || !followStopCoverage(position,[single],triggerPrice,'MARK_PRICE').targetOrders) continue;
        witnesses.push(single);
      }
      if (!followStopCoverage(position,witnesses,triggerPrice,'MARK_PRICE').full || clock()>=handoff.startedAt+handoffLimit) return 'exit' as const;
      await sameRevision();receipts.assertCurrent(witnesses);
      const prior=handoff.attemptId && owned(handoff.attemptId)?.step;
      if (prior && (prior.exchangeRejected || prior.state==='failed' && !prior.sentAt)) delete handoff.attemptId;
      if (!handoff.attemptId && handoff.attempts<backoff.length && clock()>=handoff.nextAttemptAt) {
        handoff.attemptId=randomUUID();
        handoff.nextAttemptAt=clock()+backoff[handoff.attempts++];
        saveHandoff();
      }
      if (handoff.attemptId) {
        // Keep the existing close-all live. A confirmed quantity STOP_MARKET at the
        // formal source is itself sufficient and needs no cancel-then-replace gap.
        const key=handoff.attemptId;
        const item=owned(key);
        if (item && (item.saved.target.revision!==target.revision || Number(item.step.params.triggerPrice)!==triggerPrice)) {
          if (item.step.state==='sent') {await recover(item.step);save(item.saved);}
          if (item.step.state!=='sent') {delete handoff.attemptId;saveHandoff();}
          return 'temporary-mark' as const;
        }
        await execute({id:key,target:item?.saved.target ?? target,action:{kind:'protect',fraction:1,tp:null,sl:triggerPrice}},
          true,workingType,true);
        const fresh=await readOrders();
        const step=owned(key)?.step;
        const live=step && fresh.find(o=>protectionMatches(o,step) && followStopCoverage(position,[o],triggerPrice,workingType).full);
        if (!live) {
          const currentProof=fresh.filter(o=>witnesses.some(w=>String(w.algoId)===String(o.algoId) && w.clientAlgoId===o.clientAlgoId) &&
            o.orderType==='STOP_MARKET' && String(o.priceProtect).toLowerCase()!=='true');
          if (!followStopCoverage(position,currentProof,triggerPrice,'MARK_PRICE').full) throw Error('临时止损覆盖已变化，等待重新核对，暂停加仓');
          await sameRevision();receipts.assertCurrent(currentProof);
        }
        if (live) {
          await sameRevision();receipts.assertCurrent([live]);
          handoff.guards[String(live.algoId)]=String(live.clientAlgoId);
          finishHandoff();onConfirmed?.({at:clock(),algoId:String(live.algoId),clientAlgoId:String(live.clientAlgoId)});
          return 'covered-retain' as const;
        }
      }
      if (clock()>=handoff.startedAt+handoffLimit) return 'exit' as const;
      return 'temporary-mark' as const;
    };
    if (handoff && !handoff.completed && workingType==='CONTRACT_PRICE') return handoffAfterRejection();
    if (handoff?.completed && coverage.full && workingType==='CONTRACT_PRICE') {
      await sameRevision();receipts.assertCurrent(initial);return 'covered-retain' as const;
    }
    const existing=owned(id);
    if(existing && !existing.step.retired &&
        ((existing.step.params.quantity && usdtPositionDecimal(existing.step.params.quantity)!==usdtPositionDecimal(actual.quantity)) ||
          (!existing.step.sentAt && existing.saved.target.revision!==target.revision)))return 'replace' as const;
    if (sizedOnly || await hasManualClosePositionStop() || existing?.step.params.quantity) {
      await execute({ id, target:existing?.saved.target??target, action: { kind: 'protect', fraction: 1, tp: null, sl: triggerPrice } }, true, workingType, true);
      const qtyStep = owned(id)?.step;
      if (qtyStep && !qtyStep.exchangeRejected && qtyStep.state === 'done') {
        const live=(await readOrders()).find(o=>o.algoStatus==='NEW'&&numberId.test(String(o.algoId))&&protectionMatches(o,qtyStep)&&
          o.workingType===workingType && Number(o.triggerPrice)===triggerPrice &&
          (o.closePosition===true || usdtPositionDecimal(String(o.quantity))===usdtPositionDecimal(actual.quantity)));
        if (!live) {
          // An omitted list entry can be a lagging snapshot. Rotate only on a matching terminal receipt.
          const receipt = await request('GET',algoPath,{clientAlgoId:qtyStep.params.clientAlgoId});
          if (protectionMatches(receipt,qtyStep) && ['CANCELED','EXPIRED','FINISHED'].includes(receipt.algoStatus))
            return 'replace' as const;
          return 'pending' as const;
        }
        if (!followStopCoverage(position,[live],triggerPrice,workingType).full) return 'pending' as const;
        await sameRevision();
        receipts.assertCurrent([live]);
        onConfirmed?.({at:clock(),algoId:String(live.algoId),clientAlgoId:String(live.clientAlgoId)});
        if (replacement) {
          for (const key of new Set([...replacement.previous, ...(replacement.bridge ? [replacement.bridge] : [])])) {
            if(key!==id)await retire(key,id);
          }
        }
        return 'covered' as const;
      }
      if (qtyStep?.exchangeRejected) {
        // A still-live previous contract stop can cover a looser post-fill target.
        // Recheck its full coverage before waiting for the existing replacement retry.
        if (replacement && workingType === 'CONTRACT_PRICE' && qtyStep.rejectionCode !== -2021) {
          const older = await inspectFollowStop(actual, triggerPrice, workingType, [qtyStep.params.clientAlgoId]);
          if (older.full && older.revision === target.revision) {
            older.assertCurrent?.();
            return clock() - (qtyStep.sentAt ?? clock()) >= 30_000 ? 'retry-formal' as const : 'pending' as const;
          }
        }
        return handoffAfterRejection(qtyStep);
      }
      return 'pending' as const;
    }
    if (replacement && workingType === 'MARK_PRICE' && Number(position.markPrice) > 0 && Number(position.markPrice) <= triggerPrice)
      return 'exit' as const;
    if (replacement) {
      const newStop = owned(id);
      const bridgeId = replacement.bridge;
      const previousIds = [...new Set(replacement.previous)].filter(key => key !== id && key !== bridgeId);
      const oldFull = previousIds.filter(key => {
        const step = owned(key)?.step;
        return step && !step.retired && !step.exchangeRejected && step.params.closePosition === 'true';
      });
      // A failed replacement is not evidence that its predecessor stopped protecting the position.
      const afterRejection = async (step: Step, retry: 'retry-bridge' | 'retry-formal') => {
        if (workingType==='CONTRACT_PRICE' && Object.keys(markParents).length) return handoffAfterRejection(step);
        if (step.rejectionCode === -2021) return 'exit' as const;
        for (const key of [...previousIds, ...(bridgeId ? [bridgeId] : [])]) {
          const item = owned(key);
          if (!item || item.step.retired || item.step.exchangeRejected || !item.step.sentAt) continue;
          if (await activeProof(key, false)) {
            return clock() - (step.sentAt ?? 0) >= 30_000 ? retry : 'pending' as const;
          }
          const report = await request('GET',algoPath,{clientAlgoId:item.step.params.clientAlgoId});
          if (!protectionMatches(report,item.step)) return 'pending' as const;
          if (report.algoStatus === 'NEW' && report.closePosition !== true &&
              usdtPositionDecimal(String(report.quantity)) !== usdtPositionDecimal(actual.quantity)) continue;
          if (!['CANCELED','EXPIRED','REJECTED','FINISHED'].includes(report.algoStatus)) return 'pending' as const;
        }
        if (await covered()) return clock() - (step.sentAt ?? 0) >= 30_000 ? retry : 'pending' as const;
        return 'exit' as const;
      };
      let useBridge = !!bridgeId && !(newStop && await activeProof(id, true));
      if (useBridge && bridgeId && !owned(bridgeId)) {
        const market = await readMarket(target.symbol);
        if (!market) throw Error('币安余仓数量规格待确认');
        // If one quantity order cannot cover this position, keep the old stop for the close-all attempt.
        try { quantityFor(actual.quantity, 1, market); } catch { useBridge = false; }
      }
      if (bridgeId && useBridge) {
        let bridge = owned(bridgeId);
        if (bridge && usdtPositionDecimal(bridge.step.params.quantity ?? '0') !== usdtPositionDecimal(actual.quantity)) return 'replace' as const;
        await execute({id:bridgeId, target:bridge?.saved.target ?? target,
          action:{kind:'protect', fraction:1,tp:null,sl:triggerPrice}}, true, workingType, true);
        bridge = owned(bridgeId);
        if (bridge?.step.exchangeRejected) return afterRejection(bridge.step, 'retry-bridge');
        if (bridge?.step.retired || bridge?.step.state === 'failed' && !bridge.step.sentAt) return 'replace' as const;
        if (!await activeProof(bridgeId, true)) {
          if (bridge?.step.sentAt) {
            const report = await request('GET',algoPath,{clientAlgoId:bridge.step.params.clientAlgoId});
            if (protectionMatches(report,bridge.step) && ['CANCELED','EXPIRED','FINISHED'].includes(report.algoStatus)) return 'replace' as const;
          }
          return 'pending' as const;
        }
        // Only remove our conflicting close-all stops. The quantity stop remains on Binance across restarts.
        for (const key of oldFull) await retire(key, bridgeId);
      }
      if (await confirmFollowStop(id,newStop?.saved.target ?? target,triggerPrice,workingType,onConfirmed,sameRevision)) {
        const obsolete = new Set(replacement.previous);
        if (replacement.bridge) obsolete.add(replacement.bridge);
        obsolete.delete(id);
        for (const key of obsolete) await retire(key, id);
        return 'covered' as const;
      }
      const failed = owned(id)?.step;
      if (failed?.exchangeRejected) return afterRejection(failed, 'retry-formal');
    } else if (!exact && await covered()) return 'covered' as const;
    if (workingType === 'MARK_PRICE' && Number(position.markPrice) > 0 && Number(position.markPrice) <= triggerPrice) return 'exit' as const;
    const stored = store.getPositionControl<Stored>(id);
    const original = stored?.target ?? target;
    if (original.campaignId !== targetId) throw Error('保护单与实盘首仓不一致');
    if (!replacement && await confirmFollowStop(id, original, triggerPrice, workingType,onConfirmed,sameRevision)) return 'covered' as const;
    if (!replacement && !exact && await covered()) return 'covered' as const;
    const step = store.getPositionControl<Stored>(id)?.steps[0];
    if (step?.exchangeRejected) return handoffAfterRejection(step);
    if (step?.state === 'done') {
      const report = await request('GET', algoPath, {clientAlgoId:step.params.clientAlgoId});
      if (protectionMatches(report, step) && ['CANCELED','EXPIRED','FINISHED'].includes(report.algoStatus)) return 'replace' as const;
      if (protectionMatches(report, step) && report.algoStatus === 'REJECTED') return 'exit' as const;
    }
    if (step?.state === 'failed' && !step.sentAt) return 'replace' as const;
    return 'pending' as const;
  }

  async function inspectFollowStop(actual:UsdtLiveCampaign,price:number,source:string,excluded:readonly string[]=[],qualifies?:(order:Record<string,any>)=>boolean):
    Promise<ReturnType<typeof followStopCoverage> & {revision:string;assertCurrent?:()=>void}> {
    const included=(o:Record<string,any>)=>!excluded.includes(o.clientAlgoId) && (!qualifies || qualifies(o));
    let baseline:UsdtMirrorPosition|undefined;
    const checkLatest=receipts.observations.begin(actual,{
      orders(raw) {
        if (!Array.isArray(raw)) throw Error('币安止损清单待核，暂停加仓');
        const rows=raw.filter(o=>matchingLegOrder(o,actual) && included(o));
        receipts.assertCurrent(rows);
        const coverage=followStopCoverage(actual,rows,price,source);
        if (!coverage.full) throw Error(coverage.text+'，暂停加仓');
      },
      risk(raw) {
        if (!Array.isArray(raw)) throw Error('币安最新余仓待核，暂停加仓');
        const leg=decodePositions(raw.filter(p=>p?.symbol===actual.symbol && p.positionSide===actual.positionSide))
          .find(p=>matchingLeg(p,actual));
        if (!leg || usdtPositionDecimal(leg.quantity)!==usdtPositionDecimal(actual.quantity) ||
            baseline && usdtMirrorRevision(leg)!==usdtMirrorRevision(baseline))
          throw Error('币安余仓修订已变化，暂停加仓');
        baseline=leg;
      },
      position(leg) {
        // The panel can supply a cached position. Only contemporaneous or newer revisions supersede our risk read.
        if (baseline && leg.updatedAt>=baseline.updatedAt && usdtMirrorRevision(leg)!==usdtMirrorRevision(baseline))
          throw Error('币安详情中的持仓修订已变化，暂停加仓');
      },
    });
    const current=async()=>(await risk(actual.symbol)).find(p=>matchingLeg(p,actual));
    const before=await current();
    if(!before || usdtPositionDecimal(before.quantity)!==usdtPositionDecimal(actual.quantity))throw Error('币安余仓与成交待对齐，暂停加仓');
    const riskStamp=latest.get(riskKey(actual));
    const raw=await stopOrders(actual);
    if(!Array.isArray(raw))throw Error('币安止损委托待核，暂停加仓');
    const summary=followStopCoverage(before,raw.filter(included),price,source);
    const after=await current();
    if(!after || usdtMirrorRevision(before)!==usdtMirrorRevision(after))throw Error('币安余仓已变化，止损覆盖待重新核实，暂停加仓');
    // A terminal receipt can arrive while the final risk read or the request signature is pending.
    const currentOrders = raw.filter(o => included(o) && o.positionSide===actual.positionSide &&
      o.side===closingSide(actual) && ['STOP','STOP_MARKET'].includes(o.orderType));
    const assertCurrent = () => {
      if (riskStamp!==latest.get(riskKey(actual))) throw Error('币安余仓修订已变化，暂停加仓');
      receipts.assertCurrent(currentOrders);
      checkLatest();
    };
    receipts.assertCurrent(currentOrders);
    if (summary.full) assertCurrent();
    return {...summary,revision:usdtMirrorRevision(after),assertCurrent};
  }

  const protectionIds = (symbol: string, campaignId: string) => store.pendingPositionControls<Stored>().flatMap(row =>
    row.target.symbol === symbol && row.target.campaignId === campaignId ?
    row.steps.filter(step => isTrackedProtection(step) && step.state === 'done')
      .map(step => step.params.clientAlgoId) : []);
  async function entryGuard(symbol: string, positionSide: 'BOTH' | 'LONG', guard: UsdtEntryGuard, operation: 'place' | 'verify' | 'cancel' | 'inspect', beforeCancel?:()=>void): Promise<void | {id:string;exchangeId:string;quantity:string}> {
    const identity = {clientAlgoId:guard.id};
    if (operation === 'place') {
      try {
        const ack = await request('POST', algoPath, {symbol, positionSide, side:'SELL', algoType:'CONDITIONAL', type:guard.type,
          triggerPrice:guard.price, workingType:guard.workingType ?? 'MARK_PRICE', ...(guard.quantity ? {quantity:guard.quantity, ...(positionSide === 'BOTH' ? {reduceOnly:'true'} : {})} : {closePosition:'true'}), ...identity});
        if (ack?.clientAlgoId === guard.id && ack.symbol === symbol && numberId.test(String(ack.algoId))) guard.exchangeId = String(ack.algoId);
      } catch (error) {
        if (definitelyRejected(error)) { guard.state = 'retired'; throw error; }
        // A lost acknowledgement can still have created this exact stop. Only read from here.
      }
    }
    const lookup = () => request('GET', algoPath, guard.exchangeId ? {algoId:guard.exchangeId} : identity);
    let report;
    try { report = await lookup(); }
    catch (error) {
      if (!(error instanceof UsdtApiError && error.code === -2013)) throw error;
      const active = await request('GET', openAlgoPath, {symbol});
      report = Array.isArray(active) && active.find(row => row.clientAlgoId === guard.id);
      if (!report) {
        await new Promise(resolve => setTimeout(resolve, 300));
        report = await request('GET', algoPath, identity);
      }
    }
    if (!report || report.clientAlgoId !== guard.id || report.symbol !== symbol || report.positionSide !== positionSide ||
        (guard.exchangeId !== undefined && String(report.algoId) !== guard.exchangeId) ||
        report.side !== 'SELL' || report.orderType !== guard.type || (guard.quantity
          ? report.closePosition === true || Number(report.quantity) !== Number(guard.quantity) || (positionSide === 'BOTH' && report.reduceOnly !== true)
          : report.closePosition !== true) ||
        report.workingType !== (guard.workingType ?? 'MARK_PRICE') || Number(report.triggerPrice) !== Number(guard.price) || !numberId.test(String(report.algoId)))
      throw Error('币安预挂保护单身份或参数待确认');
    guard.exchangeId = String(report.algoId);
    if (operation === 'inspect' || operation === 'cancel' && guard.increase && report.algoStatus !== 'NEW') {
      if (report.algoStatus === 'NEW') return;
      if (['CANCELED','EXPIRED','REJECTED'].includes(report.algoStatus) && !Number(report.actualOrderId)) {
        guard.state = 'retired';
        if (report.algoStatus === 'REJECTED') throw Error('币安拒绝了已受理的保护单');
        return;
      }
      if (!numberId.test(String(report.actualOrderId)) || String(report.actualOrderId) === '0') throw Error('条件单触发后等待币安子委托');
      const child = await request('GET',orderPath,{symbol,orderId:String(report.actualOrderId)});
      if (child.symbol !== symbol || child.side !== 'SELL' || child.positionSide !== positionSide ||
          String(child.orderId) !== String(report.actualOrderId) || !child.clientOrderId) throw Error('条件单成交子委托身份待核对');
      return {id:String(child.clientOrderId), exchangeId:String(child.orderId),quantity:String(child.origQty)};
    }
    if (operation === 'cancel') {
      if (['CANCELED','EXPIRED','REJECTED','FINISHED'].includes(report.algoStatus)) return;
      if (report.algoStatus !== 'NEW') throw Error('预挂保护单正在触发，等待币安终态');
      beforeCancel?.();
      const canceled = await request('DELETE', algoPath, identity,...(beforeCancel ? [beforeCancel] as const : []));
      if (canceled?.clientAlgoId !== guard.id || String(canceled.code) !== '200') throw Error('预挂保护单撤销待确认');
      if (canceled.algoId!=null && String(canceled.algoId)!==String(report.algoId)) throw Error('预挂保护单撤销回报身份不符');
      receipts.remember({symbol,algoId:String(report.algoId),clientAlgoId:guard.id,status:'CANCELED'});
    } else if (report.algoStatus !== 'NEW') throw Error('预挂保护单已失效，取消本次买入');
  }
  return { checkHandoffExit, inspectFollowStop, entryGuard, execute, confirmFollowStop, guardFollowPosition, cleanup, beforeOpening, readDetails, protectionIds, hasPending: () => store.pendingPositionControls<Stored>().length > 0 };
}
