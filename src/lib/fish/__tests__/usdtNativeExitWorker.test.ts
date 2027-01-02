// @vitest-environment node
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { build } from 'esbuild';
import { it, expect } from 'vitest';
import { nativeUsdtBuildPlugin } from '../../../../scripts/usdt-native-build.mjs';
import { binanceManualSample, binanceManualSeed, binanceManualAdvance } from '../binanceManualStrategy';
import { BINANCE_MANUAL_MONITOR_VERSION, type BinanceManualPosition } from '../binanceManualMonitor';
import { freezeQualityPlan } from '../qualityPlanVersions';
import { makeQualityHoldingVeto } from '../qualityFilters';
import { makeQualitySellPlan } from '../qualitySellPlans';
import { STATIC_DRAWDOWN_SELL_CHOICE } from '../qualityStaticDrawdownSell';
import { MIRROR_DEADLINE_KIND } from '../qualityMirrorDeadline';
import { INSTANT_TEMPLATE_MONITOR } from '../instantMonitorSettings';

it('在独立 Node 执行器线程内仅用公开行情及冻结模板复原漏退',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'veil-native-exit-worker-'));
  const entry=join(dir,'usdt-follow-server.mjs'), preload=join(dir,'fixture.mjs');
  const minute=60000, buyAt=Math.floor(Date.now()/minute)*minute-65*minute, end=buyAt+62*minute;
  const position:BinanceManualPosition={anchor:{symbol:'FIXTUREUSDT',positionSide:'LONG',openedAt:buyAt,openingOrderId:'1',openingTradeId:'2'},
    armedAt:buyAt,entryPrice:4,entryQuantity:7,revision:0,version:BINANCE_MANUAL_MONITOR_VERSION,
    monitor:{version:INSTANT_TEMPLATE_MONITOR,templateId:'native-fixture',name:'限时退出',plan:freezeQualityPlan({
      ...makeQualitySellPlan(STATIC_DRAWDOWN_SELL_CHOICE,'>=',5,[]),rule:undefined,holdingVetoes:[makeQualityHoldingVeto(MIRROR_DEADLINE_KIND,'>=',1)],
      mirrorTakeProfit:{enabled:true,gainPct:2.5,sellPct:50}})}};
  const sample={...binanceManualSample(position), exitAudit:true as const}, previous=binanceManualSeed(position,sample);
  let worker: Worker | undefined;
  try {
    await build({entryPoints:['scripts/usdt-follow-server.ts'],outfile:entry,bundle:true,format:'esm',platform:'node',target:'node24',plugins:[nativeUsdtBuildPlugin]});
    await writeFile(preload,`globalThis.fetch=async (url,init)=>{
      const u=new URL(url),q=u.searchParams;
      if (u.origin!=='https://fapi.binance.com' || (init?.method && init.method!=='GET')) throw Error('unexpected request');
      if (u.pathname==='/fapi/v1/time') return Response.json({serverTime:Date.now()});
      if (u.pathname!=='/fapi/v1/klines') throw Error('unexpected endpoint: '+u.pathname);
      const step=parseInt(q.get('interval'))*(q.get('interval').endsWith('h')?3600000:60000);
      return Response.json(Array.from({length:Number(q.get('limit'))},(_,i)=>[
        Number(q.get('startTime'))+i*step,'4','4','4','4','1',0,'4',1,'.5','2']));
    };`);
    worker=new Worker(entry,{execArgv:['--import',pathToFileURL(preload).href],workerData:{task:'veil-native-exit-audit-v1',
      input:{sample,monitor:position.monitor,buyAt,end,liveAt:end+500,previous}}});
    const [message]=await once(worker,'message');
    expect(message.error).toBeUndefined();
    expect(binanceManualAdvance(position,previous,message.result)?.decision).toMatchObject({kind:'close',action:{at:buyAt+60*minute}});
    await worker.terminate();
    expect(message.minutes?.length).toBeGreaterThan(0);
    expect(message.minutes.every((bar:{openTime:number})=>bar.openTime+minute<=end)).toBe(true);
    await writeFile(preload,`globalThis.fetch=async url=>{
      if(new URL(url).pathname==='/fapi/v1/time')return Response.json({serverTime:Date.now()});
      throw Error('unexpected repeat read '+url);
    };`);
    const paper={...sample,binanceEntry:undefined};
    worker=new Worker(entry,{execArgv:['--import',pathToFileURL(preload).href],workerData:{task:'veil-native-exit-audit-v1',
      minutes:message.minutes,input:{sample:paper,monitor:position.monitor,buyAt,end,liveAt:end+500,previous:{...previous,followBasis:undefined}}}});
    const [simulated]=await once(worker,'message');
    expect(simulated.error).toBeUndefined();
    expect(simulated.result.status).toBe('closed');
    expect(simulated.result.endTime).toBe(buyAt+60*minute);
  } finally { await worker?.terminate(); await rm(dir,{recursive:true,force:true}); }
},30000);
