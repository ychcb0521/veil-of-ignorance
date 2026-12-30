import {describe,it,expect} from 'vitest';
import {paperEquityOrder,return373Balances,return373Quantity} from '../paperEquity';
import {gapIdentity,a5Gap,paperGapForEdit} from '../paperGap';
const spec={availableUsdt:1,leverage:20,makerRate:.0005,takerRate:.0005,minQty:.1,maxQty:10000,stepSize:.1};
describe('Return373B',()=>{
 it('signed floating and separate cash reserve',()=>{
   const held=[{net:-10,pnl:200,margin:50,cost:1000}];
   expect(paperEquityOrder(1000,0,held).availableUsdt).toBe(940);
   const order=paperEquityOrder(1000,0,held,true);
   expect(order.availableUsdt).toBe(1140);
   expect(order.paperEquity?.room).toBeCloseTo(894.5225);
   expect(order.paperEquity?.equity).toBe(1190);
   expect(return373Balances(1000,0,[{...held[0],pnl:-200}]).free).toBe(740);
   expect(()=>paperEquityOrder(1000,0,[{net:0,pnl:0,margin:500,cost:10000}],true)).toThrow();
 });
 it('both caps, missing evidence and market minimum',()=>{
   expect(return373Quantity(spec,{free:5.06,room:100},10,50)).toBe(10);
   expect(return373Quantity(spec,{free:100,room:9.6},10,50)).toBe(10);
   expect(return373Quantity(spec,{free:100,room:100},10,20)).toBe(20);
   expect(return373Quantity(spec,null,10,20)).toBe(0);
   expect(return373Quantity(spec,{free:.01,room:100},10,20)).toBe(0);
 });
 it('isolates budget versions',()=>{
   const g={...a5Gap(),fixedFive:false,equityThree:true as const};
   const saved={...g,return373B:'return373b-v1' as const,doubleVeto:{addition:{maxRounds:4}}} as unknown as ReturnType<typeof a5Gap>;
   expect(paperGapForEdit(saved)).toBe(saved);
   expect(gapIdentity({...g,return373B:'return373b-v1'})).not.toBe(gapIdentity(g));
   expect(()=>gapIdentity({...g,equityThree:undefined,return373B:'return373b-v1'})).toThrow();
 });
});
