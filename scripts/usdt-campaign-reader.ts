import type { UsdtCampaignBatch, UsdtCampaignFill, UsdtLiveCampaign } from '../src/lib/fish/usdtLiveCampaign.ts';
import { usdtLiveCampaignId } from '../src/lib/fish/usdtLiveCampaign.ts';
import { venueExitSource } from '../src/lib/fish/usdtSellReason.ts';
import type { UsdtMirrorPosition, UsdtMirrorSide } from '../src/lib/fish/usdtPositionMirror.ts';
import { createFundingRevisionCheck, decodePositions, positionTradeCaughtUp } from './usdt-position-reader.ts';

type Read = (method: 'GET', path: string, params?: Record<string, string>) => Promise<unknown>;
const DAY = 86_400_000;
const WINDOW = 7 * DAY;
const LIMIT = 1000;
const symbolPattern = /^[A-Z0-9_]{3,32}$/;
const decimal = /^-?\d{1,30}(?:\.\d{1,18})?$/;
const idPattern = /^\d{1,25}$/;

function units(raw: string) {
  if (!decimal.test(raw)) throw Error('币安成交数量无效');
  const [whole, fraction = ''] = raw.replace(/^-/, '').split('.');
  return BigInt(whole + fraction.padEnd(18, '0')) * (raw.startsWith('-') ? -1n : 1n);
}
function quantity(value: bigint) {
  const n = (value < 0n ? -value : value).toString().padStart(19, '0');
  const fraction = n.slice(-18).replace(/0+$/, '');
  return n.slice(0, -18) + (fraction ? '.' + fraction : '');
}
function money(raw: unknown) {
  if (typeof raw !== 'string' || !decimal.test(raw)) throw Error('币安成交金额无效');
  return Number(raw);
}
export type UsdtActualTrade = Omit<UsdtCampaignFill, 'action' | 'positionQuantity'> & { positionSide: UsdtMirrorSide; asset: string };

function readTrade(raw: unknown, symbol: string, start: number, end: number): UsdtActualTrade {
  const row = raw as Record<string, unknown>;
  if (!row || row.symbol !== symbol || (row.positionSide !== 'BOTH' && row.positionSide !== 'LONG' && row.positionSide !== 'SHORT')
    || (row.side !== 'BUY' && row.side !== 'SELL') || typeof row.time !== 'number' || !Number.isSafeInteger(row.time)
    || row.time < start || row.time > end || !idPattern.test(String(row.id)) || !idPattern.test(String(row.orderId))
    || typeof row.qty !== 'string' || units(row.qty) <= 0n || typeof row.price !== 'string' || money(row.price) <= 0
    || typeof row.commissionAsset !== 'string' || !symbolPattern.test(row.commissionAsset)) throw Error('币安逐笔成交格式有误');
  const asset = typeof row.marginAsset === 'string' && symbolPattern.test(row.marginAsset) ? row.marginAsset
    : symbol.split('_')[0].endsWith('USDC') ? 'USDC' : 'USDT';
  return { id: String(row.id), orderId: String(row.orderId), at: row.time, quantity: row.qty, price: row.price, side: row.side,
    positionSide: row.positionSide, asset, realized: money(row.realizedPnl), commission: money(row.commission), commissionAsset: row.commissionAsset };
}
const compareId = (a: string, b: string) => BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0;
const delta = (row: UsdtActualTrade) => units(row.quantity) * (row.side === 'BUY' ? 1n : -1n);

function startingBalances(positions: readonly UsdtMirrorPosition[], trades: readonly UsdtActualTrade[]) {
  const balances = new Map<UsdtMirrorSide, bigint>();
  for (const pos of positions) balances.set(pos.positionSide, units(pos.quantity) * (pos.direction === 'short' ? -1n : 1n));
  for (const trade of trades) balances.set(trade.positionSide, (balances.get(trade.positionSide) ?? 0n) - delta(trade));
  return balances;
}

// Position snapshots anchor the balances. Trade IDs break ties when fills share a millisecond.
export function reconstructUsdtCampaigns(symbol: string, positions: readonly UsdtMirrorPosition[], trades: readonly UsdtActualTrade[]) {
  const rows = [...new Map(trades.map(trade => [trade.id, trade])).values()].sort((a, b) => a.at - b.at || compareId(a.id, b.id));
  const balances = startingBalances(positions, rows);
  const open = new Map<UsdtMirrorSide, UsdtLiveCampaign>();
  const campaigns: UsdtLiveCampaign[] = [];
  for (const trade of rows) {
    const { positionSide, asset, ...raw } = trade;
    const before = balances.get(positionSide) ?? 0n;
    const after = before + delta(trade);
    if ((positionSide === 'LONG' && (before < 0n || after < 0n)) || (positionSide === 'SHORT' && (before > 0n || after > 0n)))
      throw Error('币安成交与持仓方向暂未对齐');
    balances.set(positionSide, after);
    const flipped = before !== 0n && after !== 0n && (before < 0n) !== (after < 0n);
    const campaign = open.get(positionSide);
    const closed = before !== 0n && (flipped || after === 0n);
    const closeFee = flipped ? raw.commission * (Number(quantity(before)) / Number(raw.quantity)) : raw.commission;
    if (campaign) {
      const increases = (before < 0n) === (delta(trade) < 0n);
      const action = increases ? (raw.orderId === campaign.fills[0].orderId ? 'open' : 'add') : 'reduce';
      campaign.fills.push({ ...raw, action,
        positionQuantity: flipped ? quantity(before) : raw.quantity,
        commission: closeFee });
      campaign.quantity = closed ? '0' : quantity(after);
      if (closed) {
        campaign.closedAt = raw.at;
        open.delete(positionSide);
      }
    }
    if (before === 0n || flipped) {
      const initial: UsdtLiveCampaign = { symbol, asset, positionSide, direction: after > 0n ? 'long' : 'short',
        quantity: quantity(after), openedAt: raw.at, fills: [{ ...raw, action: 'open', positionQuantity: quantity(after),
          ...(flipped ? { realized: 0, commission: raw.commission - closeFee } : {}) }] };
      campaigns.push(initial);
      open.set(positionSide, initial);
    }
  }
  return campaigns;
}

type ArchiveOrder = { symbol: string; orderId: string | number; clientOrderId: string; positionSide: string;
  side: string; origType?: string; type: string; executedQty: string };
export type ControlOrderStep = { method: string; state?: string; exchangeRejected?: boolean;
  params: Record<string, string>; origin?: 'automatic'|'manual' };

export function createUsdtCampaignReader(read: Read, clock = Date.now,
  controlSteps?: (campaignId: string) => ControlOrderStep[]) {
  const fundingRevision = createFundingRevisionCheck(read);
  let running: Promise<UsdtCampaignBatch> | undefined;
  let cached: { key: string; data: UsdtCampaignBatch } | undefined;
  async function scan(since: number, known: ReadonlyMap<string, ReadonlySet<number>>, target?: string, lossAudit:boolean|'cooldown'=false): Promise<UsdtCampaignBatch> {
    const params = target ? { symbol: target } : undefined;
    const positions = decodePositions(await read('GET', '/fapi/v3/positionRisk', params));
    const observedAt = clock();
    const earliest = Math.max(1, observedAt - 89 * DAY);
    const start = Math.max(earliest, Math.min(since, observedAt));
    const groups = new Map<string, UsdtMirrorPosition[]>();
    for (const position of positions) groups.set(position.symbol, [...(groups.get(position.symbol) ?? []), position]);
    let budget = 140;
    let incomplete = since < earliest;
    const windows = async (path: string, from: number, through: number, params?: Record<string, string>): Promise<unknown[]> => {
      if (from > through) return [];
      if (through - from >= WINDOW) {
        const cutoff = from + WINDOW - 1;
        return [...await windows(path, from, cutoff, params), ...await windows(path, cutoff + 1, through, params)];
      }
      if (--budget < 0) throw Error('本轮成交过多，战役同步稍后重试');
      const rows = await read('GET', path, { ...params, startTime: String(from), endTime: String(through), limit: String(LIMIT) });
      if (!Array.isArray(rows)) throw Error('币安返回的订单或成交不可识别');
      if (rows.length < LIMIT) return rows;
      if (from === through) throw Error('同一毫秒内的币安成交过多');
      const middle = Math.floor((from + through) / 2);
      return [...await windows(path, from, middle, params), ...await windows(path, middle + 1, through, params)];
    };
    const orders = target ? [] : await windows('/fapi/v1/allOrders', start, observedAt);
    const venueOrders = new Map<string, ArchiveOrder>();
    const symbols = new Set([...groups.keys(), ...known.keys()]);
    if(lossAudit && target)symbols.add(target);
    for (const order of orders) {
      const item = order as { symbol?: string; executedQty?: string };
      if (item.symbol && symbolPattern.test(item.symbol) && item.executedQty && units(item.executedQty) > 0n) symbols.add(item.symbol);
      const venue = order as ArchiveOrder;
      if (venue.clientOrderId && idPattern.test(String(venue.orderId)) && item.executedQty && units(item.executedQty) > 0n)
        venueOrders.set(venue.symbol + ':' + venue.orderId, venue);
    }
    const campaigns: UsdtLiveCampaign[] = [];
    const scanSymbol = async (symbol: string) => {
      const current = groups.get(symbol) ?? [];
      const openingTimes = known.get(symbol);
      let from = Math.max(earliest, Math.min(start, ...(openingTimes ?? [])));
      const recent = (a: number, b: number) => windows('/fapi/v1/userTrades', a, b, { symbol })
        .then(rows => rows.map(row => readTrade(row, symbol, a, b)));
      let trades = await recent(from, observedAt);
      const unique = () => {
        const seen=new Map<string,UsdtActualTrade>();
        for(const t of trades){
          const prior=seen.get(t.id);
          if(lossAudit && prior && JSON.stringify(prior)!==JSON.stringify(t))throw Error('同一逐笔成交回报不一致');
          seen.set(t.id,t);
        }
        return [...seen.values()];
      };
      const before = () => [...startingBalances(current, unique()).values()].some(value => value !== 0n);
      while (from > earliest && before()) {
        const prior = Math.max(earliest, from - WINDOW);
        trades = [...await recent(prior, from - 1), ...trades];
        from = prior;
      }
      if (before()) incomplete = true;
      const initial = startingBalances(current, unique());
      for (const pos of current) {
        if (pos.updatedAt < from) continue;
        const fills = trades.filter(trade => trade.positionSide === pos.positionSide);
        if (fills.some(trade => positionTradeCaughtUp(trade.at, pos.updatedAt))) continue;
        if (!fills.length || initial.get(pos.positionSide) !== 0n || !await fundingRevision(pos))
          throw Error('币安最新成交还未返回，正在重新核对');
      }
      for (const row of reconstructUsdtCampaigns(symbol, current, unique())) {
        if (row.closedAt && row.closedAt < start && !openingTimes?.has(row.openedAt)) continue;
        // Only the journal scan has allOrders. Identity checks in the trading path take no extra reads.
        if (venueOrders.size) {
          let steps: ControlOrderStep[] | undefined;
          const checked = new Set<string>();
          for (const fill of row.fills) {
            if (fill.action !== 'reduce' || checked.has(fill.orderId)) continue;
            checked.add(fill.orderId);
            const order = venueOrders.get(symbol + ':' + fill.orderId);
            if (!order || order.side !== fill.side || order.positionSide !== row.positionSide) continue;
            let source = venueExitSource(order.clientOrderId, order.origType ?? order.type);
            if (!source && order.clientOrderId.startsWith('veil-') && controlSteps) {
              steps ??= controlSteps(usdtLiveCampaignId(row));
              const params = steps.find(step => step.method === 'POST' && !step.exchangeRejected &&
                step.params.symbol === symbol && step.params.side === fill.side && step.params.positionSide === row.positionSide &&
                (step.params.clientAlgoId === order.clientOrderId || step.params.newClientOrderId === order.clientOrderId))?.params;
              if (params) source = venueExitSource('', params.type) ??
                (params.newClientOrderId && ['LIMIT','MARKET'].includes(params.type) ? 'manual' : undefined);
            }
            if (source) (row.venueExitByOrder ??= {})[fill.orderId] = source;
          }
        }
        campaigns.push(row);
      }
    };
    const queue = [...symbols];
    for (let i = 0; i < queue.length; i += 3) await Promise.all(queue.slice(i, i + 3).map(scanSymbol));
    // 资金费与强平清算费只在资金流水里，不在成交里。只读，不影响交易；只在账户战役同步里读取。
    if(lossAudit && target && campaigns.some(c=>c.closedAt)){
      const oldest=Math.min(...campaigns.map(c=>c.openedAt));
      const ordinary=await windows('/fapi/v1/allOrders',oldest,observedAt,{symbol:target}) as ArchiveOrder[];
      const parents=await windows('/fapi/v1/allAlgoOrders',oldest,observedAt,{symbol:target}) as {symbol:string;side:string;positionSide:string;actualOrderId:string;clientAlgoId:string;algoId?:string;orderType?:string;type?:string}[];
      for(const c of campaigns){
        if(!c.closedAt)continue;
        c.lossOrigins={};
        const steps=controlSteps?.(usdtLiveCampaignId(c))??[];
        for(const f of c.fills.filter(f=>f.action==='reduce')){
          const order=ordinary.find(o=>String(o.orderId)===f.orderId && o.symbol===target && o.side===f.side && o.positionSide===c.positionSide);
          if(!order)continue;
          const parent=parents.find(o=>String(o.actualOrderId)===f.orderId && o.symbol===target && o.side===f.side && o.positionSide===c.positionSide);
          const id=parent?.clientAlgoId || order.clientOrderId;
          const step=steps.find(s=>s.method==='POST' && !s.exchangeRejected && s.params.symbol===target &&
            s.params.side===f.side && s.params.positionSide===c.positionSide && (s.params.clientAlgoId===id || s.params.newClientOrderId===id));
          if(lossAudit==='cooldown'){
            const source=venueExitSource(id??'',parent?.orderType??parent?.type??order.origType??order.type??'');
            if(source)(c.venueExitByOrder??={})[f.orderId]=source;
          }
          if(id)c.lossOrigins[f.orderId]={client:id,parentId:parent?.algoId?String(parent.algoId):undefined,origin:step?.origin ?? (/^(ios|android|web)_/i.test(id)?'manual':undefined)};
        }
      }
    }
    if ((!target || lossAudit===true && campaigns.some(c=>c.closedAt)) && campaigns.length) {
      const opened = Math.min(...campaigns.map(row => row.openedAt));
      for (const type of ['FUNDING_FEE', 'INSURANCE_CLEAR'] as const) {
        const rows = await windows('/fapi/v1/income', Math.max(earliest, opened), observedAt, { incomeType: type, ...(target?{symbol:target}:{}) });
        const seenIncome=new Map<string,string>();
        for (const raw of rows) {
          const row = raw as { tranId?:unknown; symbol?: unknown; incomeType?: unknown; income?: unknown; asset?: unknown; time?: unknown };
          if (row.incomeType !== type || typeof row.symbol !== 'string' || typeof row.income !== 'string' || !decimal.test(row.income) ||
              !Number.isSafeInteger(row.time)) { if(lossAudit)throw Error('资金流水格式待核对'); continue; }
          if(lossAudit){
            const id=String(row.tranId??'');
            if(!idPattern.test(id))throw Error('资金流水编号待核对');
            const fingerprint=JSON.stringify([row.symbol,row.time,row.asset,row.income]);
            const prev=seenIncome.get(id);if(prev===fingerprint)continue;
            if(prev!==undefined)throw Error('同一资金流水回报不一致');
            seenIncome.set(id,fingerprint);
          }
          const at = row.time as number;
          const owners = campaigns.filter(c => c.symbol === row.symbol && c.asset === row.asset && c.openedAt <= at && at <= (c.closedAt ?? observedAt));
          // 双向持仓同时有多空两笔战役时，流水无法分到某一笔：不猜。
          if (lossAudit) for (const campaign of owners) {
            (campaign.lossIncome ??= []).push({id:String(row.tranId), at, amount:String(row.income), kind:type,
              ...(owners.length > 1 ? {ambiguous:true as const} : {})});
          }
          if (owners.length !== 1) continue;
          const income = owners[0].venueIncome ??= { funding: 0, liquidationFee: 0 };
          if (type === 'FUNDING_FEE') income.funding += Number(row.income); else income.liquidationFee += Number(row.income);
        }
      }
    }
    const current = decodePositions(await read('GET', '/fapi/v3/positionRisk', params));
    const anchor = (rows: UsdtMirrorPosition[]) => JSON.stringify(rows.map(p => [p.symbol, p.positionSide, p.direction, p.quantity, p.entryPrice, p.updatedAt]));
    if (anchor(positions) !== anchor(current)) throw Error('币安仓位刚发生变化，正在重新核对成交');
    return { observedAt, campaigns, ...(incomplete ? { incomplete } : {}) };
  }
  const readBatch = (since: unknown, open: unknown, target?: string, lossAudit:boolean|'cooldown'=false): Promise<UsdtCampaignBatch> => {
    if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 1 || since > clock() + 60_000 ||
      !Array.isArray(open) || open.length > 200) throw Error('币安战役同步请求无效');
    const known = new Map<string, Set<number>>();
    for (const anchor of open) {
      if (typeof anchor?.symbol !== 'string' || !symbolPattern.test(anchor.symbol) || !Number.isSafeInteger(anchor.openedAt)
        || anchor.openedAt < 1 || anchor.openedAt > clock() + 60_000) throw Error('币安战役开仓时间无效');
      const openingTimes = known.get(anchor.symbol) ?? new Set<number>();
      openingTimes.add(anchor.openedAt);
      known.set(anchor.symbol, openingTimes);
    }
    // Execution identity checks need a fresh snapshot and must not queue behind an account archive read.
    if (target) return scan(since, known, target,lossAudit);
    const key = JSON.stringify([since, target, [...known].map(([symbol, openingTimes]) => [symbol, [...openingTimes]])]);
    if (cached?.key === key && clock() - cached.data.observedAt < 4000) return Promise.resolve(cached.data);
    if (running) return running.then(() => readBatch(since, open, target), () => readBatch(since, open, target));
    running = scan(since, known, target).then(data => { cached = { key, data }; return data; }).finally(() => { running = undefined; });
    return running;
  };
  return readBatch;
}
