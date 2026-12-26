import {it,expect} from 'vitest';
import {rawAdxReason,additionRawAdx} from '../additionRawAdx';
it('任一严格低于负四即否决，等号通过，缺失拦截',()=>{
 expect(rawAdxReason(-4,-4)).toBeUndefined();
 for(const [x,y] of [[-4.01,5],[0,-5],[-5,-5],[NaN,0]])expect(rawAdxReason(x,y)).toBeTruthy();
 expect(additionRawAdx([],900000)).toBeTruthy();
});
