import {createHash} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {serializeAccountBlob} from '@/lib/accountBlobCodec';
import {monitorArchiveFixture} from './monitorArchive.fixture';
import {copyQualityPlanTemplateAsFormal,formalFirst,qualityTemplateFileSha256,qualityTemplatePlanSha256} from '../qualityFormalTemplate';
import {activeQualityPlanTemplates,deleteQualityPlanTemplate,mergeQualityPlanTemplates,qualityPlanFromTemplate,renameQualityPlanTemplate,saveQualityPlanTemplate,type QualityPlanTemplate} from '../qualityPlanTemplates';
import {exactTemplateValue,qualityTemplateNames} from '../qualityTemplateNames';
import {planVersionChanges} from '../qualityPlanVersions';
import type {FishQualityStudy} from '../quality';

const beijing=(y:number,m:number,d:number,h:number,min=0)=>Date.UTC(y,m-1,d,h-8,min);
const SOURCE_AT=beijing(2026,12,11,21,21), COPY_AT=beijing(2026,12,12,10,40);
function catalog():FishQualityStudy{
  const study=saveQualityPlanTemplate(monitorArchiveFixture(),monitorArchiveFixture().sellPlans![0],'监测_20261211_A',SOURCE_AT);
  return study;
}
const source=(study:FishQualityStudy)=>activeQualityPlanTemplates(study)[0];

describe('copy as formal template',()=>{
  it('deep-copies the plan body verbatim and leaves the source template untouched',async()=>{
    const study=catalog(),src=source(study);
    delete src.holdingEdition;
    const original=structuredClone(study.planTemplates);
    const {study:next,template}=copyQualityPlanTemplateAsFormal(study,src.id,'监测_20261212_A',COPY_AT,'abc','tpl-formal');
    expect(study.planTemplates).toEqual(original);
    expect(next.planTemplates!.slice(0,-1)).toEqual(original);
    expect(next.planTemplates![0]).toBe(study.planTemplates![0]);
    expect(template).toMatchObject({id:'tpl-formal',name:'监测_20261212_A',savedAt:COPY_AT,updatedAt:COPY_AT,formal:true,holdingEdition:'new',
      copiedFrom:{id:src.id,name:'监测_20261211_A',displayName:'监测_20261211_A',fileSha256:'abc'}});
    expect(template.plan).not.toBe(src.plan);
    expect(exactTemplateValue(template.plan)).toBe(exactTemplateValue(src.plan));
    expect(template.plan.frozenVersions).toEqual(src.plan.frozenVersions);
    expect(await qualityTemplatePlanSha256(template)).toBe(await qualityTemplatePlanSha256(src));
    expect(planVersionChanges(template.plan)).toEqual([]);
    // 旧模板与新正式模板都能照常新建方案
    expect(qualityPlanFromTemplate(src,'p1').frozenVersions).toEqual(src.plan.frozenVersions);
    expect(qualityPlanFromTemplate(template,'p2').frozenVersions).toEqual(src.plan.frozenVersions);
  });
  it('accepts the requested name only when it equals the copy’s own date-ordinal display name',()=>{
    const study=catalog(),src=source(study);
    const {study:next,template}=copyQualityPlanTemplateAsFormal(study,src.id,'监测_20261212_A',COPY_AT,undefined,'tpl-formal');
    expect(qualityTemplateNames(next).names.get(template.id)?.name).toBe('监测_20261212_A');
    expect(qualityTemplateNames(next).names.get(src.id)?.name).toBe('监测_20261211_A');
    expect(()=>copyQualityPlanTemplateAsFormal(study,src.id,'监测_20261213_A',COPY_AT)).toThrow(/自动编号是「监测_20261212_A」/);
    expect(()=>copyQualityPlanTemplateAsFormal(study,src.id,'监测_20261211_A',COPY_AT)).toThrow(/重复/);
    expect(copyQualityPlanTemplateAsFormal(study,src.id,'正式 · 1211-A',COPY_AT).template.name).toBe('正式 · 1211-A');
  });
  it('refuses the name when another template already took that date ordinal, including deleted ones',()=>{
    const busy=saveQualityPlanTemplate(catalog(),monitorArchiveFixture().sellPlans![0],'早上另存',beijing(2026,12,12,9));
    const src=activeQualityPlanTemplates(busy).find(t=>t.name==='监测_20261211_A')!;
    expect(()=>copyQualityPlanTemplateAsFormal(busy,src.id,'监测_20261212_A',COPY_AT)).toThrow(/重复/);
    const other=activeQualityPlanTemplates(busy).find(t=>t.name==='早上另存')!;
    const deleted=deleteQualityPlanTemplate(busy,other.id,COPY_AT-1);
    expect(()=>copyQualityPlanTemplateAsFormal(deleted,src.id,'监测_20261212_A',COPY_AT)).toThrow(/自动编号是「监测_20261212_B」/);
  });
  it('keeps the formal marker through multi-device merge and rename, and lists formal templates first',()=>{
    const study=catalog(),src=source(study);
    const {study:next,template}=copyQualityPlanTemplateAsFormal(study,src.id,'监测_20261212_A',COPY_AT,undefined,'tpl-formal');
    const merged=mergeQualityPlanTemplates(study.planTemplates,next.planTemplates)!;
    expect(merged.find(t=>t.id==='tpl-formal')).toEqual(template);
    const renamed=renameQualityPlanTemplate({...next,planTemplates:merged},'tpl-formal','正式 A',COPY_AT+1);
    expect(renamed.planTemplates!.find(t=>t.id==='tpl-formal')).toMatchObject({formal:true,name:'正式 A'});
    const later=saveQualityPlanTemplate(next,monitorArchiveFixture().sellPlans![0],'更新的普通模板',COPY_AT+5);
    expect(formalFirst(activeQualityPlanTemplates(later)).map(t=>t.name)).toEqual(['监测_20261212_A','更新的普通模板','监测_20261211_A']);
  });
  it('fingerprints exactly the bytes the 导出 button downloads',async()=>{
    const src:QualityPlanTemplate=source(catalog());
    expect(await qualityTemplateFileSha256(src)).toBe(createHash('sha256').update(serializeAccountBlob(src)).digest('hex'));
  });
});
