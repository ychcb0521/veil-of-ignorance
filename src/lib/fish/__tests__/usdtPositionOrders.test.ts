import { describe, expect, it } from 'vitest';
import { positionOrderRows } from '../usdtPositionOrders';
import type { UsdtMirrorFill } from '../usdtPositionMirror';

const buy: UsdtMirrorFill = {id:'10', orderId:'101', side:'BUY', at:1000, action:'open',
  price:'3.0324', quantity:'2', positionQuantity:'2'};
const receipts = new Map<string, number>();

describe('live position fills grouped by Binance order', () => {
  it('groups nonadjacent fills before pagination, keeps distinct simultaneous orders, and counts each trade once', () => {
    const more = {...buy,id:'11',action:'add' as const,at:1001,price:'3.0325',quantity:'33',positionQuantity:'33'};
    const other = {...buy,id:'12',orderId:'102',action:'add' as const};
    const result = positionOrderRows([buy,other,more,more], receipts);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({orderId:'101',action:'开仓',count:2,firstAt:1000,lastAt:1001,
      quantity:'35',value:'106.1373',price:'3.03249429'});
    expect(result[1]).toMatchObject({orderId:'102',action:'加仓',count:1});
    const parts = Array.from({length:130},(_,i)=>({...buy,id:String(i)}));
    expect(positionOrderRows(parts,receipts)[0]).toMatchObject({count:130,quantity:'260'});
  });
  it('uses the portion of a reversing fill attributable to this position and preserves decimal precision', () => {
    const tiny={...buy,price:'0.000000000123',quantity:'10',positionQuantity:'0.001'};
    expect(positionOrderRows([tiny],receipts)[0]).toMatchObject({price:'0.000000000123',quantity:'0.001',value:'0.000000000000123'});
  });
  it('only labels an entire order as a mirror when all its fills are confirmed', () => {
    const sell={...buy,side:'SELL' as const,action:'reduce' as const};
    const fills=[sell,{...sell,id:'11'}];
    expect(positionOrderRows(fills,receipts)[0].action).toBe('减仓');
    expect(positionOrderRows(fills,new Map([['11',1]]))[0].action).toBe('减仓（部分镜像已核实）');
    expect(positionOrderRows(fills,new Map([['10',1],['11',1]]))[0].action).toBe('镜像减仓');
  });
  it('keeps missing order identifiers separate and never treats invalid amounts as zero', () => {
    const fill={...buy,orderId:''};
    expect(positionOrderRows([fill,{...fill,id:'11'}],receipts)).toHaveLength(2);
    expect(positionOrderRows([{...buy,positionQuantity:'0'}],receipts)[0].price).toBe('—');
    expect(positionOrderRows([{...buy,price:'unknown'}],receipts)[0].value).toBe('—');
  });
});
