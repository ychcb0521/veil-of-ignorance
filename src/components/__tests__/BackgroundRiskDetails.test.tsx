import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { BackgroundRiskDetails } from '../BackgroundRiskDetails';
import { extractWindow } from '@/lib/deepRsa/window';
import { BACKGROUND_FEATURES, backgroundFeatureValues, computeFeatureValue, computeFeatureValues } from '@/lib/deepDig/features';
import { BackgroundRiskEngine, type BackgroundResult } from '@/lib/fish/backgroundRisk';
import { BACKGROUND_INDICATORS } from '@/lib/fish/backgroundIndicators';
import { accountResearchIndicators, researchChartSeries, researchIndicatorForKc, researchKcName } from '@/lib/researchIndicators';
import * as files from '@/lib/downloadTextFile';

const step=300000, start=Date.UTC(2026,0,1);
function observations(warmup=false) {
  const engine = new BackgroundRiskEngine();
  if(warmup) for(let i=14;i>0;i--) engine.warm({openTime:start-i*step,open:10,close:11,low:9,high:12,volume:13});
  return Array.from({length:3},(_,i)=>{
    const openTime = start + i * step;
    return engine.update({openTime,open:10,close:11,low:9,high:12,volume:13},
      {asOf:openTime+step,stopAtr:2,prior:{mae:2,breach:0.23,whipsaw:0.1,wickVar:3}});
  });
}
afterEach(()=>{cleanup();vi.restoreAllMocks();});

it('原生特征目录覆盖全部 18 项，缺失值和布尔值保留原始类型',()=>{
  const row=observations()[0];
  expect(BACKGROUND_FEATURES).toHaveLength(18);
  expect(BACKGROUND_FEATURES.map(f=>f.key).sort()).toEqual(Object.keys(row.features).sort());
  const window=extractWindow([],row.audit.asOf);
  for (const field of BACKGROUND_FEATURES) {
    const expected=row.features[field.key];
    const sample=computeFeatureValues(window,field,{backgroundResult:row});
    expect(sample.value).toBe(expected==null?null:Number(expected));
    expect(sample.vars.eventCount).toBe(row.audit.eventCount);
    expect(computeFeatureValue({...window,anchorMs:window.anchorMs-step},field,{backgroundResult:row})).toBeNull();
    expect(computeFeatureValue(window,field)).toBeNull();
  }
  for(const field of backgroundFeatureValues(row)) {
    expect(field.value).toBe(row.features[field.key]);
    expect(field.interval).toBe('5m');
    expect(field.label).toBeTruthy();
    expect(field.unit).toBeTruthy();
    expect(field.update).toBeTruthy();
  }
  expect(typeof row.features.bg_analog_is_novel).toBe('boolean');
  expect(row.features.bg_evt_wick_var99).toBeNull();
});

it('研究指标按收盘时间精确关联，无调查、缺 K、其他周期和未收盘点不借用未来值',()=>{
  const rows=observations(true);
  rows[2].features.bg_evt_wick_var99=2.5;
  rows[2].features.bg_evt_wick_es99=3.5;
  const bars=Array.from({length:4},(_,i)=>({timestamp:start+i*step, open:10,close:11,low:9,high:12,volume:13}));
  const available=accountResearchIndicators([]);
  for(const item of BACKGROUND_INDICATORS) {
    expect(available.filter(x=>x.id===item.id)).toEqual([item]);
    expect(researchIndicatorForKc(researchKcName(item.id))).toEqual(item);
    const samples = [rows[0],rows[2]];
    const {core,components}=researchChartSeries(bars,item,5,{backgroundResults:samples});
    expect(core[1]).toBeNull();
    expect(core[3]).toBeNull();
    const chart = [core[2],...item.components.map(key=>components?.[key][2])];
    const {features:f,audit}=rows[2];
    const expected = {
      IND_HAWKES_TOXICITY:[f.bg_hawkes_htr,2.5,f.bg_hawkes_pin_prob_1h],
      IND_EVT_WICK_ENVELOPE:[2.5*audit.atr!,3.5*audit.atr!,2*audit.atr!],
      IND_ANALOG_MAE_BAND:[f.bg_analog_mae_aci_post,f.bg_analog_mfe_q50,f.bg_analog_ess],
      IND_EB_SAFETY_SCORE:[audit.maeSafety,f.bg_analog_breach_prob_post,f.bg_inspector_risk_scalar],
    };
    expect(chart).toEqual(expected[item.id]);
    expect(researchChartSeries(bars,item,5).core).toEqual([null,null,null,null]);
    expect(researchChartSeries([bars[0],bars[2]],item,5,{backgroundResults:samples}).core).toEqual([null,null]);
  }
});

it('新币切换四组图表，回看时只导出所选时刻及以前的快照和审计字段',()=>{
  const results = observations(true);
  const save = vi.spyOn(files,'downloadTextFile').mockReturnValue('saved');
  render(<BackgroundRiskDetails symbol="TESTUSDT" method="sec_eb_shrinkage" peers={["ABC","DEF"]} skipped={["DEF"]} initialIndicator="IND_EB_SAFETY_SCORE" results={results} params={{holdBars:12}}/>);
  expect(screen.getByText('↓ 下插针 · 风险')).toBeVisible();
  expect(screen.getByLabelText('上下插针比')).toHaveTextContent('无读数');
  expect(screen.getByLabelText('上下插针差值')).toHaveTextContent('未满窗口');
  expect(screen.getByLabelText('完整窗口插针次数')).toHaveTextContent('未满窗口');
  expect(screen.getByText('↑ 上插针 · 正向观察')).toBeVisible();
  const select=screen.getByRole('combobox',{name:'背景调查指标'});
  expect(select).toHaveValue('IND_EB_SAFETY_SCORE');
  for(const item of BACKGROUND_INDICATORS) {
    fireEvent.change(select,{target:{value:item.id}});
    const group=screen.getByRole('region',{name:item.name});
    expect(within(group).getAllByRole('img').length).toBeGreaterThan(0);
    expect(group).not.toHaveTextContent(/NaN|Infinity|undefined/);
  }
  fireEvent.click(screen.getByText(/背景调查特征值 · 18 项/));
  expect(within(screen.getByRole('table',{name:'背景调查特征值'})).getAllByRole('row')).toHaveLength(19);
  fireEvent.click(screen.getByRole('button',{name:'上一根'}));
  fireEvent.click(screen.getByRole('button',{name:'导出调查记录'}));
  const report=JSON.parse(save.mock.calls[0][1]) as {results:BackgroundResult[]};
  expect(report).toMatchObject({symbol:'TESTUSDT',interval:'5m',method:'sec_eb_shrinkage',peers:['ABC','DEF'],skipped:['DEF'],params:{holdBars:12},asOf:results[1].audit.asOf});
  expect(report.results).toEqual(results.slice(0,2));
  expect(report.results[1].audit).toMatchObject({upDownPinRatio:null,upDownPinDifference:null,downEventCount:0,fullUpPinCount:null,fullDownPinCount:null,fullTotalPinCount:null});
});
