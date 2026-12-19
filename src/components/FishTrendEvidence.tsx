import {useId, useMemo} from 'react';
import {isStarEvidence, STAR_EVIDENCE_DEFS, STAR_VOLUME_ID} from '@/lib/fish/starEvidence';
import {freezeCaptureDefinition} from '@/lib/fish/captureDefinition';
import {CircleHelp, Plus} from 'lucide-react';
import {Popover, PopoverTrigger} from './ui/popover';
import {FishPopoverContent} from './FishPopoverContent';
import {FishAlgorithmCard, FishCheck, type FishCard} from './FishAlgorithmCard';
import type {DeepDigFeatureDef} from '@/lib/deepDig/features';
import {readFishPreference, type FishPreference} from '@/lib/fish/preferences';
import {FISH_MAX_ALGORITHMS} from '@/lib/fish/shared';
import {sniffRoleName, type FishSniffRole, type FishTrendEvidence as Evidence} from '@/lib/fish/sniffRoles';

const modes = [['or','并集'], ['and','交集'], ['at-least','满足任意 N 项']] as const;

function initialPreference(id: string): FishPreference {
  if (isStarEvidence(id)) return {statistic:'结果', threshold:id===STAR_VOLUME_ID?'1':'0', direction:'>', constraints:[]};
  if (id === 'state') return {statistic:'state', threshold:'', direction:'>', constraints:[]};
  return {...readFishPreference(id), constraints:[], lastSuggestion:undefined};
}

interface Props {
  roles: readonly FishSniffRole[];
  defs: DeepDigFeatureDef[];
  locked: boolean;
  onChange: (role: FishSniffRole) => void;
}

function EvidenceGroup({role, name, defs, locked, full, onChange}: Omit<Props,'roles'> & {
  role: FishSniffRole; name: string; full: boolean;
}) {
  const group = useId();
  const {cards, mode, minimum = 1}:Evidence = role.evidence ?? {cards:[], mode:'or'};
  const enabled = cards.filter(c=>c.enabled).length;
  const invalid = mode==='at-least' && enabled>0 && (minimum<1 || minimum>enabled);
  const change = (next: Evidence) => {
    if (locked) return;
    const {evidence, ...base} = role;
    onChange(next.cards.length ? {...base, evidence:next} : base);
  };
  const replace = (next: FishCard[]) => change({mode, ...(mode==='at-least' ? {minimum} : {}), cards:next});
  const add = (def:DeepDigFeatureDef|undefined) => {
    if (!def || locked || full) return;
    replace([...cards, {id:crypto.randomUUID(), featureId:def.id, enabled:true, pref:initialPreference(def.id),
      ...(isStarEvidence(def.id)?{frozen:freezeCaptureDefinition(def)}:{})}]);
  };
  return <div role="group" aria-label={name+' 趋势证据'} className="divide-y divide-border/50">
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 bg-muted/30 px-2 py-1.5 text-[11px]">
      <span className="max-w-full break-all font-medium">{name}</span>
      <span className="text-muted-foreground">{enabled} / {cards.length} 个启用</span>
      {cards.length>0 && <div role="radiogroup" aria-label={name+' 证据合并方式'} className="inline-flex flex-wrap items-center rounded-md bg-muted/70 p-0.5 text-[10.5px]">
        {modes.map(([value,label])=>{
          const chooseCount=value==='at-least' && mode===value;
          return <span key={value}
            className={`inline-flex h-6 items-center gap-1 rounded px-2 ${locked?'opacity-50':''} ${mode===value?'bg-background font-medium text-foreground shadow-sm':'text-muted-foreground hover:text-foreground'}`}>
            <label className={`inline-flex items-center gap-1 ${locked?'cursor-default':'cursor-pointer'}`}>
              <input type="radio" name={group} value={value} checked={mode===value} disabled={locked} aria-label={label}
                className="m-0 h-3 w-3 shrink-0 cursor-inherit accent-primary"
                onChange={()=>change({mode:value, ...(value==='at-least'?{minimum}:{}), cards})}/>
              {chooseCount?'满足任意':label}
            </label>
            {chooseCount && <>
              <select aria-label={name+' 证据最少满足项数'} disabled={locked || !enabled} value={minimum} aria-invalid={invalid}
                className="h-5 w-11 rounded border bg-background px-0.5 text-right tabular-nums disabled:opacity-50"
                onChange={event=>change({mode, minimum:Number(event.target.value), cards})}>
                {(invalid || !enabled) && <option disabled value={minimum}>{minimum}</option>}
                {Array.from({length:enabled},(_,i)=><option value={i+1} key={i+1}>{i+1}</option>)}
              </select>
              项
            </>}
          </span>;
        })}
      </div>}
      <Popover><PopoverTrigger asChild>
        <button type="button" aria-label={name+' 证据说明'} className="inline-flex h-5 w-5 items-center justify-center text-muted-foreground/50 hover:text-foreground"><CircleHelp aria-hidden className="h-3 w-3"/></button>
      </PopoverTrigger><FishPopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] space-y-1 p-3 text-[11px] leading-relaxed">
        <p>主信号成立时，检查该角色已启用的证据当时是否达标。无需同时上穿，未通过也不等待补齐。</p>
        <p>并集至少满足 1 项，交集须全部满足，任意 N 项至少满足 N 项。全部停用时不限制主信号。</p>
      </FishPopoverContent></Popover>
      <button type="button" aria-label={'为'+name+'增加证据'} disabled={locked || full || !defs.length}
        title={full?`所有角色合计最多 ${FISH_MAX_ALGORITHMS} 条证据`:'为'+name+'增加证据'}
        className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-primary/30 bg-primary/5 px-2 font-medium text-primary hover:bg-primary/10 disabled:opacity-40"
        onClick={()=>add(defs.find(d=>d.id==='state') ?? defs.find(d=>!isStarEvidence(d.id)) ?? defs[0])}><Plus aria-hidden className="h-3 w-3"/>证据</button>
      {invalid && <span role="alert" className="basis-full text-destructive">已启用 {enabled} 项，请调整 N 或启用更多证据。</span>}
    </div>
    {cards.map((card,i)=><FishAlgorithmCard key={card.id} card={card} defs={defs} index={i+1}
      evidenceLabel={name+' 证据 '+(i+1)} locked={locked} initialPreference={initialPreference}
      onChange={next=>replace(cards.map(c=>c.id===card.id?next:c))}
      onDelete={()=>replace(cards.filter(c=>c.id!==card.id))}/>)}
    {/* 旧角色仅显示缺少的入口，勾选后才新增证据，避免改变已保存的组合和指纹。 */}
    {STAR_EVIDENCE_DEFS.map(def=>{
      if (cards.some(c=>c.featureId===def.id)) return null;
      const pref=initialPreference(def.id);
      return <label key={def.id} title={full?`所有角色合计最多 ${FISH_MAX_ALGORITHMS} 条证据`:def.definition}
        className={`flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1 text-[11px] ${locked||full?'cursor-default':'cursor-pointer hover:bg-muted/20'}`}>
        <FishCheck aria-label={'启用'+name+' '+def.name} disabled={locked||full} checked={false} onChange={()=>add(def)}/>
        <span className="w-32 font-medium">{def.name}</span>
        <span className="text-muted-foreground tabular-nums">{pref.direction} {pref.threshold} {def.unit}</span>
      </label>;
    })}
  </div>;
}

export function FishTrendEvidence({roles,defs,...props}: Props) {
  const choices=useMemo(()=>[...STAR_EVIDENCE_DEFS,...defs.filter(d=>!isStarEvidence(d.id))],[defs]);
  const full = roles.reduce((n,r)=>n+(r.evidence?.cards.length ?? 0),0) >= FISH_MAX_ALGORITHMS;
  return <div className="min-w-0 divide-y divide-border/50 overflow-hidden rounded-lg border border-border/60">
    {roles.map((role,i)=><EvidenceGroup key={role.id} role={role} name={role.name || sniffRoleName(i)} full={full} defs={choices} {...props}/>)}
  </div>;
}
