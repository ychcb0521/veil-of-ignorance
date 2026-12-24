import { usdtStopReceipts } from './usdt-stop-receipts.ts';
import { PAPER_EXIT_FOLLOW, PAPER_LIVE_CONSISTENCY, paperFollowId } from '../src/lib/fish/paperLiveConsistency.ts';
import { MANUAL_EXCHANGE_STOP_PRIORITY_VERSION } from '../src/lib/fish/usdtManualExchangeOrders.ts';
import { createSimulatedExitAudit } from './simulated-exit-audit';
import { auditSimulatedPosition } from '../src/lib/fish/simulatedExitAudit';
import { createNativeExitAudit } from './usdt-exit-audit.ts';
import { evaluateNativeExit, isAuditWorker, runAuditWorker } from './usdt-exit-audit-worker.ts';
import { changeOpenOrder, createOpenOrderReader } from './usdt-open-orders.ts';
import { createUsdtPositionReader } from './usdt-position-reader.ts';
import { loadUsdtCredentials, readUsdtConfig, usdtRuntime, lockUsdtDirectory } from './usdt-executor-context.ts';
import { createUsdtHandoffService } from './usdt-handoff-service.ts';
import { createUsdtCampaignReader } from './usdt-campaign-reader.ts';
import { findUsdtCampaignFollow, usdtLiveCampaignId } from '../src/lib/fish/usdtLiveCampaign.ts';
import { USDT_FOLLOW_MONITOR_BASIS } from '../src/lib/fish/usdtFollowMonitorBasis.ts';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { mkdirSync, openSync, closeSync, unlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { createUsdtExchange, createUsdtRequest } from './usdt-exchange.ts';
import { openUsdtFollowStore } from './usdt-follow-store.ts';
import {createInstantCooldown} from './usdt-instant-cooldown.ts';
import {createLossService} from './usdt-loss-pause.ts';
import { createUsdtFollower } from './usdt-follow-engine.ts';
import { createExecutorWatchdog, validWatchdogConfig, WATCHDOG_BEAT_MS, type WatchdogConfig } from './usdt-watchdog.ts';
import { createExitTakeover } from './usdt-exit-takeover.ts';
import { createAccountBreaker, type AccountBreakerConfig, type AccountBreakerState } from './usdt-account-breaker.ts';
import { BUILD_STAMP } from './usdt-executor-build.ts';
import type { UsdtFollowCampaign } from '../src/lib/fish/usdtFollow.ts';
import { binanceManualId, type BinanceManualAnchor, type BinanceManualDecision } from '../src/lib/fish/binanceManualMonitor.ts';
import type { InstantMonitorSettings } from '../src/lib/fish/instantMonitorSettings.ts';
import { wantsEventMirror, wantsFeeMirror } from '../src/lib/fish/usdtLiveCompatibility.ts';
import type { QualityResult } from '../src/lib/fish/quality.ts';
import { matchesManualAnchor } from './usdt-managed-execution.ts';
import { createUsdtPositionControls } from './usdt-position-controls.ts';
import { createUsdtOrderDesk } from './usdt-order-desk.ts';
import type { UsdtRequest } from './usdt-exchange.ts';
import { USDT_EXECUTION_PATH, USDT_EXECUTION_SAFETY, validUsdtLiveEntry } from '../src/lib/fish/usdtLiveEntry.ts';
import { ENTRY_PCT_FALLBACK } from '../src/lib/fish/usdtEntryStopFallback.ts';

const origin = 'https://veil-of-ignorance-ten.vercel.app';
/**
 * 正式站的全部入口。2026-12-06 起正式站多了自定义域名 www.veilofignorance.tech
 * （apex 会 308 跳到 www，不会自己发请求）。只放行这几个精确来源，仍须配对码。
 */
export const USDT_FOLLOW_ORIGINS: readonly string[] = [origin, 'https://www.veilofignorance.tech'];
const dashPort = 47321;
const bodyLimit = 8_000_000;

function parseCampaigns(value: unknown, now: number): UsdtFollowCampaign[] {
  if (!Array.isArray(value) || value.length > 250) throw Error('消化吸收请求格式无效');
  const campaigns = new Set<string>();
  const safeTime = (at: number) => Number.isSafeInteger(at) && at > 0 && at <= now + 10_000;
  const validPositive = (n: number) => Number.isFinite(n) && n > 0;
  for (const row of value) {
    if (!row || !/^fish-instant-[\w-]{3,80}$/.test(row.id ?? '') || campaigns.has(row.id)
      || typeof row.source?.symbol !== 'string' || !/^[A-Za-z0-9_/.:-]{1,35}$/.test(row.source.symbol)
      || (row.source.exchange != null && typeof row.source.exchange !== 'string')
      || (row.source.market != null && typeof row.source.market !== 'string')
      || !safeTime(row.admittedAt) || !validPositive(row.notional) || !Number.isInteger(row.leverage) || row.leverage < 1 || row.leverage > 125
      || row.liveEntry !== undefined && !validUsdtLiveEntry(row)
      || !Array.isArray(row.actions) || row.actions.length < 1 || row.actions.length > 250
      || row.actions[0]?.id !== 'open' || row.actions[0].action !== 'open') throw Error('消化吸收战役格式无效');
    if (row.liveEntry?.confirmedAt !== undefined && row.actions[0].at !== row.liveEntry.confirmedAt)
      throw Error('实盘首仓动作与首次入选确认时间不一致');
    const ids = new Set<string>();
    for (const [index, action] of row.actions.entries()) {
      if (!action || ids.has(action.id) || !safeTime(action.at) || (index > 0 && row.actions[index - 1].at > action.at)) throw Error('消化吸收动作顺序无效');
      const actionValid = action.action === 'open' ? index === 0 && action.id === 'open'
        : action.action === 'close' ? /^(close|mirror|manual-[1-9]\d*)$/.test(action.id)
        : action.action === 'add' ? validPositive(action.notional) && (action.impulseFreshUntil===undefined
          ? /^add-[1-9]\d*$/.test(action.id)
          : row.requiresGuardPlus===true && /^add-impulse-[a-f0-9]{32}$/.test(action.id) &&
            action.at%300_000===0 && action.impulseFreshUntil===action.at+300_000)
        : action.action === 'mirror' ? action.id === 'mirror' && validPositive(action.fraction) && action.fraction < 1
        : action.action === 'support-reduction' ? /^support-[1-9]\d*$/.test(action.id) && validPositive(action.fraction) && action.fraction < 1
        : action.action === 'manual-reduction' && /^manual-[1-9]\d*$/.test(action.id) && validPositive(action.fraction) && action.fraction < 1;
      if (!actionValid) throw Error('消化吸收动作参数无效');
      ids.add(action.id);
    }
    campaigns.add(row.id);
  }
  return value as UsdtFollowCampaign[];
}

async function jsonBody(req: IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > bodyLimit) throw Error('消化吸收请求超过大小限制');
    chunks.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw Error('消化吸收请求格式无效');
  return request;
}

const digest = (value: string) => createHash('sha256').update(value).digest();
const json = (res: ServerResponse, status: number, data: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

function manualAnchor(value: BinanceManualAnchor, now: number) {
  if (!value || !/^[A-Z0-9]{1,24}USDT$/.test(value.symbol) ||
    (value.positionSide !== 'LONG' && value.positionSide !== 'BOTH') ||
    !Number.isSafeInteger(value.openedAt) || value.openedAt <= 0 || value.openedAt > now + 1000 ||
    typeof value.openingTradeId !== 'string' || !/^\d{1,25}$/.test(value.openingTradeId) ||
    typeof value.openingOrderId !== 'string' || !/^\d{1,25}$/.test(value.openingOrderId)) throw Error('币安首仓身份无效');
  return { symbol: value.symbol, positionSide: value.positionSide, openedAt: value.openedAt,
    openingTradeId: value.openingTradeId, openingOrderId: value.openingOrderId };
}

function manualMonitor(value: InstantMonitorSettings, original=false) {
  if (!original && wantsEventMirror(value?.plan)) throw Error('事件镜像须从新战役首仓开始使用');
  if (wantsFeeMirror(value?.plan)) throw Error('手续费保本镜像需从新战役首仓开始使用');
  if (!value || value.version !== 'instant-template-monitor-v1' || typeof value.templateId !== 'string' ||
    typeof value.name !== 'string' || value.name.length > 200 || typeof value.plan?.id !== 'string' ||
    !Array.isArray(value.plan.frozenVersions) || !value.plan.frozenVersions.length ||
    value.plan.preEntryThreeStage || value.plan.preEntryConditions) throw Error('手动仓位需要已保存且版本可核验的买后策略');
  return value;
}

function pairedServer(owner: string, token: string, allowedOrigins: string | readonly string[],
  handle: (content: Awaited<ReturnType<typeof jsonBody>>, req: IncomingMessage, res: ServerResponse) => Promise<void>) {
  const tokenDigest = digest(token);
  const allowed = typeof allowedOrigins === 'string' ? [allowedOrigins] : allowedOrigins;
  const server = createServer({ maxHeaderSize: 4000, requestTimeout: 10_000, headersTimeout: 6000 }, (req, res) => {
    const work = async () => {
      const allowedOrigin = allowed.find(candidate => candidate === req.headers.origin);
      if (!allowedOrigin ||
          req.headers.host !== '127.0.0.1:' + (server.address() as { port: number }).port ||
          (req.url !== '/api/usdt-follow' && req.url !== USDT_EXECUTION_PATH)) {
        json(res, 403, { error: '本机执行端只接受配对页面' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Private-Network': 'true' }).end();
        return;
      }
      if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json') ||
          !timingSafeEqual(tokenDigest, digest(req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : ''))) {
        json(res, 401, { error: '本机配对码无效' });
        return;
      }
      const content = await jsonBody(req);
      if (content.owner !== owner) return json(res, 403, { error: '本机执行端绑定了另一个无知之幕账号' });
      await handle(content, req, res);
    };
    void work().catch(error => {
      if (!res.headersSent) json(res, 400, { error: error instanceof SyntaxError ? '本机请求格式无效' : error instanceof Error ? error.message : '本机执行端拒绝请求' });
    });
  });
  return server;
}

export function serveUsdtFollower({
  owner, token, exchange, store, mode, startedAt, positionReader, campaignReader, managedClock, positionRequest,
  allowedOrigin = USDT_FOLLOW_ORIGINS, port = dashPort, statusFile, handoff,
}: {
  owner: string; token: string; exchange: ReturnType<typeof createUsdtExchange>;
  store: ReturnType<typeof openUsdtFollowStore>; mode: 'hedge' | 'one-way'; startedAt: number;
  positionReader?: ReturnType<typeof createUsdtPositionReader>;
  campaignReader?: ReturnType<typeof createUsdtCampaignReader>;
  managedClock?: () => number;
  positionRequest?: UsdtRequest;
  allowedOrigin?: string | readonly string[]; port?: number; statusFile?: string;
  handoff?: ReturnType<typeof createUsdtHandoffService>;
}) {
  const cooldown=campaignReader && managedClock ? createInstantCooldown(store,campaignReader,exchange.market,managedClock,
    ()=>!handoff || handoff.describe().authorized) : undefined;
  if(campaignReader && cooldown){
    const original=campaignReader;
    campaignReader=async (...args)=>{
      const finish=cooldown.beginRead(args[2]);
      let complete=false;
      try{
        const result=await original(...args);
        if(!result.incomplete){cooldown.observe(result.campaigns);complete=true;}
        return result;
      }finally{finish?.(complete);}
    };
  }
  const readManaged = campaignReader && managedClock ? async (anchor: BinanceManualAnchor, requireComplete=false) => {
    const from = Math.max(1, anchor.openedAt - 1000);
    const result = await campaignReader(from, [{ symbol: anchor.symbol, openedAt: anchor.openedAt }], anchor.symbol);
    if(requireComplete && result.incomplete) throw Error('币安逐笔成交历史不完整，暂缓席位核对');
    const actual = result.campaigns.find(campaign => matchesManualAnchor(anchor, campaign));
    if (!actual) throw Error('币安未返回这一笔仓位的完整成交');
    return actual;
  } : undefined;
  if (positionRequest) positionRequest=usdtStopReceipts(store).observe(positionRequest);
  const controls = positionRequest && positionReader && campaignReader ?
    createUsdtPositionControls(positionRequest, store, owner, exchange.market, campaignReader, positionReader.invalidate, managedClock, exchange.book) : undefined;
  const loss=campaignReader && managedClock ? createLossService(store,campaignReader,exchange.market,managedClock,
    ()=>!handoff || handoff.describe().authorized,positionReader?.positions) : undefined;
  const follower = createUsdtFollower(store, exchange, owner, mode, startedAt, readManaged, managedClock,
    controls?.protectionIds, controls ? positionReader?.positions : undefined, controls, controls ?? null,true,
    campaignReader&&managedClock?async(symbol,leg)=>{
      const data=await campaignReader(Math.max(1,managedClock()-3600000),[],symbol);
      if(data.incomplete)throw Error('同合约逐笔成交历史不完整');
      return data.campaigns.find(c=>c.symbol===symbol&&c.positionSide===leg&&c.direction==='long'&&!c.closedAt);
    }:undefined,loss?.gate,loss?.prepareOpen,cooldown);
  const desk = controls && positionRequest && createUsdtOrderDesk(positionRequest, exchange, store, owner, mode, async symbol => {
    if (follower.statuses().some(row => (row.market ?? row.symbol) === symbol && !['closed','ignored'].includes(row.state)))
      throw Error('该合约存在策略跟随的仓位或待核对委托，请先处理原仓位');
    await controls.beforeOpening(symbol);
  }, managedClock);
  // executor-watchdog-v1: every paired page request counts as page contact; the watchdog reports a silent page with open positions.
  let lastPageAt = 0;
  const serverStart = Date.now();
  // executor-exit-takeover-v1 (default on): a silent page hands exit decisions to the executor after 2 minutes.
  const takeover = createExitTakeover({ follower, enabled: () => store.local<{ enabled: boolean }>('exit-takeover')?.enabled !== false,
    pageAt: () => Math.max(lastPageAt, serverStart), authorized: () => !handoff || handoff.describe().authorized, evaluate: evaluateNativeExit });
  // account-circuit-breaker-v1 (off until the page sets a threshold): today's account loss over the line pauses new openings and additions.
  const breaker = positionRequest && createAccountBreaker({
    read: (method, path, params) => positionRequest(method, path, params),
    load: () => ({ config: store.local<AccountBreakerConfig>('account-breaker'), state: store.local<AccountBreakerState>('account-breaker-state') }),
    saveConfig: config => store.setLocal('account-breaker', config),
    saveState: state => store.setLocal('account-breaker-state', state),
    follower,
  });
  const watchdog = createExecutorWatchdog({
    read: () => store.local<WatchdogConfig>('executor-watchdog') ?? undefined,
    write: config => store.setLocal('executor-watchdog', config ?? null),
    input: () => ({ rows: follower.watchdogRows(), lastPageAt, startedAt, authFailure: follower.authFailure,
      takeover: { active: takeover.active, failures: takeover.failures() }, breaker: breaker?.incident() }),
    build: BUILD_STAMP,
  });
  const manualMonitorFrom = store.local<number>('manual-monitor-default-from') ?? startedAt;
  if (readManaged && !store.local('manual-monitor-default-from')) store.setLocal('manual-monitor-default-from', manualMonitorFrom);
  void handoff?.begin(follower);
  const readOrders = positionRequest && createOpenOrderReader(positionRequest);
  const audit = handoff && readManaged && managedClock && positionReader && createNativeExitAudit(
    store, follower, positionReader.positions, handoff.describe, managedClock, evaluateNativeExit, () => takeover.active);
  const simIdle = () => follower.auditIdle() && !audit?.describe().running;
  const simAudit = handoff && managedClock && createSimulatedExitAudit(store, () => handoff.describe().authorized,
    simIdle, (watch, through, signal) => auditSimulatedPosition(watch, through, signal, evaluateNativeExit), managedClock,
    (watchId, at, reason) => follower.notePaperExit(paperFollowId(watchId), at, reason));
  // instantSeatLimit is also the v1 capability handshake for already-open web clients.
  const snapshot = () => ({ liveSeatLimit:(!handoff || handoff.describe().authorized)?follower.seatStatus():undefined, cooldown:cooldown?.describe(), lossPause:loss?.describe(), mirrorSeatRelease:1, instantSeatLimit:6, pooledLiveEntry:1, connected: true, paused: follower.paused, startedAt: follower.entryAfter, statuses: follower.statuses(),
    ...(audit ? {nativeExitAudit:audit.describe()} : {}), ...(simAudit ? {simulatedExitAudit:simAudit.describe()} : {}), paperExitFollow: PAPER_EXIT_FOLLOW, paperLiveConsistency: PAPER_LIVE_CONSISTENCY, manualStopPriority: MANUAL_EXCHANGE_STOP_PRIORITY_VERSION, preBuyProtection: 'long-stop-before-buy-v1', fullStopHandoff: 'confirm-close-all-v1', liveFillProtection: 'exchange-mirror-fill-v1', entryOrderType: 'market-v1', entryPrewarm: 'entry-prewarm-v1', entryStopFallback: ENTRY_PCT_FALLBACK, watchdog: watchdog.describe(), exitTakeover: takeover.describe(), ...(breaker ? { accountBreaker: breaker.describe() } : {}), closeFastlane: 'live-close-fastlane-v1', additionFastlane: 'live-addition-fastlane-v1', unfilledOpeningRetire: 'unfilled-opening-retire-v1', feeMirrorSizing: 1, ...(readManaged && controls && handoff ? {eventMirrorSizing: 1, mirrorI15Sizing: 1} : {}), guardPlusAdditions: 1, executionSafety: USDT_EXECUTION_SAFETY, controlRevision: store.controlRevision(),
    ...(readOrders ? { openOrderMirror: 1, openOrderControls: 1 } : {}), ...(positionReader ? { positionMirror: 1 } : {}), ...(campaignReader ? { campaignMirror: 1 } : {}),
    ...(readManaged ? { manualMonitor: 1, manualMonitorFrom, monitorSwitch: 1, marginRejectExit: 1, atrRejectExit: 1 } : {}), ...(controls ? { positionControls: 1 } : {}),
    ...(readManaged && controls ? { followMonitorSwitch: USDT_FOLLOW_MONITOR_BASIS } : {}),
    ...(desk ? { orderDesk: 1 } : {}), ...(handoff ? { handoff: handoff.describe() } : {}) });
  const server = pairedServer(owner, token, allowedOrigin, async (content, req, res) => {
      lastPageAt = Date.now();
      takeover.interrupt();
      if (content.command === 'exit-takeover-config' && req.url === USDT_EXECUTION_PATH) {
        if (typeof content.enabled !== 'boolean') return json(res, 400, { error: '接管开关无效' });
        store.setLocal('exit-takeover', { enabled: content.enabled });
        return json(res, 200, { exitTakeover: takeover.describe() });
      }
      if(content.command==='seat-limit-status' && req.url===USDT_EXECUTION_PATH){
        if(handoff && !handoff.describe().authorized)throw Error('本机尚未取得执行权');
        return json(res,200,{liveSeatLimit:await follower.inspectSeats()});
      }
      if(content.command==='seat-limit-config' && req.url===USDT_EXECUTION_PATH){
        handoff?.assertWritable();
        return json(res,200,{liveSeatLimit:follower.configureSeats(content.revision,content.limit)});
      }
      if(content.command==='cooldown-release' && req.url===USDT_EXECUTION_PATH){
        handoff?.assertWritable();
        if(!cooldown)throw Error('冷静期执行器未连接');
        cooldown.release(content.symbol,content.id);
        return json(res,200,{cooldown:cooldown.describe()});
      }
      if(content.command==='loss-pause-config' && req.url===USDT_EXECUTION_PATH){
        if(!loss)throw Error('账户连亏规则尚未启用');
        loss.edit(content.revision,content.reset===true?{reset:true}:{threshold:content.threshold});
        return json(res,200,{lossPause:loss.describe()});
      }
      if (content.command === 'account-breaker-config' && req.url === USDT_EXECUTION_PATH) {
        if (!breaker) throw Error('本机执行端未开放账户读取');
        if (content.reset === true) await breaker.reset();
        else breaker.configure(content.config);
        return json(res, 200, { ...snapshot(), accountBreaker: breaker.describe() });
      }
      if(content.command==='watchdog-binding' && req.url===USDT_EXECUTION_PATH){
        handoff?.assertWritable();
        return json(res,200,{hash:watchdog.pairingHash()});
      }
      if(content.command==='watchdog-verify' && req.url===USDT_EXECUTION_PATH){
        handoff?.assertWritable();
        await watchdog.beat();
        return json(res,200,{watchdog:watchdog.describe()});
      }
      if (content.command === 'watchdog-config' && req.url === USDT_EXECUTION_PATH) {
        handoff?.assertWritable();
        await watchdog.configure(content.config === null ? undefined : validWatchdogConfig(content.config, owner));
        return json(res, 200, { watchdog: watchdog.describe() });
      }
      if (content.command?.startsWith('handoff-') && content.command !== 'handoff-monitor-state' ||
          ['position-control','desk-open','desk-close','manual-monitor-adopt','manual-monitor-switch','follow-monitor-switch','pause'].includes(content.command) ||
          content.command === 'manual-monitor-update' && content.decision) { audit?.interrupt(); simAudit?.interrupt(); }
      if (content.command === 'simulated-exit-watch' && simAudit) return json(res,200,simAudit.sync(content.id,content.watch));
      if (content.command === 'open-orders' && readOrders) return json(res, 200, await readOrders());
      if (content.command === 'status') return json(res, 200, snapshot());
      if (handoff && ['handoff-freeze','handoff-export','handoff-resume','handoff-cancellation','handoff-initialize','handoff-request'].includes(content.command))
        return json(res, 200, await handoff.command(content, follower));
      if (content.command === 'handoff-monitor-state') return json(res, 200, {
        epoch: handoff?.describe().epoch, handoff: handoff?.describe(),
        campaigns: store.readAll().filter(row => !row.managed && !['closed','ignored'].includes(row.status.state) &&
          store.local('imported-monitor:' + row.campaign.id)).map(row => ({ campaign: row.campaign,
            revision: store.local<number>('monitor-revision:' + row.campaign.id) ?? 0 })) });
      if (handoff && content.command === 'sync' && handoff.capturable()) {
        follower.captureFrozenMonitors(parseCampaigns(content.campaigns, Date.now()));
        return json(res, 200, snapshot());
      }
      const readCommands = ['positions','position-history','position-campaigns','manual-monitor-status','desk-info'];
      if (handoff && !readCommands.includes(content.command)) handoff.assertWritable();
      if (content.command === 'handoff-monitor-update') {
        const entries = parseCampaigns([content.campaign], Date.now()), id = entries[0].id;
        if (content.epoch !== handoff?.describe().epoch || content.revision !== (store.local<number>('monitor-revision:' + id) ?? 0))
          throw Error('接管监测状态已更新，请重新读取');
        follower.updateRecovered(entries[0]);
        store.setLocal('monitor-revision:' + id, content.revision + 1);
        return json(res, 200, { ok: true });
      }
      if (req.url === USDT_EXECUTION_PATH && content.command === 'change-open-order' && positionRequest) {
        await follower.runPositionControl(async () => {
          try { await changeOpenOrder(positionRequest, content.change); }
          finally { readOrders?.invalidate(); }
          return {};
        });
        return json(res, 200, { confirmed: true });
      }
      if (req.url === USDT_EXECUTION_PATH && desk) {
        if (content.command === 'desk-info') return json(res, 200, await desk.info(content.symbol));
        if (content.command === 'desk-open')
          return json(res, 200, await follower.runPositionControl(() => desk.execute(content.request)));
        if (content.command === 'desk-close' && content.request?.action?.kind === 'close' && content.request.action.order)
          return json(res, 200, await follower.runPositionControl(() => controls!.execute(content.request)));
      }
      if (content.command === 'position-control') {
        if (!controls) return json(res, 501, { error: '请更新 Windows 本机执行端以操作币安实盘仓位' });
        return json(res, 200, await follower.runPositionControl(async () => {
          try { return await controls.execute(content.request); }
          finally { readOrders?.invalidate(); }
        }));
      }
      if (readManaged && managedClock) {
        if (content.command === 'manual-monitor-status') {
          return json(res, 200, { observedAt: managedClock(), mappingOnly: follower.mappingOnly(), positions: follower.managed(content.followBasisVersion === USDT_FOLLOW_MONITOR_BASIS).filter(({position})=>(!position.monitor.plan.addition?.marginRejectExit || content.marginRejectExit === 1) && (!position.monitor.plan.addition?.atrRejectExit || content.atrRejectExit === 1)) });
        }
        if (content.command === 'manual-monitor-selection' && req.url === USDT_EXECUTION_PATH) {
          if (content.confirmed !== true || typeof content.enabled !== 'boolean') throw Error('仓位监测请求无效');
          const anchor = manualAnchor(content.anchor, managedClock());
          const selection = content.selectionRevision;
          if (selection !== undefined && (!Number.isSafeInteger(selection) || selection < 0)) throw Error('监测版本无效');
          await follower.runPositionControl(async () => {
            if (!content.enabled) {
              if (selection === undefined) throw Error('缺少当前监测版本');
              follower.setManualMonitoring(binanceManualId(anchor), selection);
            } else {
              if (content.controlRevision !== store.controlRevision()) throw Error('实盘跟随开关已变化');
              if (content.automatic && (anchor.openedAt < manualMonitorFrom || selection !== undefined)) throw Error('该仓位需要手动添加监测');
              await follower.adopt(anchor, manualMonitor(content.monitor), content.controlRevision, {detachedRevision:selection});
            }
          });
          return json(res, 200, { ok: true });
        }
        if (content.command === 'manual-monitor-adopt') {
          if (content.confirmed !== true || content.controlRevision !== store.controlRevision())
            throw Error('请按当前实盘状态逐笔确认策略托管');
          const position = await follower.runPositionControl(() =>
            follower.adopt(manualAnchor(content.anchor, managedClock()), manualMonitor(content.monitor), content.controlRevision));
          return json(res, 200, { position });
        }
        if (content.command === 'manual-monitor-switch' && req.url === USDT_EXECUTION_PATH) {
          if (content.confirmed !== true || typeof content.id !== 'string' || !Number.isSafeInteger(content.planEpoch) || content.planEpoch < 0)
            throw Error('请逐笔确认实盘持仓方案切换');
          const position = await follower.runPositionControl(() => follower.switchManaged(content.id, content.planEpoch, manualMonitor(content.monitor)));
          return json(res, 200, { position });
        }
        if (content.command === 'manual-monitor-update') {
          if (typeof content.id !== 'string' || !Number.isSafeInteger(content.revision) || !content.checkpoint) throw Error('手动托管进度无效');
          await follower.runPositionControl(async () => follower.acceptManagedUpdate(content.id, content.revision, content.checkpoint as QualityResult, content.decision as BinanceManualDecision | undefined, content.planEpoch, content.followBasisVersion));
          json(res, 200, { ok: true });
          void follower.tick();
          return;
        }
        if (content.command === 'follow-monitor-switch' && controls && req.url === USDT_EXECUTION_PATH) {
          if (content.confirmed !== true || content.followBasisVersion !== USDT_FOLLOW_MONITOR_BASIS || typeof content.id !== 'string'
            || !Number.isSafeInteger(content.planEpoch) || content.planEpoch < 0) throw Error('请逐笔确认跟单持仓的新方案');
          const anchor = manualAnchor(content.anchor, managedClock());
          const monitor = manualMonitor(content.monitor);
          const original = content.original && manualMonitor(content.original,true);
          const position = await follower.runPositionControl(() => follower.switchFollowMonitor(content.id, anchor,
            content.planEpoch, monitor, original, content.followSample));
          return json(res, 200, { position });
        }
      }
      if (content.command === 'position-campaigns') {
        if (!campaignReader) return json(res, 501, { error: '请更新 Windows 本机执行端以同步实盘战役' });
        const result = await campaignReader(content.since, content.open);
        const statuses = follower.statuses();
        return json(res, 200, { ...result, campaigns: result.campaigns.map(campaign => {
          const follow = findUsdtCampaignFollow(campaign, statuses);
          const liveId = usdtLiveCampaignId(campaign);
          const management = follower.managedArchive(follow?.id ?? liveId);
          return { ...campaign, ...(management ? { management } : {}), ...(follow && follow.id !== liveId ? { followId: follow.id } : {}) };
        }) });
      }
      if (content.command === 'positions' || content.command === 'position-history') {
        if (!positionReader) return json(res, 501, { error: '请更新 Windows 本机执行端以同步币安持仓' });
        if (content.command === 'positions') {
          const state = await positionReader.positions();
          return json(res, 200, content.withDetails === true && controls ? await controls.readDetails(state) : state);
        }
        const state = await positionReader.history(content.symbol, content.positionSide, content.revision);
        return json(res, 200, state);
      }
      if (content.command !== 'sync' && content.command !== 'pause' && content.command !== 'resume') throw Error('未知的实盘指令');
      const campaigns = parseCampaigns(content.campaigns, Date.now());
      if (content.command !== 'sync') {
        const legacyPause = content.command === 'pause' && content.controlRevision === undefined;
        if ((!legacyPause && campaigns.length) ||
          (content.command === 'resume' && content.controlRevision !== store.controlRevision())) {
          return json(res, 409, { ...snapshot(), staleControl: true, error: '实盘跟随状态已变化，请核对后重新操作' });
        }
        if (content.command === 'resume' && breaker?.tripped)
          return json(res, 409, { ...snapshot(), staleControl: true, error: '账户熔断中，请在熔断栏点「解除熔断」' });
        if (content.command === 'pause') follower.pauseNewOrders();
        else follower.resumeNewOrders();
      } else {
        if(cooldown && Array.isArray(content.cooldownCaptures))
          for(const c of content.cooldownCaptures.slice(0,100))if(c)cooldown.captureOnly(c.symbol,c.signalAt,c.campaign,c.capturedAt);
        await follower.ingestCurrent(campaigns,()=>handoff?.assertWritable());follower.acknowledgeSeatReceipts(content.seatReceipts);}
      audit?.yieldToTrading();
      if (!simIdle()) simAudit?.interrupt();
      json(res, 200, snapshot());
      void follower.tick();
  });
  let nextCleanup = 0;
  const beats = setInterval(() => void watchdog.beat(), WATCHDOG_BEAT_MS);
  const timer = setInterval(() => {
    if (controls && Date.now() >= nextCleanup) {
      nextCleanup = Date.now() + 10_000;
      if (controls.hasPending()) void follower.runPositionControl(controls.cleanup).catch(() => undefined);
    }
    audit?.yieldToTrading();
    if (!simIdle() || !handoff?.describe().authorized) simAudit?.interrupt();
    void follower.tick().then(async () => { await audit?.poll(); await simAudit?.poll(); }).catch(() => undefined);
    void takeover.poll().catch(() => undefined);
    void cooldown?.poll().catch(()=>undefined);
    void loss?.poll(follower.auditIdle()).catch(()=>undefined);
    void breaker?.poll()?.catch(() => undefined);
    if (statusFile) {
      try { writeFileSync(statusFile, JSON.stringify(snapshot()), { mode: 0o600 }); } catch { /* API still has authoritative state. */ }
    }
  }, 1000);
  server.once('close', () => { clearInterval(timer); clearInterval(beats); audit?.stop(); simAudit?.interrupt(); takeover.interrupt(); });
  server.listen(port, '127.0.0.1');
  return Object.assign(server, { follower });
}

async function main() {
  const directory = process.argv[2];
  if (!directory) throw Error('请指定保存币安凭证的本机目录');
  const live = process.argv.includes('--live');
  const setup = process.argv.includes('--prepare');
  const credentials = loadUsdtCredentials(directory);
  let authorizeWrite: () => void = () => { throw Error('执行权尚未核验，禁止交易'); };
  const request = createUsdtRequest(credentials, fetch, () => authorizeWrite());
  const exchange = createUsdtExchange(request);
  let verified: Awaited<ReturnType<typeof exchange.account>>;
  try { verified = await exchange.account(); }
  catch (error) {
    credentials.secret.fill(0);
    if (error instanceof TypeError) throw Error('本机网络无法访问币安 U 本位账户接口');
    throw error;
  }
  if (setup) {
    const account = createHash('sha256').update(verified.id).digest('hex');
    credentials.secret.fill(0);
    console.log(JSON.stringify({ connected: true, market: 'USDT-M', mode: verified.mode, account }));
    return;
  }
  if (process.argv.includes('--orders-only')) {
    const config = readUsdtConfig(directory);
    if (config.account !== createHash('sha256').update(verified.id).digest('hex')) throw Error('只读委托账户与配对账户不符');
    const readOrders = createOpenOrderReader(request);
    const readToken = digest('veil-open-orders-v1:' + config.token).toString('hex');
    const mirror = pairedServer(config.owner, readToken, USDT_FOLLOW_ORIGINS, async (content, _, res) => {
      if (content.command !== 'open-orders') return json(res, 400, { error: '此接口仅支持查询当前委托' });
      json(res, 200, await readOrders());
    });
    process.once('exit', () => credentials.secret.fill(0));
    mirror.listen(47322, '127.0.0.1');
    return;
  }
  if (!live) {
    credentials.secret.fill(0);
    console.log(JSON.stringify({ connected: true, market: 'USDT-M', mode: verified.mode }));
    return;
  }
  const config = readUsdtConfig(directory);
  if (config.account !== createHash('sha256').update(verified.id).digest('hex')) throw Error('本机配对账户不符');
  const unlock = lockUsdtDirectory(directory);
  const store = openUsdtFollowStore(join(directory, 'usdt-follow.sqlite'), verified.id, config.owner);
  const observed=usdtStopReceipts(store).observe(request);
  const liveExchange=createUsdtExchange(observed);
  const handoff = createUsdtHandoffService(store, verified.id, config.owner, usdtRuntime(), liveExchange, observed);
  authorizeWrite = handoff.assertWritable;
  process.once('exit', () => { try { store.close(); } finally { unlock(); credentials.secret.fill(0); } });
  const clockStart = performance.now();
  const clockReply = await fetch('https://fapi.binance.com/fapi/v1/time', { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  const { serverTime } = await clockReply.json();
  if (!clockReply.ok || !Number.isSafeInteger(serverTime) || serverTime <= 0) throw Error('币安服务器时间暂不可用');
  const clockMidpoint = (clockStart + performance.now()) / 2;
  const managedClock = () => Math.round(serverTime + performance.now() - clockMidpoint);
  const server = serveUsdtFollower({ owner: config.owner, token: config.token, exchange:liveExchange, store, mode: verified.mode, managedClock,
    startedAt: Date.now(), positionReader: createUsdtPositionReader(observed, managedClock), campaignReader: createUsdtCampaignReader(observed, managedClock, store.campaignControlSteps),
    positionRequest: observed, handoff,
    statusFile: join(directory, 'usdt-follow-status.json') });
  server.once('listening', () => console.log('本机接口已就绪；以交接状态及本次账户对账结果决定是否允许执行。'));
  for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, () => {
    void handoff.stop((server as typeof server & { follower: ReturnType<typeof createUsdtFollower> }).follower).then(() => server.close(() => process.exit(0)));
  });
  server.once('error', () => { console.error('本机执行端端口不可用'); process.exit(1); });
}

if (isAuditWorker) {
  void runAuditWorker();
} else if (process.argv[1] && /usdt-follow-server\.(?:mjs|ts)$/.test(process.argv[1])) {
  void main().catch(error => {
    console.error(error instanceof Error && !error.stack?.includes('readFileSync') ? error.message : '本机执行端无法启动');
    process.exitCode = 1;
  });
}
