import { momentumSeries } from '../directionalTwoAdx';
import type { ResearchBar } from '../deepRsa/window';
import type { QualityResult } from './quality';
import { instantCostFills, instantCosts, type InstantCostModel, type InstantFundingRecord } from './instantCosts';

export const STEP = 300_000;
type Reading = {at:number; close:number; value:number};
export function closedMemory(bars:readonly ResearchBar[], cut:number):Reading[] {
  const b=bars.filter(k=>k.openTime+STEP<=cut && k.openTime%STEP===0);
  const values=momentumSeries(8,b.map(k=>k.high),b.map(k=>k.low),b.map(k=>k.close),
    b.map(k=>k.volume),14,3,b.map(k=>k.openTime),STEP,1.5,0.7,1,7);
  return b.map((k,i)=>({at:k.openTime+STEP,close:k.close,value:values[i]}))
    .filter(k=>Number.isFinite(k.value) && k.close>0);
}

export function memorySide(value:number,net:number){
  if(!Number.isFinite(net)||!Number.isFinite(value))return;
  if(net<0 && value < -1)return '净亏';
  if(net>0 && value < -10)return '净盈';
}
export function firstMemoryExit(rows:Reading[],after:number,through:number,originalAt:number,
  estimate:(at:number,close:number)=>number){
  for(const row of rows){
    if(row.at<=after || row.at>through || row.at>=originalAt || row.value>=-1)continue;
    const net=estimate(row.at,row.close);
    const side=memorySide(row.value,net);
    if(side)return {...row,side,net};
  }
}

interface Book {
  entryAt:number; entryPrice:number; notional:number; costs:InstantCostModel;
  additions:NonNullable<QualityResult['additionFills']>;
  reductions?:QualityResult['additionReductions'];
  mirror?:QualityResult['mirrorFill']; funding?:InstantFundingRecord;
}
export function memoryNet(book:Book,at:number,price:number){
  const {notional,entryPrice,entryAt,costs,mirror,funding}=book;
  const monitor:QualityResult={key:'estimate',sampleId:'',groupId:'',evaluatedAt:at,status:'open',
    additionFills:book.additions.filter(a=>a.at<at),additionReductions:book.reductions?.filter(a=>a.at<at)};
  const fills=instantCostFills({notional,entryPrice,entryAt,monitor,
    mirror:mirror && mirror.at<at?mirror:undefined,exit:{at,price}});
  const gross=fills.reduce((sum,f)=>sum+(f.side==='buy'?-1:1)*f.quantity*f.price,0);
  return gross-instantCosts(costs,fills,funding,at-1).total;
}
