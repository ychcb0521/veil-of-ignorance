import {it,expect} from 'vitest';
import {paperEquityOrder} from '../paperEquity';
import {sizeInstantEntry} from '../instantPositionSettings';

it('按总权益而非可用定额，浮盈不补可用资金',()=>{
 const p=paperEquityOrder(1000,0,[{net:0,pnl:100,margin:200,cost:4000}]);
 const flat=paperEquityOrder(1000,0,[{net:0,pnl:0,margin:200,cost:4000}]);
 expect(sizeInstantEntry(flat)).toEqual({marginUsdt:30,notional:600,leverage:20});
 expect(p.availableUsdt).toBe(800);
 expect(sizeInstantEntry(p)).toEqual({marginUsdt:33,notional:660,leverage:20});
 expect(()=>paperEquityOrder(1000,0,[{net:0,pnl:900,margin:960,cost:19200}])).toThrow();
 expect(()=>paperEquityOrder(1000,0,[{net:0,pnl:0,margin:500,cost:10000}])).toThrow();
 expect(()=>paperEquityOrder(1000,0,[{net:0,pnl:NaN,margin:0,cost:0}])).toThrow();
 expect(sizeInstantEntry(paperEquityOrder(1000,-100,[])).marginUsdt).toBe(27);
});
