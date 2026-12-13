import { backgroundMetricValue } from '../backgroundRegistry';
import { describe, expect, it } from 'vitest';
import {
  BackgroundRiskEngine, evaluateBackground, fuseBackground, medianBackgroundPrior, validateBackgroundParams,
  type BackgroundBar, type BackgroundContext, type BackgroundResult,
} from '../backgroundRisk';
import { covarianceFactor, distanceSquared, fitTail, gpdRisk, NeighborIndex, type StatePoint } from '../backgroundRiskMath';

const step=300_000;
const prior={mae:1.3,breach:.1,whipsaw:.05,wickVar:1.2};
const context=(i:number):BackgroundContext=>({asOf:(i+1)*step,stopAtr:2,prior});
function bars(n:number) {
  let seed=100;
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  let previous=100;
  return Array.from({length:n},(_,i):BackgroundBar=>{
    const open=previous,close=open+(random()-.5)*.8;
    previous=close;
    return {openTime:i*step,open,close,high:Math.max(open,close)+random(),low:Math.min(open,close)-random(),
      volume:random()*300};
  });
}
const flat=(index:number):BackgroundBar=>({openTime:index*step,open:100,high:100.5,low:99.5,close:100,volume:15});

describe('5m 纵向背景调查',()=>{
  it('未来任意极值及半根 K 不改变 18 项特征、审计与裁决，增量和单次严格一致',()=>{
    const source=bars(785);
    const t=704, c=context(t);
    const full=evaluateBackground(source,c);
    const truncated=evaluateBackground(source.slice(0,t+1),c);
    expect(Object.keys(full.features)).toHaveLength(18);
    expect(full).toStrictEqual(truncated);
    for (let i=t+1;i<source.length;i++) {
      source[i]={...source[i],high:1e14,low:1e-9,volume:1e20,fundingRate:6,openInterest:1e9};
    }
    expect(evaluateBackground(source,{...c,asOf:c.asOf+step-1})).toStrictEqual(full);
    const live=new BackgroundRiskEngine();
    let last:BackgroundResult;
    for (let i=0;i<=t;i++) last=live.update(source[i],context(i));
    expect(last!).toStrictEqual(full);
    expect(()=>live.update(source[t+1],c)).toThrow(/收盘/);
    expect(()=>live.update(source[t+2],context(t+2))).toThrow(/连续/);
    expect(()=>evaluateBackground(source,{...c,prior:{...prior,asOf:c.asOf+step}})).toThrow(/收盘时刻/);
    expect(()=>evaluateBackground(source,{asOf:c.asOf,stopDistance:0})).toThrow(/止损/);
  });

  it('极端连续插针保持分支比上界、概率及闭式递推，双向影线不混淆',()=>{
    const engine=new BackgroundRiskEngine({eta:.8,holdBars:36});
    const d=2**(-1/36);
    let state=0;
    for (let i=0;i<480;i++) {
      const open=100*1.4**i;
      const result=engine.update({...flat(i),open,close:open,high:open,low:open*.1},context(i));
      const {features:f,audit:a}=result;
      expect(a.eta).toBeLessThanOrEqual(.8);
      expect(a.alpha*a.meanMark*d/(1-d)).toBeCloseTo(.8,12);
      state=state*d+a.mark;
      expect(a.state).toBeCloseTo(state,9);
      expect(a.rho).toBeLessThan(1);
      expect(f.bg_hawkes_pin_prob_1h).toBeGreaterThanOrEqual(0);
      expect(f.bg_hawkes_pin_prob_1h).toBeLessThanOrEqual(1);
      const lambda=a.mu+a.alpha*d*state;
      expect(f.bg_hawkes_lambda).toBeCloseTo(lambda,10);
      let total=0, rate=lambda;
      for (let j=0;j<36;j++) {
        total+=rate;
        rate=a.mu/.2+a.rho*(rate-a.mu/.2);
      }
      expect(a.expectedPins).toBeCloseTo(total,9);
      if (i===479) expect(a.eventCount).toBeGreaterThan(460);
    }
    expect(()=>validateBackgroundParams({eta:.81})).toThrow(/eta/);
    const candles=Array.from({length:49},(_,i)=>flat(i));
    candles[48].low=93;
    expect(evaluateBackground(candles,context(48)).audit.eventCount).toBe(1);
    expect(evaluateBackground(candles,context(48),{direction:'short'}).audit.eventCount).toBe(0);
    expect(evaluateBackground(candles,context(48),{direction:'both'}).audit.eventCount).toBe(1);
  });

  it('标准指数超额 PWM 回到 ξ≈0 和 ES≈VaR+σ，退化分母、严格阈值和不足样本有保护',()=>{
    const excess=Array.from({length:2000},(_,i)=>-Math.log(1-(i+.5)/2000));
    const fit=fitTail([...Array(18_000).fill(0),...excess],.9);
    const tail=gpdRisk(fit,.99)!;
    expect(fit.k).toBe(2000);
    expect(Math.abs(fit.xi!)).toBeLessThan(.08);
    expect(tail.es).toBeCloseTo(tail.var+fit.sigma!,1);
    expect(gpdRisk({...fit,xi:0},.99)!.var).toBeCloseTo(fit.u+fit.sigma!*Math.log(10),9);
    expect(fitTail(Array(300).fill(1),.9)).toMatchObject({k:0,xi:null,sigma:null});
    expect(fitTail([...Array(300).fill(0),...excess.slice(0,25).map(x=>x*1e-6)],.9)).toMatchObject({xi:.85,sigma:1e-4});
  });

  it('病态矩阵经收缩和 Cholesky 求解，分块索引与穷举的去聚集结果完全一致',()=>{
    const candidates:StatePoint[]=Array.from({length:1573},(_,index)=>{
      const a=Math.sin(index);
      return {index,openTime:index*step,close:100,atr:1,mae:1,mfe:1,z:[a,2*a,0,1,Math.cos(index),a]};
    });
    const lookup=new NeighborIndex();
    for (const point of candidates) lookup.push(point,77);
    for (const dimension of [5,6]) {
      const factor=covarianceFactor(candidates,.1,dimension);
      expect(Array.from(factor.lower).every(Number.isFinite)).toBe(true);
      const z=candidates[730].z;
      const exhaustive=candidates.slice(77).map(point=>({point,d2:distanceSquared(z,point.z,factor)}))
        .filter(m=>m.d2<=(dimension===5?9.236:10.645))
        .sort((a,b)=>a.d2-b.d2||b.point.index-a.point.index);
      const selected:number[]=[];
      for(const m of exhaustive) {
        if (selected.every(index=>Math.abs(index-m.point.index)>=12)) selected.push(m.point.index);
        if(selected.length===30) break;
      }
      expect(lookup.nearest(z,factor,77,30,12).map(m=>m.point.index)).toEqual(selected);
    }
  });

  it('新币/未知状态自动回到同刻先验，缺先验不视为零风险，既有横截面红线优先',()=>{
    const input=bars(37);
    const result=evaluateBackground(input,context(36));
    expect(result.features).toMatchObject({
      bg_analog_is_novel:true,bg_analog_ess:0,bg_eb_shrinkage_weight:0,bg_analog_mae_aci_post:prior.mae,
      bg_analog_breach_prob_post:prior.breach,bg_analog_whipsaw_prob_post:prior.whipsaw,bg_evt_tail_xi:null,
      bg_analog_min_mdist:null,bg_inspector_risk_scalar:.75,
    });
    expect(result.audit.wickVarPost).toBe(prior.wickVar);
    expect(result.decision).toBe('REDUCE');
    expect(fuseBackground(result,{...context(36),hardReject:true})).toMatchObject({decision:'REJECT',features:{bg_inspector_risk_scalar:0}});
    expect(fuseBackground(result,{...context(36),prior:undefined})).toMatchObject({
      decision:'REDUCE',reason_codes:expect.arrayContaining(['MISSING_PRIOR']),features:{bg_analog_mae_aci_post:null},
    });
    expect(medianBackgroundPrior([result])).toBeUndefined();
    const odd=Array.from({length:500},(_,i)=>flat(i));
    odd[499].volume=1e10;
    expect(evaluateBackground(odd,context(499)).features.bg_analog_is_novel).toBe(true);
  });

  it('邻居标签全部已兑现；扫损反转须发生在不同 K 线上，满足间距与权重约束',()=>{
    const source=bars(1050);
    const idx=1049;
    const result=evaluateBackground(source,context(idx));
    const xs=result.audit.neighbors;
    expect(xs.length).toBeGreaterThan(10);
    expect(xs.reduce((s,x)=>s+x.weight,0)).toBeCloseTo(1,10);
    for (let i=0;i<xs.length;i++) {
      const k=xs[i].openTime/step;
      expect(k+24).toBeLessThanOrEqual(idx);
      expect(xs[i].distance**2).toBeLessThanOrEqual(9.236);
      for (let j=0;j<i;j++) expect(Math.abs(xs[j].openTime/step-k)).toBeGreaterThanOrEqual(12);
      let atr=0;
      for(let n=0;n<=k;n++){
        const b=source[n],ref=source[n-1]?.close??b.close;
        const tr=Math.max(b.high-b.low,Math.abs(b.high-ref),Math.abs(b.low-ref));
        const period=Math.min(n+1,14);
        atr=(atr*(period-1)+tr)/period;
      }
      const path=source.slice(k+1,k+25);
      const stop=2*(atr+1e-8);
      const first=path.findIndex(b=>b.low<=source[k].close-stop);
      expect(xs[i].breach).toBe(first!==-1);
      expect(xs[i].whipsaw).toBe(first>=0&&path.slice(first+1).some(b=>b.high>=source[k].close+1.5*stop));
    }
    expect(result.features.bg_analog_mae_aci_post).toBeCloseTo(prior.mae+(result.audit.mae!-prior.mae)*result.features.bg_eb_shrinkage_weight,11);
    expect(medianBackgroundPrior([result])).toMatchObject({mae:result.audit.mae,wickVar:result.audit.individualVar99,asOf:result.audit.asOf});
  });

  it('第六维只取可用历史，小时缓存不提前更新，ACI 只在真实 MAE 到期后更新',()=>{
    const source=bars(620);
    const engine=new BackgroundRiskEngine();
    const predictions:(number|null)[]=[];
    let alpha=.15, tailTime=0;
    for (let i=0;i<source.length;i++) {
      const r=engine.update({...source[i],fundingRate:i===619?null:Math.sin(i)*.001},context(i));
      predictions.push(r.audit.mae);
      if (r.audit.evtBar!==null) {
        if (tailTime!==0 && tailTime!==r.audit.evtBar) expect(r.audit.evtBar-tailTime).toBe(12*step);
        tailTime=r.audit.evtBar;
      }
      if (r.audit.realizedError!==null) {
        expect(predictions[i-24]).not.toBeNull();
        alpha=Math.min(.4,Math.max(.02,alpha+.02*(.15-r.audit.realizedError)));
      }
      expect(r.features.bg_aci_alpha).toBeCloseTo(alpha,12);
      if(i===618) expect(r.audit.dimensions).toBe(6);
      if(i===619) expect(r.audit.dimensions).toBe(5);
    }
    expect(alpha).not.toBe(.15);
  });

  it('30 天环形库滚动淘汰到期样本，热路径单标的 P99 < 15 ms',()=>{
    const source=bars(9470);
    const engine=new BackgroundRiskEngine({libraryBars:8640});
    const times:number[]=[];
    for(let i=0;i<source.length;i++) {
      if(i<9000) engine.warm(source[i]);
      else {
        const start=performance.now();
        const result=engine.update(source[i],context(i));
        times.push(performance.now()-start);
        expect(result.audit.neighbors.every(x=>x.openTime>=source[i-8640].openTime)).toBe(true);
      }
    }
    times.sort((a,b)=>a-b);
    expect(times[Math.floor(.99*times.length)]).toBeLessThan(15);
  },60_000);
});

describe('冷启动和审查边界',()=>{
  it('一根也可回退同刻先验，未满周期 ATR 和 VaR 保持缺失，先验红线不漏判',()=>{
    const cold=evaluateBackground([flat(0)],{asOf:step,stopDistance:1,prior});
    expect(cold.audit).toMatchObject({atr:null,atrLong:null,wick:null,stopAtr:null,maeSafety:null,evtValid:false});
    expect(cold.features).toMatchObject({bg_evt_tail_xi:null,bg_evt_wick_var99:null,bg_evt_wick_es99:null,bg_evt_safety_ratio:null,
      bg_analog_mae_aci_post:prior.mae,bg_analog_breach_prob_post:prior.breach,bg_analog_whipsaw_prob_post:prior.whipsaw,
      bg_eb_shrinkage_weight:0});
    expect(cold.reason_codes).toContain('ATR_WARMUP');
    expect(cold.decision).toBe('REDUCE');
    const red=fuseBackground(cold,{asOf:step,stopDistance:1,prior:{...prior,breach:.45}});
    expect(red.decision).toBe('REJECT');
    expect(red.reason_codes).toContain('ANALOG_MAE_BREACH');
    const all=bars(302);
    const e=new BackgroundRiskEngine();
    for(let i=0;i<all.length;i++){
      const r=e.update(all[i],context(i));
      if(i<13) expect(r.audit.atr).toBeNull();
      else expect(r.audit.atr).toBeGreaterThan(0);
      if(i<287) expect(r.audit.atrLong).toBeNull();
      if(i<300) expect(r.audit.evtValid).toBe(false);
      if(i===300) {
        expect(r.audit.evtValid).toBe(true);
        expect(r.audit.evtBar).toBe(301*step);
      }
    }
    expect(()=>evaluateBackground([],context(0))).toThrow(/缺少/);
  });

  it('极短自定义核、长核半衰与 1 小时固定概率独立，事件移出窗口不会抹去长核记忆',()=>{
    const short=new BackgroundRiskEngine({baseWindow:2,halfLife:1,slowHalfLife:12,holdBars:2});
    const reference=new BackgroundRiskEngine({baseWindow:2,halfLife:1,slowHalfLife:12,holdBars:12});
    const source=Array.from({length:41},(_,i)=>flat(i));
    source[25].low=95;
    let initial=0;
    for (let i=0;i<source.length;i++) {
      const r=short.update(source[i],context(i)),normal=reference.update(source[i],context(i));
      expect(r.features.bg_hawkes_pin_prob_1h).toBe(normal.audit.pinProbHold);
      if(i===25) {
        initial=r.audit.mark;
        expect(initial).toBeGreaterThan(1);
        expect(r.audit.pinProbHold).toBeLessThan(r.features.bg_hawkes_pin_prob_1h!);
      }
      if(i===37) {
        expect(r.audit.eventCount).toBe(0);
        expect(r.audit.state).toBeCloseTo(initial/4096,10);
        expect(r.audit.stateSlow).toBeCloseTo(initial/2,10);
      }
    }
  });

  it('空头的 MAE/MFE 与止损后反转按上影方向计算，同一根 K 不计反转',()=>{
    const source=Array.from({length:550},(_,i)=>flat(i));
    source[548].high=103; source[548].low=96;
    const short={direction:'short' as const,evalBars:1,neighbors:1,embargoBars:1,pinThreshold:10};
    // t=548 的均线、收盘、波动体制和常数历史不同，单独检验 t=547 处的预测兑现与触发路径。
    const constantATR={...short,atrPeriod:288};
    const r=evaluateBackground(source,{...context(548),stopAtr:1},constantATR);
    const hit=r.audit.neighbors[0];
    expect(hit.openTime).toBe(547*step);
    expect(hit.mae).toBeCloseTo(3,6);
    expect(hit.mfe).toBeCloseTo(4,6);
    expect(hit.breach).toBe(true);
    expect(hit.whipsaw).toBe(false);
    source[549].low=96;
    const delayed=evaluateBackground(source,{...context(549),stopAtr:1},{...constantATR,evalBars:2});
    expect(delayed.audit.neighbors[0].whipsaw).toBe(true);
  });

  it('持仓量变化的 24h Z 分数触发第六维，任一缺失平滑回退，单独 EVT 使用个体分位数',()=>{
    const all=bars(800).map((bar,i)=>({...bar,openInterest:100+i*.5+Math.sin(i)}));
    const r=evaluateBackground(all,{asOf:800*step,stopAtr:2},{evtQuantile:.975});
    expect(r.audit.dimensions).toBe(6);
    expect(Math.abs(r.audit.stateVector[5])).toBeLessThanOrEqual(4);
    expect(r.audit.wickVar).toBeLessThan(r.features.bg_evt_wick_var99!);
    expect(r.features.bg_evt_safety_ratio).toBeCloseTo(2/(r.features.bg_evt_wick_var99!+1e-8),10);
    expect(r.reason_codes).toContain('MISSING_PRIOR');
    expect(r.audit.wickVarPost).toBeNull();
    const withPrior=fuseBackground(r,context(799),{evtQuantile:.975});
    expect(withPrior.features.bg_evt_safety_ratio).toBeCloseTo(2/(withPrior.audit.wickVarPost!+1e-8),10);
    const missing=evaluateBackground([...all,flat(800)],context(800));
    expect(missing.audit.dimensions).toBe(5);
  });
});

describe('做多只防下插针，独立记录上插针正向信号',()=>{
  const sample=(high:number,low:number)=>[...Array.from({length:48},(_,i)=>flat(i)),{...flat(48),high,low}];
  it('相同振幅的上插针只触发正向读数，下插针才触发风暴红线',()=>{
    const params={stormProb:.01,pinReduce:.005,stormHtr:2};
    const up=evaluateBackground(sample(105,100),context(48),params);
    const down=evaluateBackground(sample(100,95),context(48),params);
    expect(up.audit).toMatchObject({upPin:true,upEventCount:1,eventCount:0,mark:0});
    expect(down.audit).toMatchObject({upPin:false,upEventCount:0,eventCount:1});
    expect(up.audit.upHtr).toEqual(down.features.bg_hawkes_htr);
    expect(up.audit.upProbability1h).toEqual(down.features.bg_hawkes_pin_prob_1h);
    expect(up.features.bg_hawkes_htr).toEqual(down.audit.upHtr);
    expect(up.reason_codes).not.toContain('HAWKES_PIN_STORM');
    expect(down.reason_codes).toContain('HAWKES_PIN_STORM');
    const hard=evaluateBackground(sample(105,100),{...context(48),hardReject:true},params);
    expect(hard.reason_codes).toContain('CROSS_SECTION_HARD_REJECT');
    expect(hard.decision).toBe('REJECT');
    expect(backgroundMetricValue(up,'bg_up_pin')).toBe(1);
    expect(backgroundMetricValue(down,'bg_up_pin')).toBe(0);
  });
  it('长实体、双长影与预热不足不误报，放宽占比后两侧同时触发也不相抵',()=>{
    const body=sample(105,100);body[48].close=105;
    expect(evaluateBackground(body,context(48)).audit).toMatchObject({upPin:false,eventCount:0});
    const two=sample(105,95);
    expect(evaluateBackground(two,context(48)).audit).toMatchObject({upPin:false,eventCount:0});
    const result=evaluateBackground(two,context(48),{minWickRatio:.45});
    expect(result.audit).toMatchObject({upPin:true,upEventCount:1,eventCount:1});
    expect(evaluateBackground(two,context(10)).audit.upPin).toBeNull();
    const expired=evaluateBackground([...two,flat(49),flat(50)],context(50),{minWickRatio:.45,baseWindow:2});
    expect(expired.audit).toMatchObject({upPin:false,upEventCount:0,eventCount:0});
  });
  it('保留旧做空、双向风险口径，且做多上插针读数与同参数上影独立计算一致',()=>{
    const source=sample(105,100);
    const long=evaluateBackground(source,context(48));
    for(const direction of ['short','both'] as const){
      const legacy=evaluateBackground(source,context(48),{direction});
      expect(legacy.audit.eventCount).toBe(1);
      expect(long.audit.upProbability1h).toBe(legacy.features.bg_hawkes_pin_prob_1h);
    }
  });
});

it('上下插针比只在完整预热后可读，三种风险方向共用相同的上下针定义',()=>{
  const sample=Array.from({length:2030},(_,i)=>flat(i));
  sample[13].low=90;
  sample[2001].high=110;
  sample[2028].high=110;
  for(const direction of ['long','short','both'] as const){
    const engine=new BackgroundRiskEngine({direction});
    for(const bar of sample.slice(0,2027)) engine.warm(bar);
    const early=engine.update(sample[2027],context(2027));
    expect(early.audit).toMatchObject({upEventCount:1,downEventCount:1,upDownPinRatio:null,upDownPinDifference:null});
    expect(early.audit).toMatchObject({fullUpPinCount:null,fullDownPinCount:null,fullTotalPinCount:null});
    expect(backgroundMetricValue(early,'bg_up_event_count')).toBe(1);
    expect(backgroundMetricValue(early,'bg_event_count')).toBe(direction==='both'?2:1);
    const full=engine.update(sample[2028],context(2028));
    expect(backgroundMetricValue(full,'bg_up_pin_count')).toBe(2);
    expect(backgroundMetricValue(full,'bg_down_pin_count')).toBe(1);
    expect(backgroundMetricValue(full,'bg_total_pin_count')).toBe(3);
    expect(full.audit).toMatchObject({upEventCount:2,downEventCount:1,upDownPinRatio:2});
    expect(backgroundMetricValue(full,'bg_up_down_pin_ratio')).toBe(2);
    expect(backgroundMetricValue(full,'bg_up_down_pin_difference')).toBe(1);
    expect(engine.update(sample[2029],context(2029)).audit).toMatchObject({fullUpPinCount:2,fullDownPinCount:0,fullTotalPinCount:2,downEventCount:0,upDownPinRatio:null,upDownPinDifference:2});
  }
  const zero=evaluateBackground(sample,context(19),{baseWindow:7});
  expect(zero.audit.upDownPinRatio).toBe(0);
  expect(zero.audit.upDownPinDifference).toBe(-1);
  expect(evaluateBackground(sample,context(20),{baseWindow:7}).audit).toMatchObject({fullUpPinCount:0,fullDownPinCount:0,fullTotalPinCount:0});
  const dual=sample.slice(0,21);
  dual[20]={...dual[20],high:115,low:85};
  expect(evaluateBackground(dual,context(20),{baseWindow:7,minWickRatio:.45,direction:'both'}).audit)
    .toMatchObject({fullUpPinCount:1,fullDownPinCount:1,fullTotalPinCount:2,eventCount:1});
  expect(evaluateBackground(sample,context(20),{baseWindow:7}).audit.upDownPinDifference).toBe(0);
  expect(evaluateBackground(sample,context(20),{baseWindow:7}).audit.upDownPinRatio).toBeNull();
});
