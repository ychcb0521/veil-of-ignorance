import { SIGNED_ADX_DEF } from '../../deepDig/features';
import { holdingVetoDraft, parseHoldingVetoDraft } from '../qualityFilters';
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

it('烹小鲜同指标不同次数的条件，重开后一起改阈值仍独立保存',()=>{
  const draft = ['2','3'].map(count=>({
    choice:'adx-signed-return-v1:ADX_SIGNED_RETURN',direction:'<' as const,threshold:'10',enabled:true,count,
  }));
  const saved = parseHoldingVetoDraft(draft, [SIGNED_ADX_DEF]);
  expect(saved).toHaveLength(2);
  const changed = holdingVetoDraft(saved).map(row=>({...row,threshold:'11'}));
  const next = parseHoldingVetoDraft(changed, [SIGNED_ADX_DEF]);
  expect(next.map(v=>v.triggerCount?.n)).toEqual([2,3]);
  expect(parseHoldingVetoDraft(holdingVetoDraft(next),[SIGNED_ADX_DEF])).toEqual(next);
  expect(parseHoldingVetoDraft([{...changed[0], count:'1'}], [SIGNED_ADX_DEF])[0]).not.toHaveProperty('triggerCount');
});
