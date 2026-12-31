import {useId} from 'react';
import {DBL5_MIRROR_MODE,EVENT_MIRROR_MODE} from '@/lib/fish/qualityMirror';
import type {MirrorDraft} from './FishQualityMirrorEditor';
import {eventDraft} from './MirrorEventEditor';

type Mode=NonNullable<MirrorDraft['mode']>|'';
const modes:readonly [Mode,string][]=[
  ['','固定涨幅'],
  [DBL5_MIRROR_MODE,'DBL-5 反推触发价'],
  [EVENT_MIRROR_MODE,'算法 / 指标事件'],
];

// The preselection belongs to this form only. Disabled plans retain their frozen parameters.
export const mirrorSelection=(d:MirrorDraft):Mode=>d.previewMode??d.mode??'';
function selectMode({previewMode:_,...d}:MirrorDraft,selection:Mode):MirrorDraft{
  const mode=selection||undefined;
  if(mode===EVENT_MIRROR_MODE)return {...d,mode,event:d.event??eventDraft(),catchUp:undefined,liveSizing:undefined};
  // Saved event rules have zero placeholders, which cannot be reused as limit percentages.
  const fromEvent=d.mode===EVENT_MIRROR_MODE&&d.gainPct==='0'&&d.sellPct==='0';
  return {...d,mode,...(fromEvent?{gainPct:'5',sellPct:'50'}:{})};
}
export function toggleMirror(draft:MirrorDraft,enabled:boolean):MirrorDraft{
  const next=enabled&&draft.previewMode!==undefined?selectMode(draft,draft.previewMode):draft;
  return {...next,enabled};
}
export function MirrorTriggerChoices({draft,setDraft,eventOnly=false}:{eventOnly?:boolean;draft:MirrorDraft;setDraft:(d:MirrorDraft)=>void}){
  const name=useId();
  return <div role="radiogroup" aria-label="镜像平衡减仓触发方式" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    {modes.filter(([mode])=>!eventOnly||mode===EVENT_MIRROR_MODE).map(([mode,label])=><label key={mode} className="inline-flex min-h-7 items-center gap-1.5 whitespace-nowrap">
      <input type="radio" name={name} checked={mirrorSelection(draft)===mode} value={mode}
        className="accent-[hsl(var(--primary))]"
        onChange={()=>setDraft(draft.enabled?selectMode(draft,mode):{...draft,previewMode:mode})}/>
      {label}
    </label>)}
  </div>;
}
