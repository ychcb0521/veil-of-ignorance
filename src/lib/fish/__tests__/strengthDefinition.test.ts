import {expect,it} from 'vitest';
import {definitionKey,DIRECTIONAL_TWO_ADX_DEF} from '@/lib/deepDig/features';
import {fishStatistics} from '../algorithm';
import {qualityDefinition} from '../quality';
import {readStrength,strengthDefinition,makeStrengthDefinition} from '../strengthDefinition';
import {additionMetricTime,withFishDefinitionTime,withMetricSnapshotTime} from '../qualityAdditionMetric';

const metric='STRENGTH_CHANGE';
const time={strength:{source:DIRECTIONAL_TWO_ADX_DEF,metric:'avg_DIRECTIONAL_TWO_ADX_2',mode:'positive' as const,hours:'12',compareHours:'3',
  sourceTime:{interval:'15m' as const,window:'6',adxBars:'28',smoothBars:'1'}}};
it('累积强度可选读数，默认24小时双因素原值',()=>{
  const stats=fishStatistics(strengthDefinition).map(x=>x.name);
  expect(stats).toEqual(['结果','STRENGTH_RANK','STRENGTH_TOTAL','STRENGTH_PERCENTILE','STRENGTH_CHANGE','STRENGTH']);
  expect(readStrength(strengthDefinition)).toMatchObject({hours:24,mode:'net',metric:'DIRECTIONAL_TWO_ADX'});
});
it('捕捞和持仓冻结一致，内部参数自定义后可恢复和重编',()=>{
  const def=strengthDefinition;
  const snapshot={featureId:def.id,definitionKey:definitionKey(def),interval:def.interval,statistic:metric,
    cutoffMs:0,threshold:1,average:0,cbi2:0,startAverage:0,previousAverage:0};
  const capture=withFishDefinitionTime(def,metric,time);
  const saved=withMetricSnapshotTime({label:'累积强度',snapshot,metric},time);
  const applied=readStrength(qualityDefinition(saved.snapshot))!;
  expect(applied).toEqual(readStrength(capture));
  expect(applied).toMatchObject({hours:12,compareHours:3,mode:'positive',source:{interval:'15m'}});
  expect(applied.source.formula).toContain('BASE_VOLUME, 28, 1)');
  expect(applied.source.formula).toContain('avg(DIRECTIONAL_TWO_ADX, 1.5)');
  expect(additionMetricTime(saved.snapshot)).toEqual(time);
  expect(withMetricSnapshotTime(saved,time)).toEqual(saved);
  expect(withMetricSnapshotTime(saved,{}).snapshot.definitionKey).toBe(snapshot.definitionKey);
});
it('拒绝无效时长、嵌套和损坏的快照',()=>{
  const s=readStrength(strengthDefinition)!;
  expect(()=>makeStrengthDefinition({...s,source:strengthDefinition})).toThrow();
  expect(()=>makeStrengthDefinition({...s,hours:0})).toThrow();
  expect(()=>readStrength({...strengthDefinition,formula:'C'})).toThrow();
});
