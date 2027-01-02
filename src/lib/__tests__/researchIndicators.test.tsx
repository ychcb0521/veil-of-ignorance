import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { KLineData } from 'klinecharts';
interface RegisteredChart {
  name:string;
  minValue?:number;
  maxValue?:number;
  precision:number;
  figures:{key:string}[];
  calcParams:number[];
  calc:(bars:KLineData[],indicator:{calcParams:number[]})=>Record<string,number>[];
  draw:(params:unknown)=>unknown;
  createTooltipDataSource:(params:unknown)=>{calcParamsText:string;values:{title:string;value:{text:string}}[]};
}
const mock = vi.hoisted(() => ({ refs: [] as number[], version: 0, request: vi.fn(), registered: new Map<string, RegisteredChart>() }));
vi.mock('@/lib/ati6hMarketData', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ati6hMarketData')>(), requestAti6hTickSize: vi.fn(),
}));
vi.mock('klinecharts', () => ({ registerIndicator: (d: RegisteredChart) => mock.registered.set(d.name, d) }));
vi.mock('@/lib/btcReference', () => ({ btcClosesAt: (times: number[]) => times.map((_, i) => mock.refs[i] ?? null), requestBtcReference: mock.request, btcReferenceVersion: () => mock.version }));
import { RESEARCH_INDICATORS, researchKcName, researchChartSeries, researchDefaultPeriod,researchIndicatorForFeature } from '@/lib/researchIndicators';
import { CUSTOM_INDICATOR_MAP, INDICATOR_COMPANIONS, indicatorCalcParams, registerCustomIndicators } from '@/lib/customIndicators';
import { BUILTIN_FEATURES, FEATURES_KEY, compileFeatureFormula, evaluateOnBars } from '@/lib/deepDig/features';
import { IndicatorMenu } from '@/components/IndicatorMenu';
import {sample as dblSample} from './fixtures/dblBars';
import {warm,impulse} from './fixtures/dbl5GuardPlusBars';
import {sbsComplete} from './fixtures/sbsBars';
import type { ResearchBar } from '@/lib/deepRsa/window';

function klines(n = 900, step = 300000): KLineData[] {
  let close = 100, btc = 50000;
  mock.refs = [];
  return Array.from({ length: n }, (_, i) => {
    const open = close; close *= Math.exp(0.001 * Math.sin(i * 0.27) + 0.0005 * Math.cos(i * 0.13));
    btc *= Math.exp(0.0003 * Math.sin(i * 0.19)); mock.refs.push(btc);
    const q = 10000 * (1.5 + Math.sin(i * 0.21));
    return { timestamp: i * step, open, high: Math.max(open, close) * 1.002, low: Math.min(open, close) * 0.998, close,
      volume: q / (close * (1 + 0.0005 * Math.sin(i))), turnover: q, takerBuyTurnover: q * (0.5 + 0.3 * Math.cos(i * 0.11)) };
  });
}
function researchBars(k: KLineData[]): ResearchBar[] { return k.map((d, i) => ({ openTime: d.timestamp, open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume!, quoteVolume: d.turnover!, takerBuyVolume: null, takerBuyQuoteVolume: d.takerBuyTurnover as number, refClose: mock.refs[i] })); }
const val = (vars: ReadonlyMap<string, number|ArrayLike<number>>, name: string, i: number) => { const v = vars.get(name); const x = typeof v === 'number' ? v : v?.[i]; return Number.isFinite(x) ? x : null; };
const saved = (defs: unknown[]) => localStorage.setItem('sim_anon_' + FEATURES_KEY, JSON.stringify(defs));
const accountFormula = (formula: string, x: string) => `${formula}\navg_${x} = avg(${x}, 24)\nm6 = avg(${x}, 6)\navg_${x}_3 = (m6 + 2 * ago(m6, 6) + 3 * ago(m6, 12) + 4 * ago(m6, 18)) / 10\navg_${x}_2 = (4 * m6 + 3 * ago(m6, 6) + 2 * ago(m6, 12) + ago(m6, 18)) / 10`;

beforeEach(() => { localStorage.clear(); mock.request.mockClear(); mock.version = 0; });
registerCustomIndicators();
it.each(['BSS100','BSS_MZ','BSS_VD','BSS_A'])('%s uses the selected lookback for both chart averages', id => {
  const bars = klines();
  const renderLine = (level: number, hours: number) => {
    const name = researchKcName(id, level);
    const params = indicatorCalcParams(name, {type:id, period:3, avgHours:hours});
    return mock.registered.get(name).calc(bars, {calcParams:params}).map((row:{value?:number}) => row.value);
  };
  if (id === 'BSS100') {
    for (const level of [0,1,2]) {
      const reg = mock.registered.get(researchKcName(id,level));
      expect([reg.minValue, reg.maxValue]).toEqual([undefined, undefined]);
    }
  }
  const raw = renderLine(0, 24);
  for (const hours of [12, 24, 48]) {
    expect(renderLine(0, hours)).toEqual(raw);
    const last = raw.slice(-hours*12) as number[];
    const mean = (values:number[]) => values.reduce((total,x)=>total+x,0) / values.length;
    const quarter = last.length / 4;
    const weighted = [0,1,2,3].reduce((total,i)=>total+(i+1)*mean(last.slice(i*quarter,(i+1)*quarter)),0)/10;
    expect(renderLine(1,hours).at(-1)).toBeCloseTo(mean(last), 9);
    expect(renderLine(2,hours).at(-1)).toBeCloseTo(weighted, 9);
  }
});

// Chart contracts are independent of the current registration metadata. DBL and
// SBS expose only raw data. The extra price lines are not average subcharts.
const dblIds=['DBL5','DBL5_DISTANCE','DBL5_WIDTH','DBL5_AGE'];
const hourlyDblIds=['DBL5_1H','DBL5_1H_DISTANCE','DBL5_1H_WIDTH','DBL5_1H_AGE'];
const sbsIds=['SBS5M','SBS5M_QUALITY','SBS5M_DISTANCE','SBS5M_STEP'];
const rawOnly=new Set(['NET_DRAWDOWN','NET_PERCENTILE','ADX_SIX',...dblIds,...hourlyDblIds,'DBL5_GUARD_PLUS',...sbsIds]);
const hourly=new Set([...hourlyDblIds,'CDA_1H']);
const overlayKeys:Record<string,string[]>={
  DBL5:['value','DBL5_upper','_DBL5_guard'],
  DBL5_1H:['value','DBL5_upper','_DBL5_guard'],
  DBL5_GUARD_PLUS:['DBL5P_base','DBL5P_impulse','value'],
  SBS5M:['value','SBS5M_box_top','SBS5M_invalidation_price','SBS5M_candidate_support_price'],
};

// Verify real (non-empty) chart outputs, using the original engine golden
// fixtures, so equality on uninitialized/empty series can never pass alone.
function fixtureChart(id:string,bars:ResearchBar[],tickSize:number) {
  const reg=mock.registered.get(researchKcName(id));
  const step=hourly.has(id)?3_600_000:300_000;
  // Fixture starts at t=0. Make the start explicit so DBL does not request prehistory.
  const candles=bars.map(({open,high,low,close,volume,quoteVolume},i)=>({
    timestamp:i*step,open,high,low,close,volume,turnover:quoteVolume??undefined,PRS6H_tick_size:tickSize,
    ...(id.startsWith('DBL5')?{researchSymbol:'TESTUSDT',DBL5_initialization_start:0}:{}),
  }));
  return reg.calc(candles,{calcParams:reg.calcParams});
}

it.each(['DBL5','DBL5_1H'])('%s 原生周期按第八根确认，台阶上移后破位断线',id=>{
  const bars=dblSample();
  const rows=fixtureChart(id,bars,1);
  expect(rows.map(row=>row.value??null)).toEqual([...Array(7).fill(null),...Array(6).fill(100),...Array(4).fill(102),null]);
  expect(rows[7].DBL5_upper).toBe(104);
  expect(rows[13].DBL5_upper).toBe(106);
  for (const key of ['_DISTANCE','_WIDTH','_AGE']) {
    const dimensions=fixtureChart(id+key,bars,1);
    expect(dimensions[7].value).toEqual(expect.any(Number));
    expect(dimensions[17].value).toBeUndefined();
  }
});

it('急拉图层保留防守线、急拉线及组合参考的独立数值',()=>{
  const rows=fixtureChart('DBL5_GUARD_PLUS',[...warm(),impulse()],0.01);
  // First 15 TRs are 100 ticks. Use the fixture's unmodified 14-bar Wilder ATR.
  const atr=[200,105,25,25,25].reduce((a,tr)=>(13*a+tr)/14,100);
  const defense=Math.floor(9935-atr)/100, raised=Math.floor(9995-0.5*atr)/100;
  expect(rows[20]).toMatchObject({DBL5P_base:defense,DBL5P_impulse:raised,value:raised});
});

it('SBS 图层确认后上移，失效后支撑和证据均断线',()=>{
  const bars=sbsComplete();
  const rows=fixtureChart('SBS5M',bars,0.1);
  expect(rows[35].value).toBeUndefined();
  expect(rows[36]).toMatchObject({value:100,SBS5M_box_top:104});
  expect(rows[45].value).toBe(104);
  for(const id of sbsIds){
    const series=fixtureChart(id,bars,0.1);
    expect(series[45].value).toEqual(expect.any(Number));
    expect(series[48].value).toBeUndefined();
  }
});

describe('Deep dig 公式、原值图层与均值副图', () => {
  it.each(RESEARCH_INDICATORS)('$id 按原生周期逐根匹配账号公式，各注册图层只乘一次显示倍数', template => {
    const def = BUILTIN_FEATURES.find(d => d.id === template.featureId)!;
    const item=researchIndicatorForFeature(def);
    const k=klines(900,hourly.has(item.id)?3_600_000:300_000);
    // Supply the same explicit, offline market identity and tick grid to both adapters.
    const dbl=item.id.startsWith('DBL5');
    if(dbl) {
      const start=item.id==='DBL5_GUARD_PLUS'?[...warm(),impulse()]:dblSample();
      k.forEach((bar,i)=>{
        const source=start[i]??bar;
        for(const key of ['open','high','low','close'] as const)bar[key]=Number(source[key].toFixed(2));
        bar.volume=source.volume;
        bar.researchSymbol='TESTUSDT';
        bar.PRS6H_tick_size=0.01;
        bar.DBL5_initialization_start=0;
      });
    }
    const formula = accountFormula(def.formula, item.core); saved([{ ...def, formula }]);
    const params=dbl?{...def,DBL5_tick_size:0.01,DBL5_symbol:'TESTUSDT',DBL5_initialization_start:0}:def;
    const expected = evaluateOnBars(researchBars(k), compileFeatureFormula(formula),params);
    const actual = researchChartSeries(k, item, item.period, { fetchReference: false });
    if (dbl || item.id==='CDA_1H') expect(actual.core.some(Number.isFinite)).toBe(true);
    for (const [series, name] of [[actual.core, item.core], [actual.avg, `avg_${item.core}`], [actual.avg2, `avg_${item.core}_2`]] as const) {
      if(item.id.startsWith('NET_') && name!==item.core){expect(series).toEqual([]);continue;}
      for (let i = 0; i < k.length; i++) {
        const x = val(expected.vars, name, i);
        if (x == null) expect(series[i]).toBeNull(); else expect(series[i]).toBeCloseTo(x * def.scale, 10);
      }
    }
    expect(!!('rawOnly' in template && template.rawOnly)).toBe(rawOnly.has(item.id));
    for (const level of [0, 1, 2]) {
      const reg = mock.registered.get(researchKcName(item.id, level));
      if(level>0 && rawOnly.has(item.id)) {
        expect(reg).toBeUndefined();
        continue;
      }
      expect(reg.figures.map((f:{key:string})=>f.key)).toEqual(overlayKeys[item.id]??['value']);
      const out = reg.calc(k, { calcParams: indicatorCalcParams(reg.name, {type:item.id,period:item.period}) });
      expect(out.map((row:{value?:number})=>row.value??null)).toEqual([actual.core,actual.avg,actual.avg2][level]);
    }
    if(hourly.has(item.id)) {
      const misaligned = k.map((bar,i)=>({...bar,timestamp:i*300_000}));
      expect(researchChartSeries(misaligned,item,item.period,{fetchReference:false}).core).toEqual(k.map(()=>null));
    }
  });

  it('所有均值副图自动适配可见范围，纯原值图不注册均值', () => {
    for (const name of ['BSS_AVG_CUSTOM', 'DSP_V_AVG_CUSTOM', 'DSP_Z_V_AVG_CUSTOM']) {
      const reg = mock.registered.get(name);
      expect(reg.minValue).toBeUndefined(); expect(reg.maxValue).toBeUndefined();
      expect(reg.precision).toBeGreaterThanOrEqual(8);
    }
    for (const item of RESEARCH_INDICATORS) {
      for (const level of [1, 2]) {
        const reg = mock.registered.get(researchKcName(item.id, level));
        if(rawOnly.has(item.id)) {
          expect(reg).toBeUndefined();
          continue;
        }
        expect([reg.minValue, reg.maxValue], item.id).toEqual([undefined, undefined]);
        expect(reg.precision).toBeGreaterThanOrEqual(8);
      }
    }
  });

  it('没有保存均值定义时，默认第一条为 24h 均值，第二条为近到远 4:3:2:1 分段均值，不做均值再平均', () => {
    const item = RESEARCH_INDICATORS.find(d => d.id === 'DSS')!, k = klines();
    // Transparent ramp: raw = 1,2,3,...; hand calculate complete non-overlapping 6h blocks.
    saved([{ ...BUILTIN_FEATURES.find(d => d.id === 'dss')!, formula: 'DSS = T / 300000 + 1' }]);
    const out = researchChartSeries(k, item, 1, { fetchReference: false });
    const mean = (from: number, to: number) => (from + to) / 2;
    expect(out.avg[899]).toBe(mean(613, 900));
    expect(out.avg2[899]).toBe((4 * mean(829, 900) + 3 * mean(757, 828) + 2 * mean(685, 756) + mean(613, 684)) / 10);
    expect(out.avg2[899]).toBeGreaterThan(out.avg[899]!);
    expect(out.avg2[0]).toBeNull(); // ago has no history; do not fabricate early blocks.
  });

  it('自定义两个均值按原式显示；改参数、公式或显示倍数即时失效缓存，实时原地更新和前缀计算正确', () => {
    const item = RESEARCH_INDICATORS.find(d => d.id === 'SELLER_CONTROL')!, k = klines();
    const def = { ...BUILTIN_FEATURES.find(d => d.id === item.featureId)!, formula: 'bc = C\navg_bc = avg(bc, 2)\navg_bc_2 = avg(bc, 1) * 3', scale: 2 };
    saved([def]);
    const p1 = indicatorCalcParams(researchKcName(item.id), { period: 6 });
    let out = researchChartSeries(k, item, 6, { fetchReference: false });
    expect(out.core.at(-1)).toBe(k.at(-1)!.close * 2);
    const old = out.core.at(-1); k[k.length - 1].close += 1;
    out = researchChartSeries(k, item, 6, { fetchReference: false }); expect(out.core.at(-1)).toBe(old! + 2);
    saved([{ ...def, scale: 4 }]);
    expect(indicatorCalcParams(researchKcName(item.id), { period: 6 })).not.toEqual(p1);
    expect(researchChartSeries(k, item, 6, { fetchReference: false }).core.at(-1)).toBe(k.at(-1)!.close * 4);
    const prefix = researchChartSeries(k.slice(0, 700), item, 6, { fetchReference: false });
    const all = researchChartSeries(k, item, 6, { fetchReference: false });
    expect(prefix.avg2).toEqual(all.avg2.slice(0, 700));
    saved([{ ...def, formula: 'bc = hl\navg_bc = hl + 1\navg_bc_2 = hl + 2' }]);
    expect(researchChartSeries(k, item, 12, { fetchReference: false }).avg2.at(-1)).toBe(28);
  });

  it('添加时沿用已保存的基线、半衰期及公式常数', () => {
    saved(BUILTIN_FEATURES.map(def => ({ ...def, halfLifeHours: 3.5, avgHours: 18.5, ...(def.id === 'dss' ? { formula: 'n = 2.5\nDSS = n' } : {}) })));
    // Check by ID: the catalog can be sorted independently from the saved bindings.
    const group=(ids:string[],period:number)=>Object.fromEntries(ids.map(id=>[id,period]));
    const expected={
      ...group(['BSS100','BSS_MZ','BSS_VD','BSS_A'],1),
      ...group([...dblIds,...hourlyDblIds,'DBL5_GUARD_PLUS'],3),
      ...group(sbsIds,6),
      NET_DRAWDOWN:3.5, NET_PERCENTILE:3.5, ADX_SIX:14, PRS6H:3.5, ATI6H:3.5,
      STATE:18.5, STATE2:18.5, CDI2:18.5, SELLER_CONTROL:3.5, DSS:2.5, CDA:3.5, CDA_1H:3.5,
      MBI_BEAR:25, CTBA_BEAR:576, MBI2:25*5/60, CTBA_12H:144, MBI2_BEAR:25*5/60, CTBA_12H_BEAR:144,
      CDI2_RETAIN:18.5, SELLER_CONTROL_RETAIN:3.5, DSS_RETAIN:1, MBI_BEAR_RETAIN:25,
      CTBA_BEAR_RETAIN:576, MBI2_BEAR_RETAIN:25*5/60, CTBA_12H_BEAR_RETAIN:144,
    };
    expect(RESEARCH_INDICATORS).toHaveLength(Object.keys(expected).length);
    expect(Object.fromEntries(RESEARCH_INDICATORS.map(item=>[item.id,researchDefaultPeriod(item)]))).toEqual(expected);
  });

  it('仅用到 CB 的定义请求本周期 BTC；BTC 版本进入原值和两个均值参数，并使三条序列重算', () => {
    const k = klines();
    const dss = RESEARCH_INDICATORS.find(d => d.id === 'DSS')!, cdi = RESEARCH_INDICATORS.find(d => d.id === 'CDI2')!;
    researchChartSeries(k, dss, 1); expect(mock.request).not.toHaveBeenCalled();
    const def = BUILTIN_FEATURES.find(d => d.id === 'cdi2')!;
    saved([{ ...def, formula: 'CDI2 = CB\navg_CDI2 = avg(CDI2, 1)\navg_CDI2_2 = avg(CDI2, 2)' }]);
    const before = researchChartSeries(k, cdi, 24); expect(mock.request).toHaveBeenCalledWith(0, 900 * 300000, 300000);
    const params = [0, 1, 2].map(level => indicatorCalcParams(researchKcName(cdi.id, level), { period: 24 }));
    mock.refs = mock.refs.map(v => v + 5); mock.version++;
    const after = researchChartSeries(k, cdi, 24);
    expect(after.core.at(-1)).toBe(before.core.at(-1)! + 5);
    expect(after.avg.at(-1)).toBeCloseTo(before.avg.at(-1)! + 5, 8);
    for (const level of [0, 1, 2]) expect(indicatorCalcParams(researchKcName(cdi.id, level), { period: 24 })).not.toEqual(params[level]);
    k.forEach(d => { d.timestamp *= 3; }); researchChartSeries(k, cdi, 24);
    expect(mock.request).toHaveBeenLastCalledWith(0, 900 * 900000, 900000);
  });

  it('菜单可搜索及添加每项，只有非原值专用图有两个均值副图，状态参数可编辑并移除', () => {
    const changed = vi.fn();
    const { rerender } = render(<IndicatorMenu open onClose={() => {}} indicators={[]} onIndicatorsChange={changed} />);
    for (const item of RESEARCH_INDICATORS) {
      expect(CUSTOM_INDICATOR_MAP[item.id]).toBe(researchKcName(item.id));
      expect((INDICATOR_COMPANIONS[item.id]??[]).map(c => c.kcName)).toEqual(rawOnly.has(item.id)?[]:[researchKcName(item.id, 1), researchKcName(item.id, 2)]);
      fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'), { target: { value: item.id } });
      fireEvent.click(screen.getByText(item.short));
      expect(changed.mock.lastCall![0].at(-1)).toMatchObject({ type: item.id, period: researchDefaultPeriod(item), enabled: true });
    }
    const item = RESEARCH_INDICATORS.find(i=>i.id==='STATE')!, active = [{ type: item.id, period: 24, enabled: true }];
    rerender(<IndicatorMenu open onClose={() => {}} indicators={active} onIndicatorsChange={changed} />);
    fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'), { target: { value: 'STATE' } });
    fireEvent.change(screen.getByLabelText(item.short + ' 参数'), { target: { value: '12' } });
    expect(changed.mock.lastCall![0][0].period).toBe(12);
    fireEvent.click(screen.getByText(item.short)); expect(changed.mock.lastCall![0]).toEqual([]);
    const rawState = mock.registered.get(researchKcName('STATE'));
    expect([rawState.minValue, rawState.maxValue]).toEqual([undefined, undefined]);
    const pixel = vi.fn(() => 40);
    const ctx = Object.fromEntries(['save', 'restore', 'setLineDash', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fillRect'].map(k => [k, vi.fn()]));
    for (const state of [true, false]) {
      const reg = mock.registered.get(researchKcName(state ? 'STATE' : 'CDI2'));
      reg.draw({ ctx, bounding: { width: 400, height: 80 }, yAxis: { convertToPixel: pixel } });
      expect(pixel).toHaveBeenLastCalledWith(state ? 0.6 : 0);
    }
  });
});

it('CTBA-12H auto-scales the visible range, displays real T/M/F and preserves missing values and stored precision', () => {
  const item = RESEARCH_INDICATORS.find(d => d.id === 'CTBA_12H')!, reg = mock.registered.get(researchKcName(item.id)), k = klines();
  expect([reg.minValue, reg.maxValue]).toEqual([undefined, undefined]);
  const series = researchChartSeries(k,item,144,{fetchReference:false});
  const result = reg.calc(k,{calcParams:[144,0,0]});
  for(const name of ['T','M','F']) expect(result.at(-1)[name]).toBe(series.components![name].at(-1));
  const last = structuredClone(result.at(-1));
  const tooltip = reg.createTooltipDataSource({indicator:{result,calcParams:[144,0,0]},defaultStyles:{tooltip:{icons:[]}},crosshair:{dataIndex:k.length-1}});
  expect(tooltip.calcParamsText).toContain('EMA 8/24'); expect(tooltip.calcParamsText).toContain('参数版本');
  expect(tooltip.values.map(v=>v.title)).toEqual(['CTBA-12H: ','T: ','M: ','F: ']);
  expect(result.at(-1)).toEqual(last);
  expect(reg.createTooltipDataSource({indicator:{result,calcParams:[144,0,0]},defaultStyles:{tooltip:{icons:[]}},crosshair:{dataIndex:0}}).values[0].value.text).toBe('—');
  const ctx=Object.fromEntries(['save','restore','setLineDash','beginPath','moveTo','lineTo','stroke','fillText'].map(key=>[key,vi.fn()]));
  const convertToPixel=vi.fn(()=>50);
  reg.draw({ctx,bounding:{width:600,height:100},yAxis:{convertToPixel}});
  expect(convertToPixel).toHaveBeenCalledWith(0); expect(ctx.fillText).toHaveBeenCalledWith('0｜综合均衡基准',8,46.5);
});

it.each(['MBI2_BEAR','CTBA_12H_BEAR'])('%s registers raw/avg/avg2, an adaptive axis and its own component tooltips',id=>{
  const item=RESEARCH_INDICATORS.find(i=>i.id===id)!,k=klines(1500),series=researchChartSeries(k,item,item.period,{fetchReference:false});
  if(!('components' in item))throw Error('Expected component metadata for '+id);
  for(const level of [0,1,2]){
    const reg=mock.registered.get(researchKcName(id,level));
    expect([reg.minValue, reg.maxValue]).toEqual([undefined, undefined]);
    const result=reg.calc(k,{calcParams:[item.period,0,0]});
    for(const name of item.components!)expect(result.at(-1)[name]).toBe(series.components![name].at(-1));
    const before=structuredClone(result.at(-1)),tooltip=reg.createTooltipDataSource({indicator:{result,calcParams:[item.period,0,0]},defaultStyles:{tooltip:{icons:[]}},crosshair:{dataIndex:k.length-1}});
    expect(tooltip.values).toHaveLength(4);expect(result.at(-1)).toEqual(before);
    if(id==='CTBA_12H_BEAR')expect(tooltip.calcParamsText).toContain('EMA 8/24');
  }
});

it.each(['NET_PERCENTILE','NET_DRAWDOWN'])('%s 只展示已收盘值，缓存随收线时刻更新', id=>{
  const item=RESEARCH_INDICATORS.find(i=>i.id===id)!;
  const data:KLineData[]=klines(2400).map((bar,i)=>({...bar,open:100+i,high:102+i,low:99+i,close:101+i,volume:100+i}));
  const end=data.at(-1)!.timestamp+300000;
  const calc=()=>researchChartSeries(data,item,12,{averageHours:12,fetchReference:false}).core.at(-1);
  const now=vi.spyOn(Date,'now').mockReturnValue(end-1);
  try{
    expect(calc()).toBeNull();
    now.mockReturnValue(end);
    expect(Number.isFinite(calc())).toBe(true);
    data.at(-1)!.cba2Closed=false;
    expect(calc()).toBeNull();
  }finally{now.mockRestore()}
});
