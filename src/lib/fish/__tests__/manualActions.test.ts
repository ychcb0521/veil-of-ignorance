import {it,expect} from 'vitest';
import {manualGuard,manualAllows,checkedActions} from '../manualActions';
const p:any={entryPrice:100,remainingQuantity:2,remainingCost:200,realizedPnl:3};
const mirrorFill={fraction:.3,event:{sizing:'mirror-cost-adx-rank-i-v2',stopLine:98.5},executedAt:1000};
const add=(support:number)=>({sizing:{support},executedAt:2000});
it('accepts all nonempty subsets and rejects corrupt scope',()=>{
 const keys=['loss','reduce','add','profit'];
 for(let i=1;i<16;i++){const set=keys.filter((_,j)=>i&(1<<j));expect(checkedActions(set)).toEqual(set)}
 for(const bad of [[],['unknown'],['add','add'],null])expect(()=>checkedActions(bad)).toThrow();
});
it('uses actual fills, higher paired line, latest addition only',()=>{
 expect(manualGuard(['reduce'],p)).toBeUndefined();
 expect(manualGuard(['reduce'],{...p,mirrorFill})).toBe(98.5);
 expect(manualGuard(['add'],{...p,additionFills:[add(101),add(96)]})).toBe(96);
 expect(manualGuard(['add','reduce'],{...p,mirrorFill,additionFills:[add(96)]})).toBe(98.5);
 expect(manualGuard(['add','reduce'],{...p,mirrorFill,additionFills:[add(102)]})).toBe(102);
});
it('does not authorize unrelated actions or exits',()=>{
 expect(manualAllows(['add'],'mirror',p)).toBe(false);
 expect(manualAllows(['reduce'],'add',p)).toBe(false);
 expect(manualAllows(['reduce'],'close',p,95)).toBe(false);
 expect(manualAllows(['reduce'],'close',{...p,mirrorFill},98.5)).toBe(true);
 expect(manualAllows(['profit'],'close',p,99)).toBe(true);
 expect(manualAllows(['loss'],'close',p,98)).toBe(true);
 expect(manualAllows(['profit'],'close',p,98)).toBe(false);
});
