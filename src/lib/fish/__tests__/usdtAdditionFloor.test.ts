import { describe, expect, it } from 'vitest';
import { calculateAdditionFloor, freezeAdditionFloor } from '../../../../scripts/usdt-addition-floor';
import { IMPULSE_1115_CONFIGURABLE_K_VERSION } from '@/lib/dbl5GuardPlus';
import { defaultQualityAddition, type QualityAdditionFill } from '../qualityAddition';

describe('frozen live addition floor',()=>{
  it('uses the RIVER impulse origin and its frozen ATR to calculate K before applying the floor ATR',()=>{
    const round:ReturnType<typeof defaultQualityAddition>={...defaultQualityAddition(),impulse1115Position:{version:IMPULSE_1115_CONFIGURABLE_K_VERSION,bufferAtr:1.3}};
    const evidence={sizing:{atr:.02701830891333923,support:.123},structureEvidence:{
      basePrice:.2,buffer:99,tickSize:'0.0001',algorithmVersion:IMPULSE_1115_CONFIGURABLE_K_VERSION,guardCloses:1,
      guardPlus:{early_impulse_event:{impulse_origin_low:.9108,frozen_atr:.02351209474101652}}
    }} as unknown as QualityAdditionFill;
    const input=freezeAdditionFloor(round,{breakevenFloor:{enabled:true,version:'breakeven-floor-v3',atr:0}},evidence)!;
    expect(calculateAdditionFloor(input,.95)).toMatchObject({k:.8802,f:.8802,trigger:.8802});
    const profit=freezeAdditionFloor(round,{breakevenFloor:{enabled:true,version:'breakeven-floor-v4',atr:1}},evidence)!;
    expect(calculateAdditionFloor(profit,.95)).toMatchObject({k:.8802,f:.9073,trigger:.9073});
  });

  it('re-evaluates the minimum distance at the cumulative fill price and leaves stored observations immutable',()=>{
    const input={atr:.5,supportOffsetAtr:1.5,floorAtr:1,version:'breakeven-floor-v3',touchK:false,
      structure:{basePrice:10,buffer:0,bufferUnit:'atr' as const,tickSize:'0.01',kAtr:.5,minDistancePct:5}};
    expect(calculateAdditionFloor(input,11)).toMatchObject({k:10,f:9.5});
    expect(calculateAdditionFloor(input,10)).toMatchObject({k:9.5,f:9});
    expect(input.structure.basePrice).toBe(10);
  });
});
