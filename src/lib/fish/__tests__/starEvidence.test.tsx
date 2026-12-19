import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { FishTrendEvidence } from '@/components/FishTrendEvidence';
import { FishAlgorithmCard } from '@/components/FishAlgorithmCard';
import { CBI2_DEF } from '@/lib/deepDig/features';
import type { ResearchBar } from '@/lib/deepRsa/window';
import { compileFishProgram, evaluateFishProgram } from '../algorithm';
import { captureCardDefinition, freezeCaptureDefinition } from '../captureDefinition';
import { STAR_EVIDENCE_DEFS } from '../starEvidence';
import { compileEvidencePreference } from '../scanPlan';
import type { FishSniffRole } from '../sniffRoles';

const ratio = 'star-volume-1h-1m-v1';
const rise = 'star-rise-6h-1m-v1';
const bars = (count: number): ResearchBar[] => Array.from({length:count}, (_,i)=>({
  openTime:i*60_000, open:100, high:120, low:80, close:100, volume:1,
  quoteVolume:0.1, takerBuyVolume:null,
}));
const definition = (id:string)=>STAR_EVIDENCE_DEFS.find(d=>d.id===id)!;
const settings = { direction:'>' as const, statistic:'结果', threshold:1, constraints:[] };

it('量比精确使用前 23 小时成交额的小时均值，等于 1 时不通过', ()=>{
  const plan=compileFishProgram(definition(ratio), settings, 'evidence');
  expect(plan).toMatchObject({warm:1440, step:60_000, scale:1, usesTaker:false, compiled:{usesAmounts:true, usesBtc:false}});
  const series=bars(1440);
  const read=()=>evaluateFishProgram(series,plan);
  expect(read().average.at(-1)).toBe(1);
  expect(read().condition.at(-1)).toBe(0);
  series.at(-1)!.quoteVolume=0.10000001;
  expect(read().condition.at(-1)).toBe(1);
  series.forEach((b,i)=>b.quoteVolume=i>=1380?10:5);
  expect(read().average.at(-1)).toBe(2);
  series[0].quoteVolume=undefined;
  expect(read().average.at(-1)).toBeNaN();
  series.forEach((b,i)=>b.quoteVolume=i>=1380?10:0);
  expect(read().average.at(-1)).toBeNaN();
  expect(evaluateFishProgram(series.slice(1),plan).average.at(-1)).toBeNaN();
});

it('六小时涨幅用首分钟开盘和最后收盘计算百分数，不取前一根收盘', ()=>{
  const plan=compileFishProgram(definition(rise), {...settings,threshold:0}, 'evidence');
  expect(plan).toMatchObject({warm:360, step:60_000, scale:1, unit:'%', compiled:{usesAmounts:false}});
  const series=bars(361);
  series[0].close=80;
  series[1].close=120;
  const read=()=>evaluateFishProgram(series,plan);
  expect(read().condition.at(-1)).toBe(0);
  series.at(-1)!.close=103;
  expect(read().average.at(-1)).toBeCloseTo(3,12);
  expect(read().condition.at(-1)).toBe(1);
  expect(evaluateFishProgram(series.slice(2),plan).average.at(-1)).toBeNaN();
});

it('专属证据可以冻结恢复，拒绝公式、周期、倍率及所用序列的更改', ()=>{
  for(const id of [ratio,rise]){
    const def=definition(id);
    const frozen=JSON.parse(JSON.stringify(freezeCaptureDefinition(def)));
    expect(captureCardDefinition({featureId:id,frozen})).toEqual(def);
    for(const patch of [{formula:'C'},{interval:'5m' as const},{scale:100}])
      expect(()=>freezeCaptureDefinition({...def,...patch})).toThrow();
    expect(()=>compileEvidencePreference(def,{direction:'>',constraints:[],threshold:'1',statistic:'C'})).toThrow();
  }
});

it('仅在证据菜单显示，带入默认值和冻结公式，保留门槛编辑及删换', ()=>{
  const card={id:'p',featureId:CBI2_DEF.id,enabled:true,pref:{direction:'>' as const,threshold:'1',constraints:[]}};
  const defs=[CBI2_DEF];
  let last:FishSniffRole;
  function Editor(){
    const [role,set]=useState<FishSniffRole>({id:'r',name:'甲',combination:'and',evidence:{mode:'and',cards:[card]}});
    last=role;
    return <>
      <FishAlgorithmCard card={card} defs={defs} locked={false} index={1} onChange={()=>{}} onDelete={()=>{}}/>
      <FishTrendEvidence roles={[role]} defs={defs} locked={false} onChange={set}/>
    </>;
  }
  render(<Editor/>);
  const primary=screen.getByLabelText('捕捞算法');
  const selector=screen.getByLabelText('甲 证据 1 特征值');
  const threshold=()=>screen.getByLabelText('甲 证据 1 阈值') as HTMLInputElement;
  for (const [featureId,value] of [[ratio,'1'],[rise,'0']]){
    expect(within(primary).queryByRole('option',{name:new RegExp(definition(featureId).name)})).toBeNull();
    expect(within(selector).getByRole('option',{name:new RegExp(definition(featureId).name)})).not.toBeDisabled();
    fireEvent.change(selector,{target:{value:featureId}});
    expect(threshold().value).toBe(value);
    const selected=last!.evidence!.cards[0];
    expect(selected.frozen?.definition.id).toBe(featureId);
    expect(selected.pref).toMatchObject({direction:'>',statistic:'结果',threshold:value});
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(threshold(),{target:{value:'1.7'}});
    expect(threshold().value).toBe('1.7');
    expect(screen.queryByLabelText('甲 证据 1 K 线周期')).toBeNull();
    expect(screen.queryByLabelText('甲 证据 1 详细参数')).toBeNull();
    expect((selector as HTMLSelectElement).selectedOptions[0].label).toBe(definition(featureId).name);
  }
  fireEvent.change(selector,{target:{value:CBI2_DEF.id}});
  expect(last!.evidence!.cards[0].frozen).toBeUndefined();
});
