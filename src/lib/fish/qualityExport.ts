import { reportFills } from '@/lib/fish/reportFills';
import {sellThresholdText} from '@/lib/fish/qualityDownCross';
import { captureLimitText } from './thresholdRange';
import {qualityMonitorEntryAt,qualityRowMonitorTimeBasis,qualitySignalTime} from './qualityAdmissionTime';
import {effectiveQualitySellPlan} from './qualitySellStages';
import {holdingVetoLabel} from './qualityVeto';
import { qualityEntryValues } from './qualityEntry';
import {qualitySourceLabel} from './qualitySources';
import { qualityDetectorLabel } from './qualityDetectorLabel';
import { POST_EXIT_HOURS,postExitExportValues } from './qualityPostExit';
import { qualityDetectorReading } from './qualityDetectorReading';
import { additionLabel, qualityAdditionFills, additionEvidenceHeaders, additionEvidenceValues } from './qualityAddition';
import { qualitySalePriceChangePct, qualityPeakPct, qualityHalfMirror, qualityAdditionSummary } from './qualityPresentation';
import { qualityFilterCell, qualityFilterColumns, qualityFilterValue } from './qualityFilterColumns';
import { activeHoldingVetoes } from './qualityVeto';
import { buildXlsx, type XlsxSheet } from '@/lib/xlsxWorkbook';
import { formatUTC8 } from '@/lib/timeFormat';
import { EXCHANGE_NAMES } from './exchanges';
import { hasQualityExit, qualityRuleText, activeBuyFilters, expandQualityRows, qualityDrawdownPct, qualityFilterStatus, type FishQualityStudy, type QualitySample } from './quality';
import { qualityRowResult, qualityResultMap } from './qualityComparison';
import { archiveQualityStudy, isCurrentQualityRun, qualityRuleLabel, qualityFormulaVersion } from './qualityCampaignArchive';
import { qualityDefinition } from './quality';

/** Match the displayed detector rows; repeated sell values belong to the same signal and entry. */
export function buildQualitySheets(study: FishQualityStudy, rows: QualitySample[]): XlsxSheet[] {
  rows = expandQualityRows(rows);
  const plans = study.sellPlans ?? [], groups = new Map(study.groups.map(g => [g.id, g])), results = qualityResultMap(study), readings = new Map((study.filterReadings ?? []).map(r => [r.key, r]));
  const filters = qualityFilterColumns(study);
  const sheets: XlsxSheet[] = [{ name: '鱼质量', columns: [
    { header: '标的', width: 25 }, { header: '来源', width: 10 }, { header: '信号时间', width: 24 }, { header: '市场', width: 10 }, { header: '评分', width: 8 }, { header: '探测值', width: 20 },
    ...filters.flatMap(({ filter }) => [{ header: `过滤 · ${filter.label}（${filter.direction} ${filter.threshold}）读数`, width: 32 }, { header: `${filter.label} · 过滤结果`, width: 24 }]),
    ...plans.flatMap(p => [{header:`${p.label} · 入场读数`,width:36},{ header: `卖出 · ${p.label}（${hasQualityExit(p) ? qualityRuleText(p) : '未设置'}）收益率 %`, width: 34 },
      {header:`${p.label} · 静态最大回撤 %`,width:30},{header:`${p.label} · 峰值涨幅 %`,width:30},{header:`${p.label} · 首仓涨幅 %`,width:28},{header:`${p.label} · 镜像平衡减仓实际涨幅 %`,width:30},{header:`${p.label} · 镜像平衡减仓状态`,width:24},{header:`${p.label} · 加仓次数`,width:20},{header:`${p.label} · 加仓状态`,width:22},{header:`${p.label} · 探测标签`,width:24},{header:`${p.label} · 持仓小时`,width:22},...POST_EXIT_HOURS.flatMap(h=>['峰值涨幅','静态最大回撤2'].map(metric=>({header:`${p.label} · 卖后${h}h ${metric} %（卖出价基准）`,width:34})))]),
    { header: '探测算法 / 捕获阈值', width: 42 }, { header: '买入时间', width: 24 },
  ], rows: rows.map(row => [
    row.source.symbol + (row.source.exchange && row.source.exchange !== 'binance' ? `（${EXCHANGE_NAMES[row.source.exchange]}）` : ''),
    qualitySourceLabel(row),
    formatUTC8(qualitySignalTime(row.source)), row.source.market === 'us_stock' ? '美股' : '', row.source.quality ?? null, qualityDetectorReading(row).value,
    ...filters.flatMap(({ filter }) => [qualityFilterValue(row, filter, readings,study.staticTimeByEntry), qualityFilterCell(row, filter, readings,study.staticTimeByEntry).status]),
    ...plans.flatMap(p => { const r = qualityRowResult(study, row, p, results), f = activeBuyFilters(study, p).length ? qualityFilterStatus(study, row, p, readings) : undefined;
      // 这套方案开着买入过滤而这一行没买入：与界面一致写原因，不列它的卖出结果
      if (f && f.state !== 'pass') return ['未买入',f.state === 'fail' ? '未买入' : f.state === 'pending' ? '待判断（买入过滤）' : '买入过滤缺数据', null, null, null, null, null, null, '未买入', qualityDetectorLabel(p,r,true).label, null,...Array(10).fill(null)];
      if (filters.length && !hasQualityExit(p)) return [qualityEntryValues(row.source,r,p,study.entryReadings),'待设卖出', null, null, null, null, null, null, '待设卖出', qualityDetectorLabel(p,r).label, null,...Array(10).fill(null)];
      const held = r && (r.status === 'closed' || r.status === 'open') && Number.isFinite(r.heldHours) ? r.heldHours! : null;
      return [qualityEntryValues(row.source,r,p,study.entryReadings),r?.status === 'closed' ? r.returnPct ?? null : r?.status === 'open' ? `持有浮盈 ${r.returnPct?.toFixed(2) ?? '—'}%` : r?.status === 'error' ? '缺数据' : '待评估',qualityDrawdownPct(r,'static'),qualityPeakPct(r),qualitySalePriceChangePct(r),qualityHalfMirror(p,r).value,qualityHalfMirror(p,r).label,qualityAdditionSummary(p,r).count,qualityAdditionSummary(p,r).text,qualityDetectorLabel(p,r).label,held,...postExitExportValues(row.source,r,p,study.postExitReadings)]; }),
    row.detectorId && groups.has(row.detectorId) ? `${groups.get(row.detectorId)!.label} ${captureLimitText(groups.get(row.detectorId)!.snapshot.direction??'>',groups.get(row.detectorId)!.snapshot.threshold,groups.get(row.detectorId)!.snapshot.range)}` : '—', qualityMonitorEntryAt(row, qualityRowMonitorTimeBasis(study, row)) ? formatUTC8(qualityMonitorEntryAt(row, qualityRowMonitorTimeBasis(study, row))!) : null,
  ]) }];
  const signals = new Set(rows.map(row => row.signalId ?? row.id));
  const allRuns = (archiveQualityStudy(study).campaignRuns ?? []).filter(run => signals.has(run.sample.id));
  const runs = allRuns.filter(isCurrentQualityRun);
  sheets.push({ name: '运行结果', columns: [
    ['标的', 24], ['来源', 10], ['信号时间', 24], ['探测算法 / 捕获阈值', 50], ['卖出算法', 24], ['具体指标', 18], ['卖出方向', 10], ['卖出门槛', 12],
    ['状态', 14], ['买入时间', 24], ['买入价', 18], ['卖出 / 估值时间', 24], ['卖出 / 估值价', 18], ['卖出算法入场读数', 36], ['收益率 %', 15], ['盈亏 USDT', 15],
    ['峰值涨幅 %', 16], ['最大不利涨跌 %', 18], ['动态最大回撤 %', 16], ['涨幅未兑现 %', 18], ['持仓小时', 14], ['观察时长小时（0=持续至卖出）', 29], ['本金 USDT', 14], ['杠杆', 9], ['试验编号', 27],
    ['公式版本', 28], ['公式来源', 18], ['指标周期', 12], ['半衰期小时', 14], ['基线小时', 12], ['卖出触发读数', 20], ['阈值确认时间', 24], ['实际卖出公式', 60],
    ['卖出时机',22],['触发指标K线起点',24],['前次采样时间',24],['前次采样读数',20],['静态最大回撤 %',20],['持仓一票否决条件',70],['实际卖出触发原因',50],['卖出涨跌幅 %',28],['镜像平衡减仓实际涨幅 %',24],['镜像平衡减仓状态',24],['探测标签',24],
  ].map(([header, width]) => ({ header: String(header), width: Number(width) })), rows: runs.map(run => {
    const r = run.result;
    const current=effectiveQualitySellPlan(run.plan,r),after=current.combo?.after;
    const effective=r.exitSnapshot?.stage==='after'&&after&&(after.rule.downCross||current.rule?.downCross)
      ? {...current,...after}:current;
    const definition = qualityDefinition(effective.snapshot);
    return [run.sample.source.symbol, qualitySourceLabel(run.sample), formatUTC8(qualitySignalTime(run.sample.source)),
      run.detectors.map(d => `${d.label} ${captureLimitText(d.snapshot.direction??'>',d.snapshot.threshold,d.snapshot.range)}`).join('；') || '—',
      run.plan.label, effective.rule?.metric ?? effective.metric, effective.rule?.downCross?sellThresholdText(effective.rule):effective.rule?.direction ?? '', effective.rule?.threshold ?? null,
      r.status === 'closed' ? '已卖出' : r.status === 'open' ? '持有（浮盈）' : '待设卖出',
      r.entryTime ? formatUTC8(r.entryTime) : null, r.entryPrice ?? null, r.endTime ? formatUTC8(r.endTime) : null, r.endPrice ?? null,
      qualityEntryValues(rows.find(row=>(row.signalId??row.id)===run.sample.id)?.source??run.sample.source,r,run.plan,study.entryReadings),r.returnPct ?? null, r.pnl ?? null, r.peakPct ?? null, r.adversePct ?? null, r.drawdownPct ?? null, r.uncapturedPct ?? null,
      r.heldHours ?? null, run.observeHours, 100, 1, `${r.key} · ${qualityRuleLabel(run.plan)}`,
      qualityFormulaVersion(effective), effective.definitionSource === 'account' ? '运行时账号公式' : '历史公式快照',
      effective.snapshot.interval ?? '5m', definition.halfLifeHours, definition.avgHours,
      r.exitReading ?? r.pendingExit?.reading ?? null, r.status === 'closed' && r.endTime ? formatUTC8(r.endTime) : r.pendingExit ? formatUTC8(r.pendingExit.at) : null, definition.formula,
      effective.execution === 'intrabar-1m' ? '盘中达标 · 1分钟复原' : '原周期收盘确认',r.exitSnapshot?.barOpenTime?formatUTC8(r.exitSnapshot.barOpenTime):null,
      r.exitSnapshot?.previous?.at?formatUTC8(r.exitSnapshot.previous.at):null,r.exitSnapshot?.previous?.reading??null,qualityDrawdownPct(r,'static'),activeHoldingVetoes(effective.holdingVetoes).map(v=>`${holdingVetoLabel(v)}${v.snapshot?` · 公式 ${qualityDefinition(v.snapshot).formula}`:''}`).join('；')||'无',r.reason??null,qualitySalePriceChangePct(r),qualityHalfMirror(run.plan,r).value,qualityHalfMirror(run.plan,r).label,qualityDetectorLabel(run.plan,r).label];
  }) });
  if(runs.some(run=>run.plan.sellStages?.length))sheets.push({name:'卖出次数切换',columns:['标的','试验编号','加仓次数','切换指标','方向','门槛','实际切换时间','当前生效','公式快照 JSON'].map(header=>({header,width:header.includes('JSON')?80:26})),rows:runs.flatMap(run=>(run.plan.sellStages??[]).map(stage=>{const activated=run.result.sellStageSwitches?.find(a=>a.afterAdditions===stage.afterAdditions);return [run.sample.source.symbol,run.result.key,stage.afterAdditions,stage.label,stage.rule.downCross?sellThresholdText(stage.rule):stage.rule.direction,stage.rule.threshold,activated?formatUTC8(activated.at):null,run.result.activeSellStage?.afterAdditions===stage.afterAdditions?'是':'否',JSON.stringify(stage.snapshot)];}))});
  if(runs.some(run=>run.plan.vetoStages?.length))sheets.push({name:'一票次数切换',columns:['标的','试验编号','加仓次数','条件范围','峰值口径','阶段条件','实际切换时间','当前生效','条件快照 JSON'].map(header=>({header,width:header.includes('JSON')?100:32})),rows:runs.flatMap(run=>(run.plan.vetoStages??[]).map(stage=>{const a=run.result.vetoStageSwitches?.find(v=>v.afterAdditions===stage.afterAdditions);return [run.sample.source.symbol,run.result.key,stage.afterAdditions,run.plan.vetoStageMode==='replace'?'完整条件':'替换同类条件',(run.plan.vetoPeakBasis??'stage')==='stage'?'阶段峰值':'持仓峰值',stage.conditions.map(v=>holdingVetoLabel(v)+(v.enabled?'':'（停用）')).join('；'),a?formatUTC8(a.at):null,run.result.activeVetoStage?.afterAdditions===stage.afterAdditions?'是':'否',JSON.stringify(stage.conditions)];}))});
  const addHeaders=['加仓条件','加仓时间','加仓金额 USDT','加仓成交价','加仓数量','加仓触发读数','加仓门槛','累计投入 USDT','持仓均价','加仓公式快照 JSON','加仓轮数','加仓明细 JSON','逐轮加仓配置 JSON'];
  const values=(run: typeof runs[number])=>{const adds=qualityAdditionFills(run.result),a=adds[0];return [additionLabel(run.plan.addition),a?formatUTC8(a.at):null,adds.length?adds.reduce((n,a)=>n+a.notional,0):null,a?.price??null,adds.length?adds.reduce((n,a)=>n+a.quantity,0):null,a?.reading??null,a?.threshold??null,run.result.totalInvested??100,run.result.averageEntryPrice??run.result.entryPrice??null,a?.definitionKey??run.plan.addition?.condition?.snapshot.definitionKey??null,adds.length,adds.length?JSON.stringify(adds):null,run.plan.addition?.rounds?JSON.stringify({maxRounds:run.plan.addition.maxRounds,rounds:run.plan.addition.rounds}):null];};
  const outputIndex=sheets.findIndex(s=>s.name==='运行结果'),output=sheets[outputIndex];
  sheets[outputIndex]={...output,columns:[...output.columns,...addHeaders.map(header=>({header,width:28})),...POST_EXIT_HOURS.flatMap(h=>['峰值涨幅','静态最大回撤2'].map(metric=>({header:`卖后${h}h ${metric} %（卖出价基准）`,width:34})))],rows:output.rows.map((row,i)=>[...row,...values(runs[i]),...postExitExportValues(runs[i].sample.source,runs[i].result,runs[i].plan,study.postExitReadings)])};
  if(runs.some(run=>qualityAdditionFills(run.result).length))sheets.push({name:'加仓明细',columns:['标的','试验编号','加仓轮次','加仓时间','加仓币数','成交价 T','成交金额 USDT','成本线 S','新支撑线 K','5分钟 ATR(14)','ATR已收盘时间','已用镜像利润 USDT',...additionEvidenceHeaders,'加仓前余仓 Q'].map(header=>({header,width:28})),rows:runs.flatMap(run=>reportFills(qualityAdditionFills(run.result)).map((a,i)=>[run.sample.source.symbol,run.result.key,i+1,formatUTC8(a.at),a.quantity,a.price,a.notional,a.sizing?.previousSupport??null,a.sizing?.support??null,a.sizing?.atr??null,a.sizing?formatUTC8(a.sizing.atrAt):null,a.sizing?.mirrorUsed??null,...additionEvidenceValues(a),a.sizing?.coinsBefore??null]))});
  if (study.campaignRepair) {
    const byKey = new Map(allRuns.map(run => [run.result.key,run]));
    sheets.push({name:'纠错记录',columns:['标的','原试验编号','状态','纠正后试验编号','核验时间','原卖出时间','原收益率 %','纠正后卖出时间','纠正后收益率 %','未通过原因','原实际公式','纠正后实际公式','原卖出时机','纠正后卖出时机'].map(header => ({header,width:header.includes('公式')?60:25})),
      rows:allRuns.flatMap(run => {
        const target = run.supersededBy ? byKey.get(run.supersededBy) : run;
        const history = run.priorResults?.length ? run.priorResults.map(p => ({plan:p.plan,result:p.result,at:p.at})) : [{plan:run.plan,result:run.result,at:run.repair?.checkedAt}];
        return history.map(old => [run.sample.source.symbol,old.result.key,run.supersededBy?'已替换':run.repair?.status === 'verified'?'已核验':run.repair?.status === 'failed'?'未通过':'待核验',
          target?.result.key ?? null,old.at?formatUTC8(old.at):null,old.result.endTime?formatUTC8(old.result.endTime):null,old.result.returnPct??null,
          target?.repair?.status === 'verified' && target.result.endTime?formatUTC8(target.result.endTime):null,target?.repair?.status === 'verified'?target.result.returnPct??null:null,
          run.repair?.error??null,qualityDefinition(old.plan.snapshot).formula,target?qualityDefinition(target.plan.snapshot).formula:null,old.plan.execution==='intrabar-1m'?'盘中达标 · 1分钟复原':'原周期收盘确认',target?.plan.execution==='intrabar-1m'?'盘中达标 · 1分钟复原':target?'原周期收盘确认':null]);
      })});
  }
  return sheets;
}
/** leading：放在最前面的子表（组合表所见即所得、组合算法、买入·加仓·卖出），其后照旧是全部记录的各子表。 */
export function downloadQualityComparison(study: FishQualityStudy, rows: QualitySample[], at = Date.now(), leading: readonly XlsxSheet[] = []) {
  if (!rows.length) throw new Error('暂无可导出的鱼质量记录');
  const filename = `鱼质量-${formatUTC8(at).replace(/\D/g, '').slice(0, 14)}.xlsx`;
  const blob = buildXlsx([...leading, ...buildQualitySheets(study, rows)]), url = URL.createObjectURL(blob), link = document.createElement('a');
  try { link.href = url; link.download = filename; document.body.appendChild(link); link.click(); }
  finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
  return filename;
}
