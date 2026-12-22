import {expect,it} from 'vitest';
import {CROSSING_VERSION,crossingEvents,ORIGIN_AGE_VERSION,ORIGIN_STRICT_VERSION,originSeries} from '../crossing';
import {HOLDING_COMPASS_VERSION as version} from '../holdingCompass';
import {HoldingCompassTracker} from '../holdingCompassTracker';

it('matches compass events and first origin reaches in both directions across split windows',()=>{
  const step=60_000;
  const values=Float64Array.from({length:900},(_,i)=>Math.round(7*Math.sin(i*.57)+4*Math.sin(i*.86)));
  const bars=Array.from(values,(_,i)=>({openTime:i*step}));
  for(const direction of ['<','>'] as const){
    const sign=direction==='>'?1:-1;
    const threshold=4*sign;
    const crossing={version:CROSSING_VERSION as typeof CROSSING_VERSION,start:0,hours:4/60};
    for(const strict of [false,true])for(const allowPullback of [false,true]){
      const originCrossing={start:0,minHours:1/60,maxHours:7/60,priorHours:2/60,priorExtreme:-3*sign,allowPullback,
        retain:false,ageEnabled:true,ageHours:5/60,requireTarget:true,
        ...(strict?{version:ORIGIN_STRICT_VERSION,strictTarget:true} as const:{version:ORIGIN_AGE_VERSION} as const)};
      const expected=originSeries(values,bars,step,1,direction,threshold,originCrossing,0).main;
      const timed=crossingEvents(values,bars,step,1,direction,threshold,crossing);
      let tracker=new HoldingCompassTracker();
      const a:number[]=[],b:number[]=[];
      values.forEach((reading,i)=>{
        const at=(i+1)*step;
        a.push(+tracker.read({threshold,direction,compass:{version,mode:'origin',originCrossing}},'a',at,reading,step).met);
        b.push(+tracker.read({threshold,direction,compass:{version,mode:'cross',crossing}},'b',at,reading,step).met);
        if(i%17===0) tracker=new HoldingCompassTracker(JSON.parse(JSON.stringify(tracker.snapshot(at).holdingCompassState)));
      });
      expect(a).toEqual([...expected]);
      expect(b).toEqual([...timed]);
    }
  }
});
it('only carries evidence through the actual cutoff and never bridges a gap',()=>{
 const tracker=new HoldingCompassTracker();
 const rule={threshold:5,direction:'<',compass:{version,mode:'point'}} as const;
 tracker.read(rule,'a',1,7,1);
 tracker.read(rule,'a',2,3,1);
 const prior=tracker.snapshot(1).holdingCompassState;
 expect(new HoldingCompassTracker(prior).read(rule,'a',2,4,1).met).toBe(true);
 expect(new HoldingCompassTracker(prior).read(rule,'a',3,4,1).met).toBe(false);
});

it('持续时间在 0 的两侧按独立条件计时，缺失分钟和阶段中断后重新开始',()=>{
 const step=60000,rule={direction:'<' as const,threshold:0,compass:{version:'holding-compass-v2',mode:'duration',hours:1} as const};
 const tracker=new HoldingCompassTracker();
 for(let i=0;i<=60;i++)expect(tracker.read(rule,'A',i*step,-1,step).met).toBe(false);
 expect(tracker.read(rule,'B',61*step,-1,step).met).toBe(false);
 expect(tracker.read(rule,'A',62*step,-1,step).met).toBe(false);
 const resume=new HoldingCompassTracker(JSON.parse(JSON.stringify(tracker.snapshot(62*step).holdingCompassState)));
 for(let i=63;i<=122;i++)expect(resume.read(rule,'A',i*step,-1,step).met).toBe(false);
 expect(resume.read(rule,'A',123*step,-1,step).met).toBe(true);
 expect(resume.read(rule,'A',124*step,-1,step).met).toBe(false);
});
