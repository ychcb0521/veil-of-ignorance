import { getUserPrefix } from '@/lib/userStoragePrefix';
import { writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { signedAdx } from '@/lib/signedAdx';
import { displayAverage } from '@/lib/avgHighlight';

import { render, waitFor, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReplayKlineChart } from '@/components/journal/ReplayKlineChart';
import type { AnalysisChartAnnotations } from '@/components/CandlestickChart';
import type { KlineData } from '@/hooks/useBinanceData';

const mocks = vi.hoisted(() => ({
  annotations: [] as AnalysisChartAnnotations[],
  visibleRanges: [] as Array<{ start: number | null | undefined; end: number | null | undefined }>,
  datasets: [] as KlineData[][],
  throwOnRender: false,
}));

vi.mock('@/components/CandlestickChart', () => ({
  CandlestickChart: (props: {
    data: KlineData[];
    analysisAnnotations?: AnalysisChartAnnotations;
    analysisVisibleStartTime?: number | null;
    analysisVisibleEndTime?: number | null;
  }) => {
    if (mocks.throwOnRender) throw new Error('native chart crashed');
    if (props.analysisAnnotations) mocks.annotations.push(props.analysisAnnotations);
    mocks.datasets.push(props.data);
    mocks.visibleRanges.push({
      start: props.analysisVisibleStartTime,
      end: props.analysisVisibleEndTime,
    });
    return <div data-testid="mock-candlestick-chart" />;
  },
}));

function candle(time: number): KlineData {
  return {
    time,
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
    volume: 1,
  };
}

describe('ReplayKlineChart annotations', () => {
  beforeEach(() => {
    mocks.annotations.length = 0;
    mocks.visibleRanges.length = 0;
    mocks.datasets.length = 0;
    mocks.throwOnRender = false;
  });

  it.each([true,false])('only shows the reference cursor during playback and preserves real sale and mirror annotations (static=%s)', (fitAll) => {
    const sale={time:2000,price:1.2,shape:'square' as const,color:'#2B80FF',label:'全部卖出'};
    const mirror={time:1000,color:'#F0B90B',label:'镜像止盈成交'};
    const exit={time:2000,color:'#2B80FF',label:'主力·平仓'};
    render(<ReplayKlineChart klines={[candle(1000),candle(2000),candle(3000)]} currentTime={2500} intervalMs={1000} symbol="FIDAUSDT" fitAll={fitAll} markers={[sale]} verticalLines={[mirror,exit]}/>);
    const latest=mocks.annotations.at(-1)!;
    expect(latest.verticalLines?.some(line=>line.color==='rgba(240, 185, 11, 0.72)')).toBe(!fitAll);
    expect(latest.verticalLines).toEqual(expect.arrayContaining([mirror,exit]));
    expect(latest.markers).toEqual([sale]);
  });

  it('reports native chart rendering errors to an export worker instead of crashing the batch dialog', () => {
    const onError = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.throwOnRender = true;
    render(<ReplayKlineChart klines={[candle(1000)]} currentTime={1000} intervalMs={1000} symbol="BTCUSDT" onRenderError={onError} />);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'native chart crashed' }));
    consoleError.mockRestore();
  });

  it('用户手动标注的 leg 竖线会越过回放时间过滤，普通未来竖线仍隐藏', async () => {
    render(
      <ReplayKlineChart
        klines={[candle(1000), candle(2000), candle(3000), candle(4000)]}
        currentTime={1500}
        intervalMs={1000}
        symbol="BTCUSDT"
        verticalLines={[
          { time: 3000, color: '#002FA7', alwaysVisible: true, label: '主力·平仓' },
          { time: 4000, color: '#F0B90B', label: '未来普通线' },
        ]}
        fitAll
      />,
    );

    await waitFor(() => {
      expect(mocks.annotations.length).toBeGreaterThan(0);
    });

    const latest = mocks.annotations.at(-1);
    expect(latest?.verticalLines?.some(line => line.time === 3000 && line.label === '主力·平仓')).toBe(true);
    expect(latest?.verticalLines?.some(line => line.time === 3000 && line.alwaysVisible === true)).toBe(true);
    expect(latest?.verticalLines?.some(line => line.time === 4000 && line.label === '未来普通线')).toBe(false);
  });

  it('仅激活默认视口附近 K 线，同时把时间范围透传给初始视口', async () => {
    render(
      <ReplayKlineChart
        klines={Array.from({ length: 1000 }, (_, index) => candle(index * 1000))}
        currentTime={999_000}
        intervalMs={1000}
        symbol="BTCUSDT"
        fitAll
        initialVisibleStartTime={400_000}
        initialVisibleEndTime={500_000}
      />,
    );

    await waitFor(() => expect(mocks.visibleRanges.length).toBeGreaterThan(0));
    expect(mocks.visibleRanges.at(-1)).toEqual({ start: 400_000, end: 500_000 });
    expect(mocks.datasets.at(-1)?.length).toBe(341);
    expect(mocks.datasets.at(-1)?.[0].time).toBe(280_000);
    expect(mocks.datasets.at(-1)?.at(-1)?.time).toBe(620_000);
  });

  it('传给主图的旧战役 K 线时间轴始终严格递增且不重复', async () => {
    render(
      <ReplayKlineChart
        klines={[candle(3000), candle(1000), candle(2000), { ...candle(2000), close: 7 }]}
        currentTime={3000}
        intervalMs={1000}
        symbol="HIFIUSDT"
        fitAll
      />,
    );

    await waitFor(() => expect(mocks.datasets.length).toBeGreaterThan(0));
    expect(mocks.datasets.at(-1)?.map(item => item.time)).toEqual([1000, 2000, 3000]);
    expect(mocks.datasets.at(-1)?.[1].close).toBe(7);
  });
});

describe('STARUSDT 盘面预热', () => {
  const anchor = Date.parse('2026-12-18T16:25:00+08:00');
  const key = getUserPrefix()+'indicators';
  const config = (avgHours:number) => writePersistedStateRaw(key, JSON.stringify([
    {type:'DIRECTIONAL_ADX', enabled:true, period:14, showAverage2:true, avgHours},
    {type:'ADX_SIGNED_RETURN', enabled:true, period:5, returnWeight:10, avgHours},
  ]));
  function series(step:number, count:number, from:number) {
    return Array.from({length:count},(_,i)=>{
      const time=from+i*step;
      const close=100+Math.sin(time/step/7)+Math.cos(time/step/3);
      return {...candle(time),open:close,close,high:close+1,low:close-1};
    });
  }
  it.each([[5,24,1700],[1,48,30],[15,24,30]])('周期 %i 分，窗口 %i 小时，已有 %i 根前史，首根到十字线均对齐长历史', async (minutes,hours,prior)=>{
    const step=minutes*60000, start=anchor-195*step, end=start+320*step;
    const full=series(step,5400,start-5000*step);
    const base=full.slice(5000-prior);
    const fetcher=vi.fn(async (input:RequestInfo|URL)=>{
      const url=new URL(String(input));
      const lo=Number(url.searchParams.get('startTime')),hi=Number(url.searchParams.get('endTime'));
      expect(hi).toBeLessThan(base[0].time);
      const rows=full.filter(c=>c.time>=lo&&c.time<=hi).slice(0,1500);
      return new Response(JSON.stringify(rows.map(c=>[c.time,c.open,c.high,c.low,c.close,1])));
    });
    vi.stubGlobal('fetch',fetcher);
    config(hours);
    try {
      const view=render(<ReplayKlineChart klines={base} currentTime={anchor} intervalMs={step} symbol="STARUSDT"
        fitAll initialVisibleStartTime={start} initialVisibleEndTime={end}/>);
      const values=(rows:KlineData[],p:number,w:number)=>displayAverage(signedAdx(rows.map(b=>b.high),rows.map(b=>b.low),rows.map(b=>b.close),p,w),hours,'avg2',minutes);
      await waitFor(()=>expect(mocks.datasets.at(-1)![0].time).toBeLessThan(start-hours*3600000));
      const data=mocks.datasets.at(-1)!;
      expect(mocks.visibleRanges.at(-1)).toEqual({start,end});
      expect(data.at(-1)?.time).toBe(base.at(-1)?.time);
      expect(data.every((b,i)=>!i||b.time===data[i-1].time+step)).toBe(true);
      for (const [p,w] of [[14,0],[5,10]]) {
        const expected=values(full,p,w), actual=values(data,p,w);
        const index=data.findIndex(b=>b.time===start);
        for(let i=0;i<=320;i++) expect(actual[index+i]).toBeCloseTo(expected[5000+i],5);
      }
      if(prior===1700)expect(fetcher).not.toHaveBeenCalled();
      else expect(fetcher).toHaveBeenCalled();
      view.unmount();
    } finally { vi.unstubAllGlobals(); writePersistedStateRaw(key,'[]'); }
  });

  it('盘面开启指标后才补历史，切换标的时旧响应不可混入，不向上市前补造 K 线', async()=>{
    const step=300000, base=series(step,90,anchor);
    const requests: AbortSignal[]=[];
    const fetcher=vi.fn((_url:RequestInfo|URL,init?:RequestInit)=>{
      requests.push(init!.signal!);
      return requests.length===1 ? new Promise<Response>(()=>{}) : Promise.resolve(new Response('[]'));
    });
    vi.stubGlobal('fetch',fetcher);
    const pane=(symbol:string)=><ReplayKlineChart klines={base} currentTime={anchor} intervalMs={step} symbol={symbol}
      fitAll initialVisibleStartTime={anchor} initialVisibleEndTime={anchor+60*step}/>;
    const view=render(pane('STARUSDT'));
    try {
      expect(fetcher).not.toHaveBeenCalled();
      await act(async()=>{config(24);});
      await waitFor(()=>expect(requests).toHaveLength(1));
      view.rerender(pane('NEWUSDT'));
      await waitFor(()=>expect(requests).toHaveLength(2));
      expect(requests[0].aborted).toBe(true);
      expect(mocks.datasets.at(-1)).toEqual(base);
    } finally {view.unmount();vi.unstubAllGlobals();writePersistedStateRaw(key,'[]');}
  });
});
