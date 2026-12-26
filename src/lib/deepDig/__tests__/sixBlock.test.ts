import {expect,it} from 'vitest';
import {accountFeatureDefs,withSixBlockFeatures} from '../../featureSource';
import {accountResearchIndicators,researchChartSeries,researchDefaultPeriod} from '../../researchIndicators';
import {compileFeatureFormula,evaluateOnBars,mergeFeatureDefs,newFeatureTemplate,saveFeatureDefinition,removedBuiltins,definitionKey} from '../features';
import {fishFeatureDefinitions} from '../../fish/features';
import {withFishDefinitionTime} from '../../fish/qualityAdditionMetric';
import {compileFishPreference} from '../../fish/scanPlan';
import {evaluateFishProgram} from '../../fish/algorithm';
import {groupDeepDigFeatures} from '../../customIndicatorGroups';
import {mbiBars} from './fixtures/mbiBars';

it('生成79个独立六段副图，旧定义与捕捞指纹不变，保存后不递归派生',()=>{
 const base=mergeFeatureDefs([]),all=withSixBlockFeatures(base),six=all.filter(d=>d.sixSourceId);
 expect(six).toHaveLength(79);
 expect(six.map(s=>s.sixSourceId)).toEqual(expect.arrayContaining(['volume-memory-v1','volume-abundance-v1','volume-efficiency-v1','momentum-adx-v1','momentum-adx-bull-v1','momentum-adx-bear-v1','momentum-adx-pn-v1','momentum-adx-np-v1','momentum-adx-div-v1','bss-100-v1','directional-adx-atr-v1','directional-adx-atr-vd-a-v1','directional-adx-atr-vd-v1','adx-signed-return-atr-v1','directional-adx-atr-vd-a-smooth-v1','directional-adx-atr-vd-smooth-v1','price-vadx-v1','directional-two-adx-v1','two-adx-return-v1']));
 expect(groupDeepDigFeatures(all).find(g=>g.key==='six24')?.items).toEqual(six);
 expect(accountFeatureDefs().filter(d=>d.sixSourceId)).toHaveLength(79);
 expect(fishFeatureDefinitions(all).filter(d=>!d.sixSourceId)).toEqual(fishFeatureDefinitions(base));
 expect(all.slice(0,base.length).map(definitionKey)).toEqual(base.map(definitionKey));
 const items=accountResearchIndicators(all);
 let saved:typeof all=[];
 for(const d of six){
   const item=items.find(i=>i.featureId===d.id);
   expect(item).toMatchObject({id:'FEATURE_'+d.id,rawOnly:true,core:d.chartCore});
   const plan=compileFishPreference(d,{statistic:'结果',threshold:'1',direction:'>',constraints:[]});
   expect(plan.unavailable).toBeUndefined();
   saved=saveFeatureDefinition(saved,d);
 }
 expect(withSixBlockFeatures(mergeFeatureDefs(saved))).toHaveLength(all.length);
 expect(removedBuiltins(saveFeatureDefinition(saved,{...six[0],removed:true})).some(d=>d.id===six[0].id)).toBe(true);
});
it.each([1,3,5,15])('匿名自定义原值 %i 分钟完整窗口、时间缺口和无效值',minutes=>{
 const step=minutes*60000,n=1440/minutes;
 const src={...newFeatureTemplate(1),formula:'_sixClock = C\nSIX24 = C\nC + 3',interval:(minutes+'m') as '5m'};
 const d=withSixBlockFeatures([src])[1];
 const bars=mbiBars(2*n+2,step);
 const calc=()=>evaluateOnBars(bars,compileFeatureFormula(d.formula),d).last as Float64Array;
 const out=calc();
 expect(out[n-2]).toBeNaN();
 let end=n,sum=0;
 for(const h of [45,45,90,180,360,720]){
   const block=bars.slice(end-h/minutes,end);
   sum+=block.reduce((a,b)=>a+b.close+3,0)/block.length;
   end-=h/minutes;
 }
 expect(out[n-1]).toBeCloseTo(sum/6,9);
 bars[n].close=NaN;
 expect(calc()[2*n-1]).toBeNaN();
 expect(Number.isFinite(calc()[2*n])).toBe(true);
 bars[n+2].openTime+=step;
 expect(calc()[2*n]).toBeNaN();
});
it('图表与捕捞同源，拒绝无法整分45分钟的图表',()=>{
 const d=accountFeatureDefs().find(d=>d.sixSourceId==='adx-v1')!;
 expect(()=>withFishDefinitionTime(d,'结果',{interval:'30m'})).toThrow();
 expect(withFishDefinitionTime(d,'结果',{interval:'15m'}).interval).toBe('15m');
 const item=accountResearchIndicators().find(i=>i.featureId===d.id)!;
 const plan=compileFishPreference(d,{threshold:'0',direction:'>',constraints:[]});
 const bars=mbiBars(plan.N);
 const data=bars.map(b=>({...b,timestamp:b.openTime}));
 const chart=researchChartSeries(data,item,researchDefaultPeriod(item),{fetchReference:false});
 const expected=evaluateFishProgram(bars,plan).average;
 expect(chart.core.at(-1)).toBeCloseTo(expected.at(-1)!,9);
 expect(researchChartSeries(data.map(b=>({...b,timestamp:b.timestamp*6})),item,14).core.at(-1)).toBeNull();
});
