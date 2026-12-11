import {expect,it,vi,beforeEach} from 'vitest';
import {reserveInstantAdmission,registerInstantHoldingCheck} from '../instantAdmission';
const state=vi.hoisted(()=>({open:[] as any[],pending:[] as any[]}));
vi.mock('../instantCampaignStore',()=>({
 readOpenInstantPositions:async()=>state.open,
 readPendingInstantCampaignJobs:async()=>state.pending,
 saveInstantPosition:async(_owner:string,input:any)=>{state.pending.push({input});},
}));
vi.mock('../instantCampaign',()=>({instantPositionInput:(r:any)=>r.input}));
vi.mock('../instantSeatCloud',()=>({notifyFull:vi.fn(),seatRequest:vi.fn(async (_:string,id:string,symbol:string,_at:number,action:string,seed:{id:string;symbol:string}[])=>action==='release'?'released':seed.some(r=>r.id!==id&&r.symbol===symbol)?'occupied':'held')}));
const sample={source:{symbol:'BULLAUSDT'}};
const a={id:'a',source:{symbol:'BULLAUSDT'}},b={...a,id:'b'};
beforeEach(()=>{state.open=[];state.pending=[];});
it('skips a new signal with remaining position and accepts one after the position closes',async()=>{
 state.open=[a];
 expect(await reserveInstantAdmission('owner',{input:b,sample} as never,{} as never)).toBe(false);
 state.open=[];
 expect(await reserveInstantAdmission('owner',{input:b,sample} as never,{} as never)).toBe(true);
});
it('reserves an accepted entry before its asynchronous fill and permits idempotent retry',async()=>{
 expect(await reserveInstantAdmission('owner',{input:a,sample} as never,{} as never)).toBe(true);
 expect(await reserveInstantAdmission('owner',{input:b,sample} as never,{} as never)).toBe(false);
 expect(await reserveInstantAdmission('owner',{input:a,sample} as never,{} as never)).toBe(true);
});
it('includes manually opened Binance positions',async()=>{
 const release=registerInstantHoldingCheck('live',()=>true);
 try{expect(await reserveInstantAdmission('live',{input:a,sample} as never,{} as never)).toBe(false);}finally{release();}
});

it('passes manual-held and unknown live-only captures to a verified pooled executor without admitting paper',async()=>{
 const source={...sample.source,instantCapture:{at:2,page:'p'},seatBooks:['live']};
 for(const check of [()=>true,()=>{throw Error('not verified yet');}]){
   const end=registerInstantHoldingCheck('strict',check,true);
   try{expect(await reserveInstantAdmission('strict',{input:a,sample:{source}} as never,{} as never)).toBe('live-only');expect(state.pending).toHaveLength(0);}
   finally{end();}
 }
});
