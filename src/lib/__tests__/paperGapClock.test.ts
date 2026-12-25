import {expect,it,vi} from 'vitest';
import {claimPaperGap} from '../fish/paperGapClock';
import {a5Gap} from '../fish/paperGap';
const db=vi.hoisted(()=>({row:null as any}));
vi.mock('../fish/instantCampaignStore',()=>({readInstantPositionLedger:async()=>({positions:[],history:[{buyAt:3600000}]})}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{from(){
 let op='',next:any,nonce:string;
 return {select(){return this},eq(k:string,v:string){if(k==='value->>nonce')nonce=v;return this},
 abortSignal(){return this},maybeSingle(){return {data:db.row}},
 insert(x:any){op='insert';next=x;return this},update(x:any){op='update';next=x;return this},delete(){op='delete';next=null;return this},
 then(resolve:any){if(op==='insert'?!db.row:db.row.value.nonce===nonce){db.row=next;resolve({data:[{}]})}else resolve({data:[]})}};
}}}));
it('restores from previous fill, skips without rolling, resets once, rolls back failed writes',async()=>{
 vi.stubGlobal('AbortSignal',{timeout:()=>new AbortController().signal});
 const claim=(id:string,h:number)=>claimPaperGap('owner',a5Gap(),id,h*3600000);
 expect(await claim('a',49)).toContain('不重置');
 expect(db.row).toBeNull();
 expect(await claim('b',241)).toContain('已重新计时');
 expect(await claim('b',241)).toContain('已否决');
 const rollback=await claim('c',242);
 expect(db.row.value.id).toBe('c');
 if(typeof rollback==='function')await rollback();
 expect(db.row.value.id).toBe('b');
 expect(await claim('d',289)).toContain('不重置');
});
