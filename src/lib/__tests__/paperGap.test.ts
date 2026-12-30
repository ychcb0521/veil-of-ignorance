import {makeDbl5Sell} from '../fish/qualityDbl5Sell';
import {it,expect} from 'vitest';
import {a5Gap,gapDecision,gapIdentity,paperSize} from '../fish/paperGap';
import {freezeQualityPlan,planVersionChanges} from '../fish/qualityPlanVersions';
it('A5 is account-wide with half-open boundaries and distinct resets',()=>{
 const g=a5Gap(),h=3600000,last=h;
 expect(gapDecision(g,last).skip).toBe(false);
 for(const [n,skip,reset] of [[47.99,false,true],[48,true,false],[71.99,true,false],[72,false,true],[239.99,false,true],[240,true,true],[241,true,true]] as const){
  const at=Math.round(n*h)+last;
  expect(gapDecision(g,at,last)).toMatchObject({skip,anchor:reset?at:last});
 }
 g.windows[0].enabled=false;
 expect(gapDecision(g,49*h,last).skip).toBe(false);
 g.windows[1].reset=false;
 expect(()=>gapIdentity(g)).toThrow();
});
it('only the new fixed 3% paper version overrides sizing and keeps the old fingerprint distinct',()=>{
 const g={...a5Gap(),fixedFive:false,fixedThree:true as const};
 const p={version:1 as const,availableUsdt:830,marginPct:15,leverage:10};
 expect(paperSize(p,g)).toEqual({...p,marginPct:3,leverage:20});
 expect(p.marginPct).toBe(15);
 expect(gapIdentity(g)).not.toBe(gapIdentity({...a5Gap(),fixedFive:false}));
 expect(()=>gapIdentity({...g,fixedFive:true})).toThrow();
});
it('fixed paper size leaves linked settings unchanged',()=>{
 const p={version:1 as const,availableUsdt:1000,marginPct:15,leverage:10};
 expect(paperSize(p,a5Gap())).toMatchObject({marginPct:5,leverage:20});
 expect(paperSize(p)).toEqual({...p,marginPct:15,leverage:10});
});
it('freezes the reset behavior even across JSON key reordering',()=>{
 const {snapshot,rule}=makeDbl5Sell('sell-dbl5-guard',0.7,[]);
 const p=freezeQualityPlan({id:'g',label:'g',snapshot,rule,metric:rule.metric,paperGap:a5Gap()});
 const saved=JSON.parse(JSON.stringify(p));
 expect(planVersionChanges(saved)).toEqual([]);
 saved.paperGap.windows[0].reset=true;
 expect(planVersionChanges(saved).length).toBeGreaterThan(0);
});
