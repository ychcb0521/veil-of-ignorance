import { expect, it } from 'vitest';
import { TriggerCounts, triggerFields } from '../triggerCount';
it('ADX 自制连续跌破只记一次，跨恢复后第二次才触发',()=>{
 const rule=triggerFields('2');
 const first=new TriggerCounts();
 expect([15,8,6].map((v,t)=>first.met(rule,'adx',t,v<10))).toEqual([false,false,false]);
 const next=new TriggerCounts(first.snapshot(2).triggerCounts);
 expect([6,13,9].map((v,t)=>next.met(rule,'adx',t+2,v<10))).toEqual([false,false,true]);
 expect(next.met(rule,'other',4,true)).toBe(false);
 expect(new TriggerCounts().met(rule,'adx',4,true)).toBe(false);
 expect(new TriggerCounts(next.snapshot(3).triggerCounts).met(rule,'adx',4,true)).toBe(true);
});
it('旧条件保持原值语义，空白、小数和非正数不可保存',()=>{
 expect(triggerFields('1')).toEqual({});
 for(const n of ['', '0','1.5','-1','Infinity'])expect(()=>triggerFields(n)).toThrow();
 const counts=new TriggerCounts();
 expect([true,true,false,true].map((v,i)=>counts.met({},'x',i,v))).toEqual([true,true,false,true]);
 expect(counts.snapshot(4)).toEqual({});
});
