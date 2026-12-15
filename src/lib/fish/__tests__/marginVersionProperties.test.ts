import { it, expect } from 'vitest';
import {
  freezeInstantMargin, sizeInstantEntry, INSTANT_PRIOR_NET_V1, INSTANT_MIRROR_WIN_V2,
  INSTANT_POSITIVE_NET_V3, INSTANT_REPORT_FLAT_V4, INSTANT_SETTLED_MIRROR_V5,
} from '../instantPositionSettings';

const versions=[INSTANT_PRIOR_NET_V1,INSTANT_MIRROR_WIN_V2,INSTANT_POSITIVE_NET_V3,INSTANT_REPORT_FLAT_V4,INSTANT_SETTLED_MIRROR_V5] as const;
it('0c683ede bd9b2833 2b6a968c 7078543c 313e4947: all five frozen versions retain their distinct decision tables and proof requirements',()=>{
  for(const [i,version] of versions.entries()) for(const book of ['paper','live'] as const){
    const setup={version:1 as const,availableUsdt:831.45,leverage:20,marginPct:5,adaptiveMargin:{version,winPct:5.5,lossPct:0.5}};
    const mirror={campaignId:'c',at:1,...(book==='live'?{orderId:'a',fillId:'b'}:{})};
    for(const net of [undefined,-13,-Number.MIN_VALUE,-0,0,Number.MIN_VALUE,13]){
      const table=net===undefined?[5,5,5,5,5]:net===0?[5,5,0.5,0.5,0.5]:net>0?[5.5,5.5,5.5,5.5,0.5]:[0.5,0.5,0.5,0.5,0.5];
      const frozen=freezeInstantMargin(setup,net,undefined,book);
      expect(frozen.marginPct).toBe(table[i]);
      expect(freezeInstantMargin(frozen,100)).toBe(frozen);
      expect(frozen.marginDecision?.previousNetUsdt).toBe(net);
      expect(()=>sizeInstantEntry({...frozen,marginPct:table[i]+1})).toThrow();
      const withProof=()=>freezeInstantMargin(setup,net,mirror,book);
      if(i===1 || (i===4 && net!==undefined)){
        const chosen=withProof();
        expect(chosen.marginPct).toBe(i===1 || (net ?? 0)>0 ? 5.5:0.5);
        expect(chosen.marginDecision?.previousNetUsdt).toBe(net);
        expect(()=>freezeInstantMargin(setup,net,mirror,book==='paper'?'live':'paper')).toThrow();
        expect(freezeInstantMargin(chosen,-20)).toBe(chosen);
      } else expect(withProof).toThrow();
      for (const cause of ['holding-static-drawdown','ordinary-box-sell-before'] as const){
        const flat=()=>freezeInstantMargin(setup,net,undefined,book,cause);
        if(i===3 && net!==undefined) expect(flat().marginPct).toBe(0.5);
        else expect(flat).toThrow();
      }
    }
    for(const net of [NaN,Infinity,-Infinity]) expect(()=>freezeInstantMargin(setup,net)).toThrow();
  }
});
it('frozen sizing rejects invalid percentages and leverage; valid margins and resulting notionals stay finite',()=>{
  for(const availableUsdt of [0.00001,1,800.1234,1e9])for(const marginPct of [-1,0,0.5,5,5.5,100,101,NaN]){
    for(const leverage of [0,1,1.1,20,125,126]){
      const size=()=>sizeInstantEntry({version:1,availableUsdt,marginPct,leverage});
      if(marginPct>0 && marginPct<=100 && [1,20,125].includes(leverage)){
        const {marginUsdt,notional}=size();
        expect(marginUsdt).toBeGreaterThan(0);
        expect(marginUsdt).toBeLessThanOrEqual(availableUsdt);
        expect(notional).toBe(marginUsdt*leverage);
      } else expect(size).toThrow();
    }
  }
});
