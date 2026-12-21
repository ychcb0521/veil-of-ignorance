import {it,expect} from 'vitest';
import {directionalTwoAdx,twoAdxReturn} from '../directionalTwoAdx';
import {TWO_ADX_RETURN_DEF} from '../deepDig/features';
import {compileFishPreference} from '../fish/scanPlan';
import {evaluateFishProgram} from '../fish/algorithm';
import {mbiBars} from '../deepDig/__tests__/fixtures/mbiBars';
import {withSixBlockFeatures} from '../featureSource';

it.each([[101,200,10],[101,50,2.5],[99,200,-10],[99,50,-5],[100,500,0],[101,20100,1005]])('uses single-bar percent returns %i / %i',(c,v,delta)=>{
 const price=[100,c],vol=[100,v];
 const old=directionalTwoAdx(price,price,price,vol,1,1);
 expect(twoAdxReturn(price,price,price,vol,1,1)[1]-old[1]).toBeCloseTo(delta,9);
});
it('does not invent volume returns at zero bases',()=>{
 const p=[1,2,3],v=[0,1,2];
 const res=twoAdxReturn(p,p,p,v,1,1);
 expect(res[1]).toBeNaN();expect(Number.isFinite(res[2])).toBe(true);
 expect(twoAdxReturn(p,p,p,v,1,1,0,0)).toEqual(directionalTwoAdx(p,p,p,v,1,1));
});
it('restores both custom weights on core and six-block plans',()=>{
 const rows=mbiBars(1200).map((b,i)=>({...b,volume:2+i%17,quoteVolume:null,takerBuyQuoteVolume:null}));
 const raw=twoAdxReturn(rows.map(b=>b.high),rows.map(b=>b.low),rows.map(b=>b.close),rows.map(b=>b.volume),7,2,5,0.25);
 for(const [i,def] of withSixBlockFeatures([TWO_ADX_RETURN_DEF]).entries()){
 const plan=compileFishPreference(def,{statistic:i?'结果':def.chartCore!,direction:'>',threshold:'0',constraints:[],time:{adxBars:'7',smoothBars:'2',returnWeight:'5',volumeWeight:'0.25'}});
 const vals=evaluateFishProgram(rows,plan).value;
 if(!i)expect(vals).toEqual(raw);
 else {
 const cuts=[288,144,72,36,18,9,0];
 expect(vals.at(-1)).toBeCloseTo(cuts.slice(1).reduce((sum,to,j)=>sum+raw.slice(raw.length-cuts[j],raw.length-to).reduce((a,b)=>a+b,0)/(cuts[j]-to),0)/6,8);
 }
 }
});
