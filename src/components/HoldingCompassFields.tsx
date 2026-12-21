import {FishThresholdFields} from './FishThresholdFields';
import type {HoldingVetoDraft} from '@/lib/fish/qualityFilters';

export function HoldingCompassFields({row,label,patch}:{
  row:HoldingVetoDraft;label:string;patch:(change:Partial<HoldingVetoDraft>)=>void;
}){
  return <FishThresholdFields label={name=>label+' '+name} value={row.threshold}
    direction={row.direction.startsWith('>')?'>':'<'}
    holding={{operator:row.direction,point:!!row.point,change:(direction,threshold,point)=>
      patch({direction,threshold,point:point||undefined,crossing:undefined,originCrossing:undefined})}}
    crossing={row.crossing} originCrossing={row.originCrossing}
    onChange={(direction,threshold)=>patch({direction,threshold,point:undefined,crossing:undefined,originCrossing:undefined})}
    onCrossing={(direction,threshold,crossing)=>patch({direction,threshold,crossing,point:undefined,originCrossing:undefined})}
    onOrigin={(direction,threshold,originCrossing)=>patch({direction,threshold,originCrossing,point:undefined,crossing:undefined})}
  />;
}
