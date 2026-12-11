import {expect,it} from 'vitest';
import {followStopCoverage} from '../../../../scripts/usdt-stop-coverage';
import type {UsdtMirrorPosition} from '../usdtPositionMirror';

const position:UsdtMirrorPosition = {symbol:'BTWUSDT',direction:'long',positionSide:'LONG',quantity:'186',
  entryPrice:'3.260152364435',markPrice:'3.4382',unrealizedPnl:'0',updatedAt:1};
const formal = {symbol:position.symbol,algoId:'1000002892764119',positionSide:'LONG',side:'SELL',orderType:'STOP_MARKET',
  algoStatus:'NEW',triggerPrice:'3.2504',quantity:'74',closePosition:false,reduceOnly:true,workingType:'CONTRACT_PRICE'};
const preBuy = {...formal,algoId:'1000002892768855',triggerPrice:'3.2442',quantity:'112'};
const inspect = (orders:Record<string,unknown>[], p=position) => followStopCoverage(p,orders,3.2504,'CONTRACT_PRICE');

it('counts each Binance order once, caps overlap, and accepts tighter protection with the same trigger source',()=>{
  expect(inspect([formal,preBuy,formal])).toMatchObject({full:false,total:'186',targetQuantity:'74'});
  expect(inspect([formal,{...preBuy,triggerPrice:'3.2505'}])).toMatchObject({full:true,total:'186',targetQuantity:'186'});
  expect(inspect([{...formal,closePosition:true},preBuy])).toMatchObject({full:true,total:'186',targetQuantity:'186'});
});

it('counts outstanding quantity against the position after partial fills',()=>{
  expect(inspect([formal],{...position,quantity:'83'})).toMatchObject({full:false,total:'74',quantity:'83'});
  expect(inspect([{...formal,executedQty:'4'}],{...position,quantity:'74'})).toMatchObject({full:false,targetQuantity:'70'});
});

it.each([{side:'BUY'},{positionSide:'SHORT'},{orderType:'TAKE_PROFIT_MARKET'},{algoStatus:'CANCELED'},{actualOrderId:'239'}])(
  'excludes a different leg, TP or a spent conditional order (%o)',patch=>{
    expect(inspect([{...formal,...patch}]).total).toBe('0');
  });
it('reports a different trigger source but never credits it toward the target',()=>{
  const coverage=inspect([formal,{...preBuy,triggerPrice:'3.2504',workingType:'MARK_PRICE'}]);
  expect(coverage).toMatchObject({total:'186',targetQuantity:'74',full:false});
  expect(coverage.text).toContain('112 @ 3.2504（标记价）');
});
it('disallows a conflicting terminal report for the same order in either ordering',()=>{
  const stale={...formal,algoStatus:'CANCELED'};
  expect(()=>inspect([stale,formal])).toThrow('回报不一致');
  expect(()=>inspect([formal,stale])).toThrow('回报不一致');
});
it('uses the opposite comparison for short positions',()=>{
  const p:UsdtMirrorPosition={...position,direction:'short',positionSide:'SHORT'};
  const buy={...formal,positionSide:'SHORT',side:'BUY',quantity:'186'};
  expect(inspect([{...buy,triggerPrice:'3.2503'}],p).full).toBe(true);
  expect(inspect([{...buy,triggerPrice:'3.2505'}],p).full).toBe(false);
});
