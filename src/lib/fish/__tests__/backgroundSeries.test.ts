import { expect, it } from 'vitest';
import { BACKGROUND_STEP as step, replayBackground } from '../backgroundSeries';
import { BACKGROUND_ALGORITHMS, defaultBackgroundConfig, backgroundMetricValue } from '../backgroundRegistry';
import { readBackgroundAt } from '../backgroundRuntime';
import type { FishReconstructionLoader } from '../reconstruction';

const epoch=1_800_000_000_000;
function history(n:number, shift:number){
  return Array.from({length:n},(_,i)=>{
    const open=100+Math.sin((i+shift)/4), close=open+.01;
    return {openTime:epoch+i*step,open,close,high:close+.08,low:open-.1-(i%23)**1.1/40,volume:30+i%7,
      fundingRate:i<300?0.0001:0.00014,takerBuyVolume:null,takerBuyQuoteVolume:null,quoteVolume:50,refClose:10};
  });
}
it('独立调查窗口和交易行情读取逐根一致，同币排除，未来数据不影响对照池、裁决或审计',async()=>{
  const config={...defaultBackgroundConfig(),symbol:'AAAUSDT',peers:['AAAUSDT','BBBUSDT']};
  const histories={AAAUSDT:history(760,2),BBBUSDT:history(760,4)};
  const first=epoch+730*step,last=epoch+734*step;
  const rows=replayBackground({config,first,last,histories});
  const load:FishReconstructionLoader=async(row,from,cut)=>histories[row.symbol as keyof typeof histories]
    .filter(bar=>bar.openTime>=from && bar.openTime<cut);
  const source={id:'sample',timeMs:first,timeLabel:'',symbol:'AAAUSDT',fallbackZone:''};
  const signal=new AbortController().signal;
  expect(rows).toHaveLength(5);
  for(const row of rows){
    expect(row.audit.prior?.asOf).toBe(row.audit.asOf);
    expect(row).toEqual(await readBackgroundAt(source,config,row.audit.asOf,load,signal));
  }
  histories.BBBUSDT[734].low=.01;
  histories.AAAUSDT[734].high=1e12;
  expect(JSON.stringify(replayBackground({config,first,last,histories}))).toBe(JSON.stringify(rows));
});
it('五个方法均可独立执行并输出其声明的变量，拒绝未收盘或缺口',()=>{
  const bars=history(520,0);
  const asOf=epoch+510*step;
  const context={asOf,stopAtr:2,prior:{asOf,mae:1.8,breach:.3,whipsaw:.1,wickVar:1.8}};
  for(const method of BACKGROUND_ALGORITHMS){
    const {result,values}=method.execute(bars,context);
    expect(Object.keys(values)).toEqual(method.metrics);
    for(const [key,value] of Object.entries(values)){
      expect(value).toBe(backgroundMetricValue(result,key));
      expect(value===null||Number.isFinite(value)).toBe(true);
    }
  }
  const config={...defaultBackgroundConfig(),symbol:'AAAUSDT'};
  const run=(end:number)=>replayBackground({config,first:asOf,last:end,histories:{AAAUSDT:bars}});
  expect(()=>run(asOf+1000)).toThrow();
  bars.splice(480,1);
  expect(()=>run(asOf)).toThrow(/连续/);
});
