import { fishCardPlans } from '../scanPlan';
import type { FishCard } from '@/components/FishAlgorithmCard';
import { expect, it } from 'vitest';
import { CBI2_DEF } from '@/lib/deepDig/features';
import { captureCardDefinition, freezeCaptureDefinition } from '../captureDefinition';
import { captureExclusionKey, type CaptureExclusions } from '../captureExclusions';
import { fishSignalInRoundWindow, freshFishExpiresAt, reconcileFreshFish } from '../roundWindow';
import { captureTemplateVersion } from '../captureTemplates';
import { fishWickWindowBars, validateFishDownwardWick } from '../downwardWick';
import { parseBlacklistText, importBlacklistFile } from '../captureBlacklist';
import { validateFishTurnoverSettings } from '../turnoverSettings';
import { FISH_TURNOVER_FLOORS } from '../shared';

it('a40b8b3f / fda7ab2f: edits after verification invalidate a cached definition, even on the same object',()=>{
  for(const formula of ['C','C / O','avg(C, 1)','avg(C, 6)']){
    const def={...CBI2_DEF,formula}, frozen=freezeCaptureDefinition(def);
    const card={featureId:def.id,frozen};
    const saved=JSON.stringify(frozen);
    def.formula='C+1';
    expect(captureCardDefinition(card,def)?.formula).toBe(formula);
    const reordered=Object.fromEntries(Object.entries(frozen.definition).reverse());
    expect(captureCardDefinition({...card,frozen:{...frozen,definition:reordered as typeof def}})?.formula).toBe(formula);
    frozen.definition.formula='C+1';
    expect(()=>captureCardDefinition(card)).toThrow();
    frozen.definition.formula=formula;
    const original=frozen.fingerprint;
    frozen.fingerprint+='0';
    expect(()=>captureCardDefinition(card)).toThrow();
    frozen.fingerprint=original;
    expect(captureCardDefinition(card)?.formula).toBe(formula);
    expect(JSON.stringify(frozen)).toBe(saved);
  }
});
it('ac660532 / 167220aa: disabled exclusions stay archived but do not enter the active key',()=>{
  for(let mask=0;mask<32;mask++){
    const rules=Array.from({length:5},(_,i)=>({id:String(i),enabled:!!(mask&(1<<i))})) as unknown as CaptureExclusions;
    const active=rules.filter(r=>r.enabled);
    expect(captureExclusionKey(rules)).toBe(captureExclusionKey(active));
    expect(captureTemplateVersion({exclusions:rules} as never)).toBe(2);
    expect(captureTemplateVersion({exclusions:[]} as never)).toBe(1);
    if(active.length>1)expect(captureExclusionKey([...active].reverse())).not.toBe(captureExclusionKey(rules));
  }
});
it('b1abe15c / 1f780c76: hydration does not reset age or drop frozen snapshots',()=>{
  for(let i=1;i<=100;i++){
    const anchorMs=i*86400000,window={anchorMs,lookbackHours:1};
    const fish={cutoffMs:anchorMs,lookbackAnchorMs:anchorMs,lookbackHours:1};
    const row={timeMs:anchorMs-3600001,caughtAt:anchorMs-17,freshCatch:true,fish};
    expect(fishSignalInRoundWindow(row as never,window)).toBe(false);
    const [restored]=reconcileFreshFish([row as never],null,window);
    expect(restored.freshCatch).toBeUndefined();
    expect(restored.fish).toBe(fish);
    expect(freshFishExpiresAt(restored)).toBe(row.caughtAt+86400000);
    const published={...row,fishListUpdatedAt:anchorMs};
    expect(reconcileFreshFish([published as never],null,window)[0]).toBe(published);
  }
});
it('8c13e57f: quoted unrelated CSV cells do not introduce symbols',()=>{
  for(let i=1;i<=50;i++){
    const symbol='AAA'+i;
    expect(importBlacklistFile('symbol,note\r\n'+symbol+'USDT,"BTC,ETH\nXRP"','list.csv')).toEqual([symbol]);
    expect(parseBlacklistText(symbol+'，'+symbol+'USDT')).toEqual([symbol]);
  }
});
it('7277da26 / 95f3f430: all complete five-minute windows and invalid settings',()=>{
  for(let n=1;n<=864;n++){
    const rule={hours:n/12,atrMultiple:n/100,enabled:true};
    expect(fishWickWindowBars(validateFishDownwardWick(rule).hours)).toBe(n);
  }
  for(const invalid of [-1,0,NaN,Infinity]){
    expect(()=>validateFishDownwardWick({enabled:false,hours:1,atrMultiple:invalid})).toThrow();
    for(let j=0;j<3;j++){
      const floors=FISH_TURNOVER_FLOORS.map((v,i)=>i===j?{...v,min:invalid}:v);
      expect(()=>validateFishTurnoverSettings({floors,enabled:false})).toThrow();
    }
  }
});

it('1a7b3f0a / a40b8b3f: all card subsets keep valid hidden plans without double compilation',()=>{
  const def={...CBI2_DEF,id:'plan-fixture',formula:'C'};
  for(let mask=0;mask<16;mask++){
    const cards:FishCard[]=Array.from({length:4},(_,i)=>({
      id:String(i),featureId:i===1?'missing':def.id,enabled:!!(mask&(1<<i)),
      pref:{statistic:'结果',direction:'>' as const,threshold:i===3?'invalid':String(i+1),constraints:[]},
    }));
    const {plans,pool,error}=fishCardPlans(cards,[def]);
    expect(pool.map(p=>p.settings.threshold)).toEqual([1,3]);
    expect(plans).toEqual(pool.filter((_,i)=>cards[i*2].enabled));
    if(mask&8)expect(error).toContain('算法 4');
    else if(mask&2)expect(error).toContain('算法 2');
    else if(!plans.length)expect(error).toContain('请启用');
    else expect(error).toBe('');
  }
});
