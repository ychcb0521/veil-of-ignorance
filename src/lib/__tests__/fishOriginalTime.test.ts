import {it,expect} from 'vitest';
import {qualityFilterReadingKey,importQualityLibrary, newQualityStudy, qualityDisplayRows, qualityRunSamples, qualityMonitorRunSamples} from '@/lib/fish/quality';
import {preEntrySignal} from '@/lib/fish/preEntryMonitor';
import {prepareFilterTime} from '@/lib/fish/qualityFilterTime';
import {firstMatchFixture,SIGNAL_AT,MATCHED_AT} from '@/lib/fish/__tests__/qualityFirstMatch.fixture';
import {beginQualityFilterRound} from '@/lib/fish/qualityFilterLibrary';
import {qualityScreeningResults,screeningResultIndex,screeningRowResults} from '@/lib/fish/qualityScreeningResults';
import {filterDirectoryStudy,entryDirectoryStudy} from '@/lib/fish/qualityLibraryDirectory';
import {importQualityWorkspaceRows} from '@/lib/fish/qualityWorkspace';

it('same ticker and screening instant, two different original signals: keep both original signals in either order',()=>{
 const {library}=firstMatchFixture();
 const a=library.records[0], b=structuredClone(a);b.id='uai-match2'; b.sample.source.id='uai-new'; b.sample.source.timeMs+=600000; b.sample.enteredAt=b.sample.source.timeMs; b.startTime=b.sample.source.timeMs;
 const signals=[preEntrySignal(a)!,preEntrySignal(b)!];
 const results=[signals,[...signals].reverse()].map(s=>{
    const study=importQualityLibrary(newQualityStudy(SIGNAL_AT),s,MATCHED_AT,'pre-entry');
    study.independentFilters=true;study.sellPlans=[];study.selectedRowIds=qualityDisplayRows(study).map(r=>r.id);
    const prepared=prepareFilterTime(study,'signal','static');
    return {sources:study.samples.map(r=>r.source.preEntryMonitor?.sourceTime),eligible:prepared.eligible,skipped:prepared.skipped,
       filtering:qualityRunSamples(prepared.study).map(r=>r.staticTime?.at),monitoring:qualityMonitorRunSamples({...study,monitorTimeBasis:'signal'}).map(r=>r.enteredAt),
       byScreening:qualityMonitorRunSamples({...study,monitorTimeBasis:'screening'}).map(r=>r.enteredAt)}
 });
 expect(results[0].sources).toHaveLength(2);
 for(const result of results) {
   expect(result.monitoring.sort()).toEqual([SIGNAL_AT,SIGNAL_AT+600000]);
   expect(result.filtering.sort()).toEqual([SIGNAL_AT,SIGNAL_AT+600000]);
   expect(result.byScreening).toEqual([MATCHED_AT]);
 }
});

it('screening directory -> import into workspace -> keep both original signals',()=>{
 const {library}=firstMatchFixture();
 const a=library.records[0], b=structuredClone(a);b.id='match2'; b.sample.id='b-sample';b.sample.source.id='b-signal';b.sample.source.timeMs+=600000;b.sample.enteredAt=b.sample.source.timeMs;b.startTime=b.sample.source.timeMs;
 library.records.push(b);
 const selected=entryDirectoryStudy(library,library.rounds[0]);
 const imported=importQualityWorkspaceRows({...newQualityStudy(SIGNAL_AT),independentFilters:true,sellPlans:[]},selected,selected.selectedRowIds!);
 const prepared=prepareFilterTime(imported,'signal','static');
 expect(imported.samples).toHaveLength(2);expect(prepared.eligible).toBe(2);
 const one=selected.selectedRowIds!.slice(1);
 const single=importQualityWorkspaceRows({...newQualityStudy(SIGNAL_AT),independentFilters:true,sellPlans:[]},selected,one);
 expect(single.samples).toHaveLength(1);
 const again=importQualityWorkspaceRows(single,selected,selected.selectedRowIds!.slice(0,1));
 expect(qualityRunSamples(again)).toHaveLength(2);
 const index=screeningResultIndex(qualityScreeningResults(selected,library));
 expect(qualityDisplayRows(selected).map(row=>screeningRowResults(row,index).map(x=>x.record.id))).toEqual([[a.id],[b.id]]);
 const partial=prepareFilterTime({...imported,samples:imported.samples.map((r,i)=>i===0?{...r,counterfactualAt:MATCHED_AT}:r)},'counterfactual','screening');
 expect(partial.skipped).toBe(1);
 expect(qualityRunSamples(partial.study)).toHaveLength(1);
 const study=prepared.study;
 const filter={id:'f',enabled:true,label:'P',metric:'raw',direction:'>' as const,threshold:1,snapshot:firstMatchFixture().plan.snapshot};
 study.buyFilters=[filter];
 study.filterReadings=qualityRunSamples(study).map((r,i)=>({key:qualityFilterReadingKey(r,filter),value:i+2,at:r.staticTime!.at}));
 const lib=beginQualityFilterRound(study,study,MATCHED_AT)!.study.filterLibrary!;
 const reopened=filterDirectoryStudy(lib,lib.rounds.at(-1)!);
 const readings=new Map(reopened.filterReadings!.map(r=>[r.key,r.value]));
 expect(qualityRunSamples(reopened).map(r=>readings.get(qualityFilterReadingKey(r,reopened.buyFilters![0])))).toEqual([2,3]);
 const subset=prepareFilterTime({...imported,selectedRowIds:one},'signal','static');
 expect(qualityRunSamples(subset.study).map(r=>r.staticTime?.at)).toEqual([SIGNAL_AT+600000]);
});
