import {signedSums} from '@/lib/fish/cumulativeStrength';
import {strengthDefinition} from '@/lib/fish/strengthDefinition';
import { chartAmountFields } from '@/hooks/useBinanceData';
import { replayIndicatorBars } from '@/hooks/useReplayIndicatorHistory';
import { VOLUME_ADX } from '@/lib/volumeAdx';
import { EFFICIENCY_DEF,ABUNDANCE_DEF,MEMORY_DEF,MOMENTUM_ADX_DEFS, BSS_DEF, TWO_ADX_RETURN_DEF, DIRECTIONAL_TWO_ADX_DEF, PRICE_VADX_DEF, DIRECTIONAL_ADX_ATR_VD_DEF, DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF } from '@/lib/deepDig/features';
import { compileFishPreference } from '@/lib/fish/scanPlan';
import { evaluateFishProgram } from '@/lib/fish/algorithm';
import { mbiBars } from '@/lib/deepDig/__tests__/fixtures/mbiBars';
import {CLEAN_ACCELERATION_1116_ID,CLEAN_ACCELERATION_1116_NAME} from '@/lib/cleanAcceleration1116Chart';
import { SELLER_RETENTION_SPECS } from '@/lib/sellerRetention';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { IndicatorMenu, INDICATOR_CATALOG, CUSTOM_INDICATOR_GROUPS } from '@/components/IndicatorMenu';
import type { IndicatorConfig } from '@/components/CandlestickChart';
import { CUSTOM_INDICATOR_MAP, INDICATOR_COMPANIONS, indicatorCalcParams, registerCustomIndicators, visibleIndicatorCompanions } from '@/lib/customIndicators';
import { CUSTOM_RESEARCH_INDICATORS, researchChartSeries,accountResearchIndicators, GUARD_1115_CHART_ID, GUARD_PLUS_0_CHART_ID, IMPULSE_1115_CHART_ID } from '@/lib/researchIndicators';

const registered = vi.hoisted(() => new Map<string, any>());
vi.mock('klinecharts', () => ({ registerIndicator: (template: any) => registered.set(template.name, template) }));
registerCustomIndicators();
beforeEach(() => localStorage.clear());
const ids = ['DSP_VA', 'BSS', 'CBA', 'DSP_Z', 'CBI2', 'MBI', 'CTBA', 'NET_DRAWDOWN','NET_PERCENTILE','ADX_SIX', 'BSS100', 'BSS_MZ', 'BSS_VD', 'BSS_A', 'DBL5', 'DBL5_1H', 'DBL5_GUARD_PLUS', 'DBL5_DISTANCE', 'DBL5_WIDTH', 'DBL5_AGE', 'DBL5_1H_DISTANCE', 'DBL5_1H_WIDTH', 'DBL5_1H_AGE', 'SBS5M', 'SBS5M_QUALITY', 'SBS5M_DISTANCE', 'SBS5M_STEP', 'PRS6H', 'ATI6H', 'STATE', 'STATE2', 'CDI2', 'SELLER_CONTROL', 'DSS', 'CDA', 'CDA_1H', 'MBI_BEAR', 'CTBA_BEAR', 'MBI2', 'CTBA_12H', 'MBI2_BEAR', 'CTBA_12H_BEAR', ...SELLER_RETENTION_SPECS.map(s=>s.chartId)];
const name = (id: string) => INDICATOR_CATALOG.find(item => item.id === id)?.nameZh??accountResearchIndicators().find(item=>item.id===id)!.short;

describe('自制区的十个特征值', () => {
  it('两个净累积副图的时间及参考百分比各自保留',()=>{
    let saved:IndicatorConfig[]=[];
    function Menu(){
      const [items,set]=useState<IndicatorConfig[]>([]);
      return <IndicatorMenu open indicators={items} onClose={()=>{}} onIndicatorsChange={next=>{saved=next;set(next);}}/>;
    }
    render(<Menu/>);
    for(const id of ['NET_DRAWDOWN','NET_PERCENTILE'])fireEvent.click(screen.getByText(name(id)));
    const change=(label:string,value:string)=>{
      const input=screen.getByLabelText(label);
      fireEvent.change(input,{target:{value}});
      fireEvent.blur(input);
    };
    change(name('NET_DRAWDOWN')+' 参数','8');
    change(name('NET_DRAWDOWN')+' 滚动小时','4');
    change(name('NET_PERCENTILE')+' 参考百分比','72');
    const restored=JSON.parse(JSON.stringify(saved)) as IndicatorConfig[];
    const params=(id:string)=>indicatorCalcParams(CUSTOM_INDICATOR_MAP[id],restored.find(c=>c.type===id)!).slice(0,3);
    expect(params('NET_DRAWDOWN')).toEqual([8,4,55]);
    expect(params('NET_PERCENTILE')).toEqual([12,12,72]);
  });

  it('大盘与相对强度可同时开启，分别设定权重和窗口',()=>{
    let saved:IndicatorConfig[]=[];
    function Menu(){
      const [items,set]=useState<IndicatorConfig[]>([]);
      return <IndicatorMenu open indicators={items} onClose={()=>{}} onIndicatorsChange={next=>{saved=next;set(next);}}/>;
    }
    render(<Menu/>);
    const title='大盘带方向的两因素 ADX';
    const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
    fireEvent.click(screen.getByText(title));
    fireEvent.click(screen.getByText('相对大盘强度'));
    set(title+' 大盘加权','quote');
    set(title+' 副图读数','MKT_NET');
    set(title+' 净累积小时','12');
    set('相对大盘强度 副图读数','avg_MKT_ADX_2');
    set('相对大盘强度 大盘均值小时','6');
    expect(saved.find(i=>i.type==='fish-market-adx-v1')?.strength).toMatchObject({marketMetric:'MKT_NET',time:{strength:{hours:'12',market:{weight:'quote'}}}});
    expect(saved.find(i=>i.type==='fish-relative-adx-v1')?.strength).toMatchObject({marketMetric:'avg_MKT_ADX_2',time:{strength:{compareHours:'6',market:{weight:'equal'}}}});
  });
  it('累积强度默认百分位，四个副图开关和源指标可独立编辑',()=>{
    let saved:IndicatorConfig[]=[];
    function Menu(){
      const [items,set]=useState<IndicatorConfig[]>([]);
      return <IndicatorMenu open indicators={items} onClose={()=>{}} onIndicatorsChange={next=>{saved=next;set(next);}}/>;
    }
    render(<Menu/>);
    fireEvent.click(screen.getByText('累积强度'));
    const field=(n:string)=>screen.getByLabelText('累积强度 '+n);
    expect(field('排名百分位')).toBeChecked();
    for(const name of ['累积值','绝对排名','排名变化']){
      expect(field(name)).not.toBeChecked();fireEvent.click(field(name));
    }
    fireEvent.change(field('排名对比（小时前）'),{target:{value:'3'}});
    fireEvent.change(field('累积时长（小时）'),{target:{value:'12'}});
    fireEvent.change(field('源指标 平滑根数'),{target:{value:'7'}});
    fireEvent.click(field('排名百分位'));
    expect(saved[0].strength).toMatchObject({lines:{percentile:false,value:true,rank:true,change:true},
      time:{strength:{compareHours:'3',hours:'12'}}});
    for(const name of ['CS_VALUE','CS_RANK','CS_PERCENTILE','CS_CHANGE']){
      const figure=registered.get(name).figures[0];
      expect(figure.type).toBe('line');
      const color=(value:number)=>figure.styles({current:{indicatorData:{value}}}).color;
      if(name==='CS_VALUE'||name==='CS_CHANGE')expect(color(2)).not.toBe(color(-2));
      const result=registered.get(name).calc([{timestamp:0},{timestamp:5}],{extendData:{through:10,step:5,chartStep:5,
        points:{5:{value:-2,percentile:97,rank:3,change:5}}}});
      expect(result).toEqual([{value:({CS_VALUE:-2,CS_PERCENTILE:97,CS_RANK:3,CS_CHANGE:5} as Record<string,number>)[name]},{}]);
    }
  });
  it('keeps the three BSS averaging windows independent of each other and the raw periods', () => {
    const changed = vi.fn();
    const ids = ['BSS_MZ', 'BSS_VD', 'BSS_A'];
    const configs = ids.map((type, i) => ({type, period: [1, 3, 2][i], enabled: true}));
    render(<IndicatorMenu open indicators={configs} onClose={()=>{}} onIndicatorsChange={changed}/>);
    for (const [index, id] of ids.entries()) {
      const field = screen.getByLabelText(name(id)+' 均线时长 N（小时）');
      expect((field as HTMLInputElement).value).toBe('24');
      fireEvent.change(field, {target:{value:'12'}});
      fireEvent.blur(field);
      expect(changed.mock.lastCall![0]).toEqual(configs.map((config, i) => i === index ? {...config, avgHours:12} : config));
      for (const line of INDICATOR_COMPANIONS[id]) {
        expect(indicatorCalcParams(line.kcName, {...configs[index], avgHours:12}).slice(0,2)).toEqual([configs[index].period,12]);
      }
    }
  });
  it('keeps all required native chart smoothing parameters when editing the main period', () => {
    expect(indicatorCalcParams('MACD',{period:15})).toEqual([15,26,9]);
    expect(indicatorCalcParams('BOLL',{period:17})).toEqual([17,2]);
    expect(indicatorCalcParams('COPP_CUSTOM',{period:14})).toEqual([14,11,10]);
    expect(indicatorCalcParams('KDJ',{period:11})).toEqual([11,3,3]);
  });
  it.each([EFFICIENCY_DEF,ABUNDANCE_DEF,MEMORY_DEF,MOMENTUM_ADX_DEFS[0],DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF,{...BSS_DEF,chartCore:'BSS'}])('$short 三种累积副图逐项启用，与捕捞读数一致',def=>{
    const core=def.chartCore!,change=vi.fn();
    const initial={type:core,period:core==='BSS'?1:14,enabled:true,avgHours:12,showAverage2:false};
    const bars=mbiBars(2000,300000);
    const chart=bars.map(b=>({...b,timestamp:b.openTime,turnover:b.quoteVolume,takerBuyTurnover:b.takerBuyQuoteVolume}));
    render(<IndicatorMenu open indicators={[initial]} onClose={()=>{}} onIndicatorsChange={change}/>);
    expect(visibleIndicatorCompanions(initial)).toEqual([]);
    for(const {mode,label,suffix} of signedSums){
      fireEvent.click(screen.getByLabelText(def.short+' 显示 '+label));
      const config=change.mock.lastCall![0][0],key=core+'_'+suffix;
      expect(visibleIndicatorCompanions(config).map(x=>x.kcName)).toEqual([key]);
      const actual=registered.get(key).calc(chart,{calcParams:indicatorCalcParams(key,config)});
      const plan=compileFishPreference(strengthDefinition,{statistic:'STRENGTH',direction:'>',threshold:'0',constraints:[],
        time:{strength:{source:def,metric:core,mode,hours:'12',compareHours:'6'}}});
      const expected=evaluateFishProgram(bars,plan).value;
      const i=expected.findIndex((x,i)=>i>1500&&Number.isFinite(x));
      expect(i).toBeGreaterThan(1500);
      expect(actual[i].value).toBeCloseTo(expected[i],7);
    }
  });
  it.each([EFFICIENCY_DEF,ABUNDANCE_DEF,MEMORY_DEF,MOMENTUM_ADX_DEFS[0],MOMENTUM_ADX_DEFS[3],PRICE_VADX_DEF,DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF])('$short uses traded coins, independent S and both averages on the chart and in replay',def=>{
    const core=def.chartCore!;
    const change=vi.fn(), initial={type:core,period:14,enabled:true,avgHours:12};
    const shown=(item:typeof initial)=><IndicatorMenu open indicators={[item]} onClose={()=>{}} onIndicatorsChange={change}/>;
    const {rerender}=render(shown(initial));
    expect(screen.queryByLabelText(def.short+' 平滑跟随周期')).toBeNull();
    fireEvent.change(screen.getByLabelText(def.short+' 参数'),{target:{value:'7'}});
    rerender(shown(change.mock.lastCall![0][0]));
    expect(screen.getByLabelText(def.short+' 平滑根数')).toHaveValue(3);
    fireEvent.change(screen.getByLabelText(def.short+' 平滑根数'),{target:{value:'11'}});
    const config=JSON.parse(JSON.stringify(change.mock.lastCall![0][0]));
    expect(config).toEqual({...initial,period:7,smoothBars:11});
    const custom=def===TWO_ADX_RETURN_DEF;
    const ratio=def===EFFICIENCY_DEF||def===ABUNDANCE_DEF||def===MEMORY_DEF;
    if(ratio){
      for(const [label,value] of [['正量权重','2'],['负量权重','0.25'],['最小分母','3']]){
        rerender(shown(config));
        fireEvent.change(screen.getByLabelText(def.short+' '+label),{target:{value}});
        Object.assign(config,change.mock.lastCall![0][0]);
      }
    }
    if(custom){
      rerender(shown(config));
      expect(screen.getByLabelText(def.short+' 成交量权重')).toHaveValue(0.1);
      fireEvent.change(screen.getByLabelText(def.short+' 成交量权重'),{target:{value:'0.25'}});
      rerender(shown(change.mock.lastCall![0][0]));
      fireEvent.change(screen.getByLabelText(def.short+' 涨跌幅权重'),{target:{value:'4'}});
      Object.assign(config,change.mock.lastCall![0][0]);
      expect(config).toMatchObject({volumeWeight:0.25,returnWeight:4});
    }
    const warm=replayIndicatorBars(JSON.stringify([config]),60000);
    expect(warm).toBeGreaterThan(720+200);
    const bars=mbiBars(2000,60000).map(b=>({...b,quoteVolume:null,takerBuyQuoteVolume:null}));
    const chart=bars.map(b=>({...b,timestamp:b.openTime,researchSymbol:'ABCUSDT'}));
    const history={symbol:'ABCUSDT',step:60000,bars:chart.slice(1800-warm,1800)};
    for(const [i,key] of [core,core+'_AVG',core+'_AVG2'].entries()){
      const pane=registered.get(key);
      expect([pane.minValue,pane.maxValue]).toEqual([undefined,undefined]);
      const calcParams=indicatorCalcParams(key,config);
      expect(calcParams).toEqual([7,11,...(ratio?[2,.25,3,...(def===MEMORY_DEF?[14]:[])]:custom?[4,0.25]:[]),...(i?[12]:[])]);
      const actual=pane.calc(chart.slice(1800),{calcParams,extendData:history});
      const plan=compileFishPreference(def,{statistic:[core,'avg_'+core,'avg_'+core+'_2'][i],direction:'>',threshold:'0',constraints:[],
        time:{interval:'1m',adxBars:'7',smoothBars:'11',...(ratio?{returnWeight:'2',volumeWeight:'0.25',ratioFloor:'3'}:custom?{returnWeight:'4',volumeWeight:'0.25'}:{}),...(i?{window:'12'}:{})}});
      expect(plan.usesTaker).toBe(false);
      const expected=evaluateFishProgram(bars,plan).value;
      expect(actual[0].value).toBeCloseTo(expected[1800],7);
      expect(actual.at(-1).value).toBeCloseTo(expected.at(-1)!,8);
    }
  });
  it.each(VOLUME_ADX)('keeps $name and both averages aligned with the scanner under period changes',spec=>{
    const bars=mbiBars(1350).map(b=>({...b,takerBuyQuoteVolume:spec.three?b.takerBuyQuoteVolume:null}));
    const chartBars=bars.map(b=>({...b,timestamp:b.openTime,...chartAmountFields({quoteVolume:b.quoteVolume!,takerBuyQuoteVolume:b.takerBuyQuoteVolume??undefined},1,true)}));
    const config={type:spec.core,enabled:true,period:7,avgHours:12};
    expect(replayIndicatorBars(JSON.stringify([config]),60000)).toBeGreaterThanOrEqual(60*60);
    const def=spec.core.endsWith('_SMOOTH')?(spec.three?DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF:DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF):spec.three?DIRECTIONAL_ADX_ATR_VD_A_DEF:DIRECTIONAL_ADX_ATR_VD_DEF;
    const core=spec.core;
    for(const [i,key] of [core,core+'_AVG',core+'_AVG2'].entries()){
      const pane=registered.get(key);
      expect([pane.minValue, pane.maxValue]).toEqual([undefined, undefined]);
      const params=indicatorCalcParams(key,config);
      expect(params).toEqual([7,...(core.endsWith('_SMOOTH')?[7]:[]),...(i?[12]:[])]);
      const actual=pane.calc(chartBars,{calcParams:params});
      const plan=compileFishPreference(def,{statistic:[core,'avg_'+core,'avg_'+core+'_2'][i],direction:'>',threshold:'0',constraints:[],time:{adxBars:'7',...(i?{window:'12'}:{})}});
      const expected=evaluateFishProgram(bars,plan).value;
      expect(Number.isFinite(expected.at(-1))).toBe(true);
      expect(actual.at(-1).value).toBeCloseTo(expected.at(-1)!,8);
      if(spec.three)expect(pane.calc(chartBars.map(b=>({...b,takerBuyTurnover:undefined})),{calcParams:params}).at(-1)).toEqual({});
    }
  });
  it('uses hidden ADX history from the first candle without shifting the visible rows', () => {
    const step = 300000;
    const all = Array.from({length: 1350}, (_, i) => {
      const close = 100 + Math.sin(i / 10);
      return {timestamp: i * step, researchSymbol:'STARUSDT', high:close+1, low:close-1, close,volume:100+i%21,turnover:200+i%91,takerBuyTurnover:97};
    });
    for (const type of ['DIRECTIONAL_ADX','DIRECTIONAL_ADX_ATR','DIRECTIONAL_ADX_ATR_VD_A','DIRECTIONAL_ADX_ATR_VD','DIRECTIONAL_ADX_ATR_VD_A_SMOOTH','DIRECTIONAL_ADX_ATR_VD_SMOOTH','PRICE_VADX','DIRECTIONAL_TWO_ADX','TWO_ADX_RETURN','ADX_SIGNED_RETURN','ADX_SIGNED_RETURN_ATR','ADX']) {
      for (const name of [CUSTOM_INDICATOR_MAP[type], ...INDICATOR_COMPANIONS[type].map(c=>c.kcName)]) {
        const chart = registered.get(name);
        const calcParams = chart.calcParams;
        for (const start of [1000,700]) {
          const visible = all.slice(start);
          const history = {symbol:'STARUSDT',step,bars:all.slice(0,start)};
          const calc = (extendData:unknown) => chart.calc(visible,{calcParams,extendData});
          const rows = calc(history);
          expect(Object.values(rows[0]).some(Number.isFinite), name).toBe(true);
          expect(rows).toEqual(chart.calc(all,{calcParams}).slice(start));
          for (const invalid of [{symbol:'OTHER'}, {step:60000}, {bars:history.bars.slice(0,-1)}])
            expect(calc({...history,...invalid})[0]).toEqual({});
        }
      }
    }
  });
  it.each(VOLUME_ADX.slice(2))('locks and releases chart smoothing for $name',spec=>{
    const change=vi.fn(),initial={type:spec.core,period:14,enabled:true};
    const shown=(item:typeof initial)=><IndicatorMenu open indicators={[item]} onClose={()=>{}} onIndicatorsChange={change}/>;
    const {rerender}=render(shown(initial));
    const toggle=()=>fireEvent.click(screen.getByLabelText(spec.name+' 平滑跟随周期'));
    toggle();
    expect(change.mock.lastCall![0][0]).toEqual({...initial,smoothBars:14});
    rerender(shown(change.mock.lastCall![0][0]));
    fireEvent.change(screen.getByLabelText(spec.name+' 参数'),{target:{value:'7'}});
    expect(change.mock.lastCall![0][0]).toEqual({...initial,period:7,smoothBars:14});
    rerender(shown(change.mock.lastCall![0][0]));
    fireEvent.change(screen.getByLabelText(spec.name+' 平滑根数'),{target:{value:'1'}});
    const changed=change.mock.lastCall![0][0];
    expect(indicatorCalcParams(spec.core,changed)).toEqual([7,1]);
    rerender(shown(changed));
    toggle();
    expect(change.mock.lastCall![0][0]).toEqual({...initial,period:7});
  });
  it.each(VOLUME_ADX.slice(2))('uses enough 1m volume and RMA history for $name',spec=>{
    const config={type:spec.core,period:19,smoothBars:31,enabled:true,avgHours:24};
    const size=replayIndicatorBars(JSON.stringify([config]),60000);
    expect(size).toBeGreaterThan(3*1440+600);
    const all=mbiBars(size+1300,60000).map(b=>({...b,timestamp:b.openTime,researchSymbol:'STARUSDT',
      turnover:b.quoteVolume,takerBuyTurnover:b.takerBuyQuoteVolume}));
    for(const key of [spec.core,spec.core+'_AVG',spec.core+'_AVG2']){
      const pane=registered.get(key),calcParams=indicatorCalcParams(key,config);
      const history={symbol:'STARUSDT',step:60000,bars:all.slice(1000,1000+size)};
      const actual=pane.calc(all.slice(1000+size),{calcParams,extendData:history});
      expect(actual[0].value).toBeCloseTo(pane.calc(all,{calcParams})[1000+size].value,7);
    }
  });
  it('toggles ADX panes independently and applies the configured hours to both areas', () => {
    const onChange=vi.fn(), initial={type:'ADX',period:14,enabled:true};
    render(<IndicatorMenu open indicators={[initial]} onClose={()=>{}} onIndicatorsChange={onChange}/>);
    const label=name('ADX');
    for(const [button,flag,value] of [['原值','showRaw',false],['avg_x','showAverage',true],['avg_x_2','showAverage2',false]] as const){
      fireEvent.click(screen.getByLabelText(label+' 显示 '+button));
      expect(onChange.mock.lastCall![0][0]).toEqual({...initial,[flag]:value});
    }
    const hours=screen.getByLabelText(label+' 均线时长 N（小时）');
    expect(hours).toHaveValue(24);
    fireEvent.change(hours,{target:{value:'12'}});fireEvent.blur(hours);
    expect(onChange.mock.lastCall![0][0]).toEqual({...initial,avgHours:12});
    expect(visibleIndicatorCompanions({...initial,showAverage2:false})).toEqual([]);
    const data=Array.from({length:800},(_,i)=>{
      const close=100+Math.sin(i/11)*7+i/100;
      return {timestamp:i*300000,open:close,high:close+1,low:close-1,close};
    });
    for (const id of ['ADX_CUSTOM','ADX_AVG_CUSTOM','ADX_AVG2_CUSTOM']) {
      const stops=vi.fn(), fill=vi.fn(), fillText=vi.fn();
      const ctx={save:vi.fn(),restore:vi.fn(),beginPath:vi.fn(),rect:vi.fn(),clip:vi.fn(),fill,fillText,
        createLinearGradient:()=>({addColorStop:stops}),moveTo:vi.fn(),lineTo:vi.fn(),closePath:vi.fn(),setLineDash:vi.fn(),stroke:vi.fn()};
      expect(registered.get(id).draw({ctx,bounding:{width:100,height:100},visibleRange:{from:0,to:2},
        xAxis:{convertToPixel:(x:number)=>x*20},yAxis:{convertToPixel:(v:number)=>100-v,convertFromPixel:(y:number)=>100-y},
        indicator:{result:[{adx:20},{adx:30}]}})).toBe(true);
      expect(fill).toHaveBeenCalled();
      expect(fillText).toHaveBeenCalledWith('ADX 25',8,expect.any(Number));
      expect(stops).toHaveBeenCalledWith(0.75,expect.stringContaining('14,203,129'));
      expect(stops).toHaveBeenCalledWith(0.75,expect.stringContaining('246,70,93'));
    }
    const raw=registered.get('ADX_CUSTOM').calc(data,{calcParams:[14]}).map((r:{adx:number})=>r.adx);
    for (const h of [12,24]){
      const window=raw.slice(-12*h), quarter=window.length/4;
      const mean=(a:number[])=>a.reduce((s,v)=>s+v,0)/a.length;
      const weighted=[0,1,2,3].reduce((s,i)=>s+(i+1)*mean(window.slice(i*quarter,(i+1)*quarter)),0)/10;
      for(const [index,line] of INDICATOR_COMPANIONS.ADX.entries()){
        const params=indicatorCalcParams(line.kcName,{...initial,avgHours:h});
        const chart=registered.get(line.kcName);
        expect(chart.calc(data,{calcParams:params}).at(-1).adx).toBeCloseTo(index?weighted:mean(window),9);
        expect([chart.minValue, chart.maxValue]).toEqual([undefined, undefined]);
      }
    }
  });
  it('retains zero weight after adding ATR return alongside the original and restoring the chart',()=>{
    const original={type:'ADX_SIGNED_RETURN',period:14,returnWeight:2.5,enabled:true};
    const change=vi.fn();
    const menu=(indicators:IndicatorConfig[])=><IndicatorMenu open indicators={indicators} onClose={()=>{}} onIndicatorsChange={change}/>;
    const view=render(menu([original]));
    fireEvent.click(within(screen.getByRole('region',{name:'趋势强度'})).getByText('ADX-自制（ATR版）'));
    const configs=change.mock.lastCall![0];
    expect(configs).toMatchObject([original,{type:'ADX_SIGNED_RETURN_ATR',period:14,returnWeight:10}]);
    view.rerender(menu(configs));
    const weight=screen.getByLabelText('ADX-自制（ATR版） 涨跌幅权重');
    fireEvent.change(weight,{target:{value:'0'}});
    fireEvent.blur(weight);
    const restored=JSON.parse(JSON.stringify(change.mock.lastCall![0]));
    expect(restored[0]).toEqual(original);
    expect(restored[1].returnWeight).toBe(0);
    view.rerender(menu(restored));
    expect(screen.getByLabelText('ADX-自制（ATR版） 涨跌幅权重')).toHaveValue(0);
    const bars=mbiBars(500).map(b=>({...b,timestamp:b.openTime}));
    for(const suffix of ['','_AVG','_AVG2']){
      const key=restored[1].type+suffix;
      const params=indicatorCalcParams(key,restored[1]);
      expect(params[1]).toBe(0);
      expect(registered.get(key).calc(bars,{calcParams:params})).toEqual(
        registered.get('DIRECTIONAL_ADX_ATR'+suffix).calc(bars,{calcParams:suffix?[14,24]:[14]}));
    }
  });
  it('edits signed ADX independently and scores the return in percentage points', () => {
    const original = {type:'ADX', period:14, enabled:true};
    const change = vi.fn();
    const renderMenu = (configs: IndicatorConfig[]) =>
      <IndicatorMenu open indicators={configs} onClose={()=>{}} onIndicatorsChange={change}/>;
    const view = render(renderMenu([original]));
    fireEvent.click(within(screen.getByRole('region', {name:'趋势强度'})).getByText('ADX-自制'));
    const configs = change.mock.lastCall![0];
    expect(configs).toMatchObject([original, {type:'ADX_SIGNED_RETURN', period:14, returnWeight:10}]);
    view.rerender(renderMenu(configs));
    fireEvent.change(screen.getByLabelText('ADX-自制 参数'), {target:{value:'3'}});
    const updated = change.mock.lastCall![0];
    view.rerender(renderMenu(updated));
    fireEvent.change(screen.getByLabelText('ADX-自制 涨跌幅权重'), {target:{value:'2.5'}});
    const [standard, signed] = change.mock.lastCall![0];
    expect(standard).toEqual(original);
    const key = CUSTOM_INDICATOR_MAP[signed.type];
    const chart = registered.get(key);
    expect(indicatorCalcParams(key,signed)).toEqual([3,2.5]);
    const bars = [[100,96,99],[102,97,101],[103,94,96],[102,95,100],[94,91,92],[93,89,90],[92,87,88]]
      .map(([high,low,close])=>({high,low,close}));
    const run = (weight:number) => chart.calc(bars,{calcParams:[3,weight]});
    const raw = run(0);
    expect(raw.slice(0,5)).toEqual(Array.from({length:5},()=>({})));
    expect(raw[5].value).toBeCloseTo(-52.60997067,7);
    expect(run(10)[6].value).toBeCloseTo(-62.41413775 - 120,7);
    expect(run(2.5)[6].value).toBeCloseTo(raw[6].value - 30,8);
    const rising = bars.map((_,i)=>({high:101+i,low:99+i,close:100+i}));
    expect(chart.calc(rising,{calcParams:[3,10]})[6].value).toBeCloseTo(100+1000*(106/103-1),8);
    expect(chart.calc(bars.map(()=>bars[0]),{calcParams:[3,10]})[6].value).toBe(0);
    const color = (value:number)=>chart.figures[0].styles({current:{indicatorData:{value}}}).color;
    expect(color(10)).toContain('14,203,129');
    expect(color(-10)).toContain('246,70,93');
    expect(color(0)).toContain('132,142,156');
  });
  it.each([
    ['DIRECTIONAL_ADX','带方向的 ADX',6.666666667],
    ['DIRECTIONAL_ADX_ATR','带方向的 ADX（ATR版）',4.166666667],
  ] as const)('plots %s without the return term and keeps both average windows configurable', (type,label,value) => {
    const config = {type, period:2, enabled:true, avgHours:4, showAverage:true};
    render(<IndicatorMenu open indicators={[config]} onClose={()=>{}} onIndicatorsChange={vi.fn()}/>);
    expect(screen.getByLabelText(label+' 均线时长 N（小时）')).toHaveValue(4);
    expect(screen.queryByLabelText(/涨跌幅权重/)).toBeNull();
    const bars = [[101,99,100],[103,100,100],[102,99,101],[101,98,98],[100,97,97],[99,96,96],[98,95,95]]
      .map(([high,low,close], i)=>({high,low,close,timestamp:i*3600000}));
    const line = registered.get(CUSTOM_INDICATOR_MAP[type]);
    if (type==='DIRECTIONAL_ADX_ATR') {
      for (const key of [type, type+'_AVG', type+'_AVG2']) {
        const pane = registered.get(key);
        expect([pane.minValue, pane.maxValue], key).toEqual([undefined, undefined]);
      }
    }
    const rows = line.calc(bars, {calcParams:indicatorCalcParams(type,config)});
    expect(rows[3].value).toBeCloseTo(value);
    expect(rows[6].value).toBeLessThan(0);
    const tail = rows.slice(-4).map((row:{value:number})=>row.value);
    const panes = visibleIndicatorCompanions(config);
    expect(panes.map(p=>p.kcName)).toEqual([type+'_AVG',type+'_AVG2']);
    panes.forEach(({kcName},i)=>{
      const params = indicatorCalcParams(kcName,config);
      expect(params).toEqual([2,4]);
      const expected = tail.reduce((sum:number, v:number, j:number)=>sum+v*(i ? j+1 : 1),0)/(i ? 10 : 4);
      expect(registered.get(kcName).calc(bars,{calcParams:params}).at(-1).value).toBeCloseTo(expected,8);
    });
  });
  it.each([['ADX_SIGNED_RETURN','ADX-自制'],['ADX_SIGNED_RETURN_ATR','ADX-自制（ATR版）']])('averages %s using the chart interval and return weight', (type,title) => {
    const signed = { type, period: 3, returnWeight: 2.5, enabled: true };
    const change = vi.fn();
    render(<IndicatorMenu open indicators={[signed]} onClose={()=>{}} onIndicatorsChange={change}/>);
    const hours = screen.getByLabelText(title+' 均线时长 N（小时）');
    expect(hours).toHaveValue(24);
    fireEvent.change(hours, {target:{value:'2'}});
    fireEvent.blur(hours);
    const configured = change.mock.lastCall![0][0];
    expect(configured).toEqual({...signed, avgHours:2});
    for (const [label, flag, value] of [['原值','showRaw',false], ['avg_x','showAverage',true], ['avg_x_2','showAverage2',false]] as const) {
      fireEvent.click(screen.getByLabelText(title+' 显示 ' + label));
      expect(change.mock.lastCall![0][0]).toEqual({...signed, [flag]:value});
    }
    const companions = visibleIndicatorCompanions({...configured, showAverage:true});
    expect(companions.map(p => p.key)).toEqual([type+'#AVG', type+'#AVG2']);
    const bars = Array.from({length:30}, (_, i) => {
      const close = 100 + 5 * Math.sin(i / 2);
      return { timestamp:i * 15 * 60000, open:close, high:close+1, low:close-1, close };
    });
    const scores = registered.get(signed.type).calc(bars, {calcParams:[3, 2.5]}).map((row: {value?:number}) => row.value);
    const tail: number[] = scores.slice(-8);
    const expectedAvg = tail.reduce((sum, value) => sum + value, 0) / 8;
    const expectedWeighted = tail.reduce((sum, value, i) => sum + value * (1 + Math.floor(i / 2)), 0) / 20;
    companions.forEach(({kcName}, i) => {
      const calcParams = indicatorCalcParams(kcName, configured);
      expect(calcParams).toEqual([3, 2.5, 2]);
      const pane = registered.get(kcName);
      const rows = pane.calc(bars, {calcParams});
      const firstValue = i === 0 ? 5 : 11;
      expect(rows[firstValue - 1]).toEqual({});
      expect(rows[firstValue].value).toEqual(expect.any(Number));
      expect(rows.at(-1).value).toBeCloseTo(i === 0 ? expectedAvg : expectedWeighted, 9);
      expect([pane.minValue, pane.maxValue]).toEqual([undefined, undefined]);
    });
  });
  it('独立添加六段单线，保留旧均值和现有配置',()=>{
    const change=vi.fn();
    render(<IndicatorMenu open indicators={[]} onClose={()=>{}} onIndicatorsChange={change}/>);
    const group=screen.getByRole('region',{name:'24小时六段等权'});
    const id='FEATURE_six24-v1--adx-v1';
    fireEvent.click(within(group).getByText('ADX · 24小时六段等权'));
    expect(change.mock.lastCall![0][0]).toMatchObject({type:id,enabled:true});
    expect(visibleIndicatorCompanions(change.mock.lastCall![0][0])).toEqual([]);
    expect(registered.has(CUSTOM_INDICATOR_MAP[id])).toBe(true);
  });
  it('adds the six-block 5m direction curve as a single pane', () => {
    const change = vi.fn();
    render(<IndicatorMenu open indicators={[]} onClose={()=>{}} onIndicatorsChange={change}/>);
    fireEvent.click(within(screen.getByRole('region', {name:'趋势强度'})).getByText('带方向的 ADX · 24小时六段等权'));
    expect(change.mock.lastCall![0][0]).toMatchObject({type:'ADX_SIX',period:14,enabled:true});
    expect(visibleIndicatorCompanions(change.mock.lastCall![0][0])).toEqual([]);
  });
  it('adds the single-line ADX from the trend strength group', () => {
    const change = vi.fn();
    render(<IndicatorMenu open indicators={[]} onClose={()=>{}} onIndicatorsChange={change}/>);
    fireEvent.click(within(screen.getByRole('region', {name:'趋势强度'})).getByText('ADX 平均趋向指数'));
    expect(change.mock.lastCall![0][0]).toMatchObject({type:'ADX', period:14, enabled:true});
    const chart = registered.get(CUSTOM_INDICATOR_MAP.ADX);
    expect(chart.figures.map((f:{key:string})=>f.key)).toEqual(['adx']);
    const bars = Array.from({length:60}, (_,i)=>({open:i+1,high:i+2,low:i,close:i+1}));
    expect(chart.calc(bars,{calcParams:[14]}).at(-1)).toEqual({adx:100});
  });
  it('lets the user add the 1116 acceleration line as an independent 5m overlay', () => {
    const changed = vi.fn();
    render(<IndicatorMenu open indicators={[]} onClose={()=>{}} onIndicatorsChange={changed}/>);
    fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'), {target:{value:'纯净加速'}});
    const group = screen.getByRole('region', {name:'上涨形态'});
    fireEvent.click(within(group).getByText(CLEAN_ACCELERATION_1116_NAME));
    expect(changed.mock.lastCall?.[0]).toMatchObject([{type:CLEAN_ACCELERATION_1116_ID,period:5,enabled:true}]);
    const indicator = registered.get(CUSTOM_INDICATOR_MAP[CLEAN_ACCELERATION_1116_ID]);
    expect(indicator.shortName).toBe(CLEAN_ACCELERATION_1116_NAME);
    expect(indicator.figures.map((figure:{key:string})=>figure.key)).toEqual(['value']);
  });
  it('offers both 1115 components individually beside the combination and legacy DBL-5', () => {
    const changed = vi.fn();
    render(<IndicatorMenu open indicators={[{type:'DBL5',period:3,enabled:true},{type:'DBL5_GUARD_PLUS',period:3,enabled:true}]} onClose={()=>{}} onIndicatorsChange={changed}/>);
    expect(screen.getByText('DBL-5-5mins')).toBeInTheDocument();
    expect(screen.getByText('DBL-5-防守线+急拉线-1115')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'),{target:{value:'急拉线-1115'}});
    fireEvent.click(screen.getByText('DBL-5-急拉线-1115'));
    expect(changed.mock.lastCall?.[0].map((item:IndicatorConfig)=>item.type)).toEqual(['DBL5','DBL5_GUARD_PLUS',IMPULSE_1115_CHART_ID]);
    fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'),{target:{value:'防守线-1115'}});
    fireEvent.click(screen.getByText('DBL-5-防守线-1115'));
    expect(changed.mock.lastCall?.[0].map((item:IndicatorConfig)=>item.type)).toEqual(['DBL5','DBL5_GUARD_PLUS',GUARD_1115_CHART_ID]);
    expect(registered.get(CUSTOM_INDICATOR_MAP.DBL5).shortName).toBe('DBL-5-5mins');
    expect(registered.get(CUSTOM_INDICATOR_MAP.DBL5_GUARD_PLUS).shortName).toBe('DBL-5-防守线+急拉线-1115');
    expect(registered.get(CUSTOM_INDICATOR_MAP[IMPULSE_1115_CHART_ID]).shortName).toBe('DBL-5-急拉线-1115');
    expect(registered.get(CUSTOM_INDICATOR_MAP[IMPULSE_1115_CHART_ID]).figures.map((figure:{key:string})=>figure.key)).toEqual(['value']);
    expect(registered.get(CUSTOM_INDICATOR_MAP[GUARD_1115_CHART_ID]).figures.map((figure:{key:string})=>figure.key)).toEqual(['DBL5P_base']);
    expect(registered.get(CUSTOM_INDICATOR_MAP.DBL5_GUARD_PLUS).figures.map((figure:{key:string})=>figure.key)).toEqual(['DBL5P_base','DBL5P_impulse','value']);
  });
  it('adds the 5m impulse line independently and draws it only after the qualifying bar closes', () => {
    const changed = vi.fn();
    render(<IndicatorMenu open indicators={[{type:'DBL5', period:3, enabled:true}]} onClose={() => {}} onIndicatorsChange={changed}/>);
    fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'), { target: { value: '急拉线' } });
    fireEvent.click(screen.getByText('DBL-5-急拉线-0'));
    expect(changed.mock.lastCall?.[0]).toMatchObject([{ type: 'DBL5', enabled: true }, { type: 'IMPULSE_5M', enabled: true }]);
    fireEvent.click(screen.getByText('DBL-5-防守线+急拉线-0'));
    expect(changed.mock.lastCall?.[0]).toMatchObject([{ type: 'DBL5', enabled: true }, { type: GUARD_PLUS_0_CHART_ID, enabled: true }]);
    const bars = Array.from({length: 27}, (_, i) => ({timestamp: i * 300_000, open: 100, high: 100.2, low: 99.8,
      close: 100, turnover: 1000, takerBuyTurnover: 500}));
    bars[24] = {...bars[24], high: 101.35, low: 99.8, close: 101.3, turnover: 1800, takerBuyTurnover: 1100};
    bars[25] = {...bars[25], open: 101.3, high: 101.4, low: 100.5, close: 101.1};
    const calc = registered.get('IMPULSE_5M_CUSTOM').calc;
    expect(calc(bars.slice(0, 25)).at(-1)).toEqual({});
    const standalone = calc(bars);
    expect(standalone[25]).toEqual({ value: 99.8, confirmedAt: bars[25].timestamp });
    const combined = registered.get(CUSTOM_INDICATOR_MAP[GUARD_PLUS_0_CHART_ID]);
    expect(combined.shortName).toBe('DBL-5-防守线+急拉线-0');
    const rows = combined.calc(bars, {calcParams: [3]});
    expect(rows.map((row:Record<string,number>) => row.impulse5mValue)).toEqual(standalone.map((point:{value?:number}) => point.value));
    expect(rows.map((row:Record<string,number>) => row.impulse5mConfirmedAt)).toEqual(standalone.map((point:{confirmedAt?:number}) => point.confirmedAt));
    expect(calc(bars.map(bar => ({ ...bar, timestamp: bar.timestamp * 3 }))).every(point => point.value == null)).toBe(true);
  });
  it.each([['ATI-6H','ATI6H',1],['PRS-6H','PRS6H',.5]] as const)('%s 与 CDA 一样能添加原值、avg、avg₂并独立开关',(label,id,period)=>{
    const changed=vi.fn();function Menu(){const [items,setItems]=useState<IndicatorConfig[]>([]);return <IndicatorMenu open indicators={items} onClose={()=>{}} onIndicatorsChange={next=>{setItems(next);changed(next);}}/>;}
    render(<Menu/>);fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'),{target:{value:label}});
    fireEvent.click(screen.getByText(label));expect(changed.mock.lastCall![0]).toMatchObject([{type:id,period,enabled:true}]);
    expect(visibleIndicatorCompanions(changed.mock.lastCall![0][0]).map(p=>p.key)).toEqual([id+'#AVG2']);expect(screen.getByRole('button',{name:label+' 显示 avg_x_2'})).toHaveAttribute('aria-pressed','true');
    fireEvent.click(screen.getByRole('button',{name:label+' 显示 avg_x'}));expect(visibleIndicatorCompanions(changed.mock.lastCall![0][0])).toHaveLength(2);
    fireEvent.change(screen.getByLabelText(label+' 均线时长 N（小时）'),{target:{value:'12'}});fireEvent.blur(screen.getByLabelText(label+' 均线时长 N（小时）'));expect(changed.mock.lastCall![0][0].avgHours).toBe(12);
    const pane = registered.get(id+'_CUSTOM');
    expect([pane.minValue, pane.maxValue]).toEqual([undefined, undefined]);
    expect(registered.has(id+'_AVG_CUSTOM')).toBe(true);expect(registered.get(id+'_AVG_CUSTOM').calcParams[1]).toBe(24);expect(registered.get(id+'_AVG2_CUSTOM').calcParams[1]).toBe(24);
  });
  it('状态S版本2只出现在近2小时加权分组，独立添加并自适应纵轴，保留原S颜色',()=>{
    const changed=vi.fn();render(<IndicatorMenu open indicators={[]} onClose={()=>{}} onIndicatorsChange={changed}/>);
    const group=screen.getByRole('region',{name:'空方特征 · 版本2（近2小时加权）'});
    expect(screen.getAllByText('状态 S·版本2')).toHaveLength(1);fireEvent.click(within(group).getByText('状态 S·版本2'));
    expect(changed.mock.lastCall![0].at(-1)).toMatchObject({type:'FEATURE_state-v2',period:24,enabled:true});
    const reg=registered.get(CUSTOM_INDICATOR_MAP['FEATURE_state-v2']);expect([reg.minValue, reg.maxValue]).toEqual([undefined, undefined]);
    for(const [value,color] of [[.2,'#F6465D'],[.55,'#FFD600'],[.8,'#0ECB81']] as const)expect(reg.figures[0].styles({current:{indicatorData:{value}}}).color).toBe(color);
    const tooltip=reg.createTooltipDataSource({indicator:{result:[{value:.2}],calcParams:[24]},crosshair:{dataIndex:0},defaultStyles:{tooltip:{icons:[]}}});
    expect(tooltip.calcParamsText).toContain('近2h ×3');expect(tooltip.values[0].value.color).toBe('#F6465D');
  });
  it('SBS-5M 在结构组内添加价格主图，不生成价格均值或无效周期输入',()=>{
    const changed=vi.fn();function Menu(){const [items,setItems]=useState<IndicatorConfig[]>([]);return <IndicatorMenu open indicators={items} onClose={()=>{}} onIndicatorsChange={next=>{setItems(next);changed(next);}}/>;}
    render(<Menu/>);const group=screen.getByRole('region',{name:'台阶箱体支撑'});fireEvent.click(within(group).getByText('SBS-5M'));
    expect(changed.mock.lastCall[0]).toMatchObject([{type:'SBS5M',enabled:true}]);expect(INDICATOR_CATALOG.find(i=>i.id==='SBS5M').isOverlay).toBe(true);
    expect(visibleIndicatorCompanions(changed.mock.lastCall[0][0])).toEqual([]);expect(screen.queryByLabelText('SBS-5M 参数')).not.toBeInTheDocument();
    expect(within(group).getByText('5m · 定义参数')).toBeInTheDocument();expect(registered.has('SBS5M_CUSTOM')).toBe(true);
  });
  it('按 Deep dig 图示的顺序集中列出十项，均可添加；成交量分类不再混入这些特征值', () => {
    expect(INDICATOR_CATALOG.filter(item => item.category === 'custom').map(item => item.id)).toEqual(['fish-market-adx-v1','fish-relative-adx-v1','CUMULATIVE_STRENGTH',CLEAN_ACCELERATION_1116_ID,'IMPULSE_5M',IMPULSE_1115_CHART_ID,'DBL5_IMPULSE_1115_STATES',GUARD_PLUS_0_CHART_ID,GUARD_1115_CHART_ID, 'ADX', 'ADX_SIGNED_RETURN', 'ADX_SIGNED_RETURN_ATR', 'DIRECTIONAL_ADX', 'DIRECTIONAL_ADX_ATR', 'DIRECTIONAL_ADX_ATR_VD_A','DIRECTIONAL_ADX_ATR_VD','DIRECTIONAL_ADX_ATR_VD_A_SMOOTH','DIRECTIONAL_ADX_ATR_VD_SMOOTH','PRICE_VADX','VOLUME_EFFICIENCY','VOLUME_ABUNDANCE','VOLUME_MEMORY','MOMENTUM_ADX','MOMENTUM_BULL','MOMENTUM_BEAR','MOMENTUM_PN','MOMENTUM_NP','MOMENTUM_DIV','TREND_MATURITY','TREND_CUSUM','DIRECTIONAL_TWO_ADX','TWO_ADX_RETURN', ...ids]);
    const changed = vi.fn();
    render(<IndicatorMenu open indicators={[]} onClose={() => {}} onIndicatorsChange={changed} />);
    expect(screen.getByRole('button', { name: '自制区' })).toHaveAttribute('aria-pressed', 'true');
    for (const id of ids) { expect(screen.getByText(name(id))).toBeInTheDocument(); expect(CUSTOM_INDICATOR_MAP[id]).toBeTruthy(); }
    expect(screen.queryByText('成交量加权平均价')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '成交量' }));
    for (const id of ids) expect(screen.queryByText(name(id))).not.toBeInTheDocument();
    expect(changed).not.toHaveBeenCalled(); // 分类不改已有选择或参数。
  });

  it('自制区按三个模块分组；搜索后只保留命中的模块，选择状态不变', () => {
    const changed = vi.fn();
    render(<IndicatorMenu open indicators={[]} onClose={() => {}} onIndicatorsChange={changed} />);
    fireEvent.click(screen.getByRole('button', { name: '自制区' }));
    for (const group of CUSTOM_INDICATOR_GROUPS) {
      const section = screen.getByRole('region', { name: group.title });
      for (const id of group.ids) expect(within(section).getByText(name(id))).toBeInTheDocument();
    }
    fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'), { target: { value: 'DSS' } });
    expect(screen.getAllByRole('region')).toHaveLength(4);
    expect(screen.getByRole('region',{name:'24小时六段等权'})).toHaveTextContent('DSS');
    expect(screen.getByRole('region',{name:'空方特征 · 版本2（近2小时加权）'})).toBeInTheDocument();
    expect(screen.getByRole('region',{name:'卖方成果保留（独立副本）'})).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '与过去24 小时相比' })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('搜索指标 (MACD / RSI / BOLL ...)'), { target: { value: '买方状态恶化' } });
    expect(screen.getByText('DSS')).toBeInTheDocument();
    expect(screen.queryByText(INDICATOR_CATALOG.find(item => item.id === 'DSS')!.fullName!)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'DSS 说明' }));
    expect(screen.getByText(INDICATOR_CATALOG.find(item => item.id === 'DSS')!.fullName!)).toBeInTheDocument();
    expect(changed).not.toHaveBeenCalled();
  });

  it('恢复普通 DSP·a 的添加、调参和关闭，与 Z 版分别可选', () => {
    const changed = vi.fn();
    function Menu() {
      const [items, setItems] = useState<IndicatorConfig[]>([]);
      return <IndicatorMenu open indicators={items} onClose={() => {}} onIndicatorsChange={next => { setItems(next); changed(next); }} />;
    }
    render(<Menu />);
    fireEvent.click(screen.getByRole('button', { name: '自制区' }));
    fireEvent.click(screen.getByText(name('DSP_VA')));
    expect(changed.mock.lastCall![0][0]).toMatchObject({type:'DSP_VA'});
    fireEvent.change(screen.getByLabelText(name('DSP_VA')+' 参数'),{target:{value:'24'}});
    expect(changed.mock.lastCall![0][0].period).toBe(24);
    fireEvent.click(screen.getByText(name('DSP_VA')));
    expect(changed.mock.lastCall![0]).toEqual([]);
    fireEvent.click(screen.getByText(name('DSP_Z')));
    expect(changed.mock.lastCall![0][0]).toMatchObject({ type: 'DSP_Z', zscore: true });
    fireEvent.change(screen.getByLabelText(name('DSP_Z') + ' 参数'), { target: { value: '12' } });
    expect(changed.mock.lastCall![0][0].period).toBe(12);
    fireEvent.click(screen.getByText(name('DSP_Z')));
    expect(changed.mock.lastCall![0]).toEqual([]);
  });

  it('十项默认隐藏普通均值，avg 按钮只切换可见性，保留参数、原值和加权均值', async () => {
    const initial = ids.map(type => ({ type, period: 6, enabled: true }));
    const changed = vi.fn();
    function Menu() { const [items,setItems] = useState<IndicatorConfig[]>(initial); return <IndicatorMenu open indicators={items} onClose={() => {}} onIndicatorsChange={next => {setItems(next);changed(next)}}/>; }
    render(<Menu />); fireEvent.click(screen.getByRole('button',{name:'自制区'}));
    for(const id of ids.filter(id=>!id.startsWith('NET_')&&id!=='ADX_SIX'&&!id.startsWith('SBS5M')&&!id.startsWith('DBL5'))){
      // 大目录逐项点击时让出事件循环，避免阻塞测试进程的 RPC。
      await new Promise(resolve=>setTimeout(resolve,0));
      const ind=initial.find(i=>i.type===id)!;
      expect(visibleIndicatorCompanions(ind).some(c=>c.kcName.includes('_AVG_CUSTOM'))).toBe(false);
      expect(visibleIndicatorCompanions(ind).some(c=>c.kcName.includes('_AVG2_CUSTOM'))).toBe(true);
      const button=screen.getByRole('button',{name:name(id)+' 显示 avg_x'});
      expect(button).toHaveAttribute('aria-pressed','false');fireEvent.click(button);
      expect(button).toHaveAttribute('aria-pressed','true');
      const next=changed.mock.lastCall![0].find((i:IndicatorConfig)=>i.type===id);
      expect(next).toEqual({...ind,showAverage:true});
      expect(visibleIndicatorCompanions(next).length).toBe(visibleIndicatorCompanions(ind).length+1);
      fireEvent.click(button);expect(button).toHaveAttribute('aria-pressed','false');
      expect(changed.mock.lastCall![0].find((i:IndicatorConfig)=>i.type===id)).toEqual({...ind,showAverage:false});
    }
  }, 60000);

  it('原值、avg、avg₂ 可分别隐藏和恢复，调参不清除独立可见性', () => {
    const initial = { type: 'STATE', period: 24, avgHours: 12, enabled: true, showRaw: false, showAverage: true, showAverage2: false };
    const changed = vi.fn();
    function Menu() { const [items,setItems] = useState<IndicatorConfig[]>([initial]); return <IndicatorMenu open indicators={items} onClose={() => {}} onIndicatorsChange={next => {setItems(next);changed(next)}}/>; }
    render(<Menu />);
    for (const [label, field] of [['原值','showRaw'], ['avg_x','showAverage'], ['avg_x_2','showAverage2']] as const) {
      const button = screen.getByRole('button', {name: name('STATE') + ' 显示 ' + label});
      expect(button).toHaveAttribute('aria-pressed', String(initial[field]));
      fireEvent.click(button);
      expect(changed.mock.lastCall![0][0]).toEqual({...initial, [field]: !initial[field]});
      fireEvent.click(button);
    }
    fireEvent.change(screen.getByLabelText(name('STATE') + ' 均线时长 N（小时）'), {target: {value:'48'}});
    expect(changed.mock.lastCall![0][0]).toEqual({...initial, avgHours:48});
    expect(visibleIndicatorCompanions(initial).map(c=>c.kcName)).toEqual(['STATE_AVG_CUSTOM']);
    expect(visibleIndicatorCompanions({type:'DSP_Z',showRaw:false,showAverage:true,showAverage2:false}).map(c=>c.kcName)).toEqual(['DSP_Z_V_AVG_CUSTOM']);
  });

  it('标题栏拖动卡片并限制在视口内，关闭按钮不启动拖动', () => {
    const close = vi.fn();
    render(<IndicatorMenu open indicators={[]} onClose={close} onIndicatorsChange={() => {}} />);
    const header = screen.getByTitle('拖动标题栏移动卡片');
    const panel = header.parentElement!;
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 100, width: 384, height: 400, right: 484, bottom: 500, x: 100, y: 100, toJSON() {} });
    header.setPointerCapture = vi.fn();
    header.hasPointerCapture = () => false;
    const pointer = (type: string, x: number, y: number, target = header) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { pointerId: 1, button: 0, clientX: x, clientY: y });
      fireEvent(target, event);
    };
    pointer('pointerdown', 120, 120);
    pointer('pointermove', 220, 170);
    expect(panel.style.transform).toBe('translate(100px, 50px)');
    pointer('pointermove', -1000, -1000);
    expect(panel.style.transform).toBe('translate(-92px, -92px)');
    pointer('pointerup', -1000, -1000);
    pointer('pointermove', 500, 500);
    expect(panel.style.transform).toBe('translate(-92px, -92px)');
    pointer('pointerdown', 120, 120, header.querySelector('button')!);
    expect(header.setPointerCapture).toHaveBeenCalledTimes(1);
    fireEvent.click(header.querySelector('button')!);
    expect(close).toHaveBeenCalledOnce();
  });

  it('Z 版使用独立的原生副图名称，复用现有 Z 公式和均值，参数不串到普通版', () => {
    const data = Array.from({ length: 700 }, (_, i) => ({ timestamp: i * 300000, open: 100, high: 102, low: 98,
      close: 100 + Math.sin(i / 7), volume: 1000, turnover: 100000 + 1000 * Math.cos(i / 11), takerBuyTurnover: 50000 + 20000 * Math.sin(i / 13) }));
    const base = INDICATOR_COMPANIONS.DSP_VA, z = INDICATOR_COMPANIONS.DSP_Z;
    expect(new Set([...base, ...z].map(item => item.kcName)).size).toBe(6);
    for (let i = 0; i < z.length; i++) {
      const params = indicatorCalcParams(z[i].kcName, { period: 6, avgHours: 12 });
      const expectedParams = indicatorCalcParams(base[i].kcName, { period: 6, avgHours: 12, zscore: true });
      const actual = registered.get(z[i].kcName).calc(data, { calcParams: params });
      if (i === 0) {
        expect(params).toEqual(expectedParams);
        expect(actual).toEqual(registered.get(base[i].kcName).calc(data, { calcParams: expectedParams }));
      } else {
        expect(params.slice(0, 2)).toEqual([6, 12]);
        const spec = CUSTOM_RESEARCH_INDICATORS.find(item => item.id === 'DSP_Z')!;
        const expected = researchChartSeries(data, spec, 6, { averageHours: 12 })[i === 1 ? 'avg' : 'avg2'];
        expect(actual.map((row: {v?: number}) => row.v ?? null)).toEqual(expected);
      }
    }
    expect(indicatorCalcParams('DSP_V_CUSTOM', { period: 12 })).toEqual([12, 0, expect.any(Number), expect.any(Number)]);
    expect(indicatorCalcParams('DSP_Z_V_CUSTOM', { period: 6 })).toEqual([6, 1, expect.any(Number), expect.any(Number)]);
  });
});
it('CUSUM 两幅图共享 K，当前值和峰值独立于回撤百分比',()=>{
  let saved:IndicatorConfig[]=[];
  function Menu(){
    const [items,set]=useState<IndicatorConfig[]>([]);
    return <IndicatorMenu open indicators={items} onClose={()=>{}} onIndicatorsChange={next=>{saved=next;set(next);}}/>;
  }
  render(<Menu/>);
  fireEvent.click(screen.getByText('趋势累积 CUSUM'));
  const input=screen.getByLabelText('CUSUM 偏移 K');
  fireEvent.change(input,{target:{value:'5'}});
  fireEvent.blur(input);
  expect(saved[0].cusumK).toBe(5);
  const names=[CUSTOM_INDICATOR_MAP[saved[0].type],...visibleIndicatorCompanions(saved[0]).map(c=>c.kcName)];
  expect(names).toEqual(['TREND_CUSUM','TREND_CUSUM_DD']);
  for(const n of names){
    expect(indicatorCalcParams(n,saved[0])).toEqual([5]);
    expect(registered.get(n).figures.map((f:any)=>f.key)).toEqual(n.endsWith('DD')?['dd','level']:['peak','value']);
  }
});
it('趋势成熟度 ADX 独立启用、修改 K、还原且不改 CUSUM',()=>{
  let saved:IndicatorConfig[]=[];
  function Menu(){
    const [items,set]=useState<IndicatorConfig[]>([]);
    return <IndicatorMenu open indicators={items} onClose={()=>{}} onIndicatorsChange={next=>{saved=next;set(next);}}/>;
  }
  render(<Menu/>);
  for(const name of ['趋势累积 CUSUM','趋势成熟度 ADX'])fireEvent.click(screen.getByText(name));
  const id='TREND_MATURITY';
  expect(CUSTOM_INDICATOR_MAP[id]).toBe(id);
  expect(indicatorCalcParams(id,saved[1])).toEqual([5]);
  const input=screen.getByLabelText('成熟度偏移 K');
  fireEvent.change(input,{target:{value:'2.5'}});
  fireEvent.blur(input);
  const restored=JSON.parse(JSON.stringify(saved));
  expect(indicatorCalcParams(id,restored[1])).toEqual([2.5]);
  expect(indicatorCalcParams('TREND_CUSUM',restored[0])).toEqual([0]);
  expect(registered.get(id).figures.map((f:any)=>f.key)).toEqual(['peakRank','ageRank','value']);
});
