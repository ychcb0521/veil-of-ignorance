import {it,expect} from 'vitest';
import {scanNetPeak,STEP} from '../holdingNetExit';
it('从建仓前最近收线起，不使用更早峰、未收读数或非正峰',()=>{
 const rows=[999,0,-2,100,10.01,null,10,0].map((value,i)=>({at:i*STEP,value,close:1}));
 const entry=STEP+12000;
 const first=scanNetPeak(rows,entry,entry,5*STEP);
 expect(first.hit).toBeUndefined();
 expect(first.state.peak).toBe(100);
 const resumed=scanNetPeak(rows.slice(6),entry,5*STEP,6*STEP,first.state);
 expect(resumed.hit).toMatchObject({at:6*STEP,peak:100,value:10});
 expect(scanNetPeak(rows,entry,entry,7*STEP)).toEqual(resumed);
 expect(scanNetPeak(rows,4*STEP,4*STEP,6*STEP,first.state).hit).toBeUndefined();
});
