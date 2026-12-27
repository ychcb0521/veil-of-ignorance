import {it,expect} from 'vitest';
import {affordablePaperQuantity} from '../paperAdditionBudget';
import {replayQualityHoldingLedger} from '../qualityHoldingLedger';

it('reserves the entry and add fees, never rounds a partial lot up or invents a missing order',()=>{
 const book=replayQualityHoldingLedger({entryPrice:100,entryAt:1,notional:100,additions:[]});
 const model={leverage:10,takerRate:.001,makerRate:.0002,availableUsdt:20.15,stepSize:.1,minQty:.1,maxQty:100};
 const buy=(availableUsdt:number,requested=2)=>affordablePaperQuantity({...model,availableUsdt},book,100,requested);
 expect(buy(20.15)).toBe(.9);
 expect(buy(20.21)).toBe(1);
 expect(buy(10.1)).toBe(0);
 expect(buy(200,1.234)).toBe(1.234);
 expect(affordablePaperQuantity(null,book,100,2)).toBe(0);
});

import {sharedPaperBudget} from '../paperAdditionBudget';
import {a5Gap, paperGapForEdit} from '../paperGap';
it('reserves peer margin and fees once and blocks stale or ambiguous concurrent balances',()=>{
 const b={leverage:10,takerRate:.001,makerRate:.0002,availableUsdt:100,stepSize:.1,minQty:.1,maxQty:100};
 const peer={at:120000,availableUsdt:100,reserved:70};
 const book=replayQualityHoldingLedger({entryPrice:100,entryAt:1,notional:100,additions:[]});
 const buy=(rows:typeof peer[]|null)=>affordablePaperQuantity(sharedPaperBudget(b,120000,rows),book,100,10);
 expect(buy([peer])).toBe(1.9);
 expect(buy([])).toBe(8.9);
 expect(buy([{...peer,at:60000}])).toBe(0);
 expect(buy([{...peer,availableUsdt:101}])).toBe(0);
 expect(buy(null)).toBe(0);
 expect(buy([peer,peer])).toBe(0);
});
it('opts new A5-C working copies into shared sizing without editing the frozen source',()=>{
 const old=a5Gap();
 expect(paperGapForEdit(old)).toBe(old);
 const g={...old,doubleVeto:{version:'a5c-double-raw4-v3',addition:{maxRounds:4}}} as typeof old;
 expect(paperGapForEdit(g)?.additionBudget).toBe('paper-add-shared-v2');
 expect(g.additionBudget).toBeUndefined();
});
