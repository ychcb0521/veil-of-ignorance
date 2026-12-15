import {expect,it} from 'vitest';
import type {TradeSignal} from '@/lib/signalLibrary';
import {collapseVisibleFish} from '../records';
import {findFishDownwardWick} from '../downwardWick';
import {FISH_STEP} from '../shared';

it('b9e911e2 / 7cddb975: all 864 legal windows use precisely the prior 14 TRs, chronological sum and strict inequality',()=>{
  const cut=900*FISH_STEP;
  for(let n=1;n<=864;n++){
    const bars=Array.from({length:n+15},(_,i)=>({
      openTime:cut-(n+15-i)*FISH_STEP,open:1024,close:1024,low:1024,volume:1,takerBuyVolume:null,
      high:1024+((i*73+n)%101+1)/128,
    }));
    const at=15+((n*137+19)%n);
    const atr=bars.slice(at-14,at).reduce((sum,b)=>sum+(b.high-b.low),0)/14;
    bars[at].low=1023;
    const threshold=1/atr;
    for(const m of [threshold*(1-1e-12),threshold,threshold*(1+1e-12)]){
      const hit=findFishDownwardWick(bars,cut,{enabled:true,hours:n/12,atrMultiple:m});
      if(1>atr*m){
        expect(hit?.openTime).toBe(bars[at].openTime);
        expect(hit?.atr).toBe(atr);
        expect(hit?.candles).toEqual(bars.slice(at-15,at+16).map(({openTime,open,high,low,close})=>({openTime,open,high,low,close})));
      }else expect(hit).toBeNull();
    }
  }
},30000);

it('34f9cd6d / 19036ea1 / 2b51eaa5: changing thresholds or archive IDs retains the newest row, rating, and independent fresh capture',()=>{
  for(let n=2;n<=32;n++){
    const rows=Array.from({length:n},(_,i)=>({
      id:String(i),symbol:'AAAUSDT',timeMs:123,caughtAt:1000+i,fishArchive:{id:String(i),at:2000+i},
      fish:{featureId:'cbi2',featureShort:'CBI2',statistic:'结果',algorithmKey:'rule'+i,threshold:i},
      ...(i===0?{quality:3}:{}),
    } as unknown as TradeSignal));
    const fresh={...rows[0],id:'latest',freshCatch:true,fishArchive:undefined};
    for(const history of [rows,rows.slice().reverse()]){
      const result=collapseVisibleFish([...history,fresh]);
      expect(result.map(r=>r.id)).toEqual([String(n-1),'latest']);
      expect(result[0].quality).toBe(3);
      expect(collapseVisibleFish(result)).toBe(result);
      expect(rows[n-1].quality).toBeUndefined();
    }
  }
});
it('10e62f4b / 19036ea1: a newer unscored catch must not lend its timestamp to a stale score',()=>{
  const row=(caughtAt:number,quality?:number,fishRatingUpdatedAt?:number)=>({
    id:String(caughtAt),symbol:'AAAUSDT',timeMs:123,caughtAt,quality,fishRatingUpdatedAt,
    fish:{featureId:'cbi2',featureShort:'CBI2',statistic:'结果',threshold:caughtAt}
  } as TradeSignal);
  for(const [first,second,want] of [
    [row(1,2),row(2,4),row(2,4)],
    [row(1,2,30),row(2,4,20),row(1,2,30)],
    [row(1,undefined,30),row(2,4,20),row(1,undefined,30)],
  ] as const){
    const last=row(3);
    for(const [a,b,c] of [[first,last,second],[second,last,first],[first,second,last],[second,first,last],[last,first,second],[last,second,first]]){
      const before=JSON.stringify([a,b,c]);
      const [out]=collapseVisibleFish([a,b,c]);
      expect(out.id).toBe('3');
      expect(out.fish).toBe(last.fish);
      expect(out.quality).toBe(want.quality);
      expect(out.fishRatingUpdatedAt).toBe(want.fishRatingUpdatedAt);
      expect(JSON.stringify([a,b,c])).toBe(before);
    }
  }
});
