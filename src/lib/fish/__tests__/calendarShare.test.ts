import {it,expect} from 'vitest';
import {calendarShare} from '../calendarShare';
it('shares every month without leaking account values or trading data',()=>{
 const day={open:123456,end:135801.6,pnl:12345.6,monthDD:2.3,risk:0,events:['SECRET'],campaigns:[{symbol:'BTCUSDT'}]};
 const data={'2026-02-01':day,'2026-02-02':{...day,partial:true,pnl:0,end:day.open},'2025-12-31':day};
 const {count,all}=calendarShare(data,'2026-02');
 expect(count).toBe(2);
 const raw=atob(all);
 expect(raw).not.toMatch(/SECRET|BTC|123456/);
 expect(JSON.parse(raw)[1]).toEqual(['2026-02',0,2.3,[[1,10,4],[2,0,1]]]);
 expect(JSON.parse(atob(all)).map((m:unknown[])=>m[0])).toEqual(['2025-12','2026-02']);
 expect(()=>calendarShare(data,'2025-02')).toThrow();
});
it('does not invent returns when equity is zero or missing',()=>{
 const b=calendarShare({'2025-01-01':{open:0,end:0,pnl:0,monthDD:0,risk:2}},'2025-01');
 expect(JSON.parse(atob(b.all))[0]).toEqual(['2025-01',null,0,[[1,null,2]]]);
});
