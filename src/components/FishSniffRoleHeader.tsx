/**
 * 嗅探角色的标题行：名称、角色内合并方式（交集 / 先后补齐 / 按指定顺序先后补齐 / 并集）、先后补齐的补齐间隔、剃刀（绑到角色内每张卡）、删除。
 * 【用户要求】2026-12-18 嗅探角色，见 lib/fish/sniffRoles.ts。
 */
import { useId, useState } from 'react';
import { FishDetailsToggle } from './FishDetailsToggle';
import type { FishCard } from '@/components/FishAlgorithmCard';
import { RoleRazorBinding, type RazorEditor } from '@/components/FishRazorPlans';
import { FISH_ROLE_DEFAULT_WINDOW_HOURS, FISH_ROLE_WINDOW_MAX_HOURS, validRoleWindow, type FishSniffRole } from '@/lib/fish/sniffRoles';
import { ChevronUp, ChevronDown, Plus } from 'lucide-react';
import type { FishSniffMode } from '@/lib/fish/intersection';

export const FISH_ROLE_MODES: readonly (readonly [FishSniffMode, string, string])[] = [
  ['and', '交集', '角色内每个算法在回看内各自新上穿才算成立'],
  ['all', '先后补齐', '角色内各算法先后补齐、此刻都满足，且补齐在回看内新成立就算（哪个算法最后补齐都算）；相邻两张补齐相隔超过补齐间隔则清零重记'],
  ['ordered', '按指定顺序先后补齐', '启用的算法按从上到下的顺序触发，允许同一根 K 线补齐。前一步不再满足时，从该步重新触发，后续步骤也要重来。'],
  ['or', '并集', '角色内任一算法命中即算成立'],
];

export function FishSniffRoleHeader({ role, cards, roleCount, locked, scanning, modeLocked, razor, onAdd, addBlocked, onChange, onDelete }: {
  role: FishSniffRole; cards: FishCard[]; roleCount: number; locked: boolean; scanning:boolean; modeLocked: boolean; razor: RazorEditor;
  onAdd: () => void; addBlocked?: string;
  onChange: (next: FishSniffRole) => void; onDelete?: () => void;
}) {
  const modeGroup = useId();
  const [expanded,setExpanded] = useState(false);
  const ordered=role.combination==='ordered';
  const window=role.windowHours??(ordered?FISH_ROLE_DEFAULT_WINDOW_HOURS:undefined);
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 bg-muted/30 px-2 py-1.5 text-[11px]" data-testid="fish-sniff-role" aria-label={role.name}>
    <input aria-label={`${role.name} 名称`} className="h-6 w-56 min-w-0 rounded-md border border-border/60 bg-background px-1.5 text-[11px] font-medium"
      maxLength={48} disabled={locked} value={role.name} onChange={e => onChange({ ...role, name: e.target.value })}/>
    <span className="text-muted-foreground">{cards.filter(c => c.enabled).length} / {cards.length} 个启用</span>
    {(cards.length>1 || ordered) && <div role="radiogroup" aria-label={`${role.name} 合并方式`} className="inline-flex flex-wrap items-center rounded-md bg-muted/70 p-0.5 text-[10.5px]">
      {FISH_ROLE_MODES.map(([value, text, hint]) => <label key={value} title={hint}
        className={`inline-flex h-5 items-center gap-1 rounded px-2 transition-colors ${modeLocked ? 'cursor-default opacity-50' : 'cursor-pointer'} ${role.combination === value ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
        <input type="radio" name={modeGroup} value={value} checked={role.combination === value} disabled={modeLocked}
          className="m-0 h-3 w-3 shrink-0 cursor-inherit accent-primary"
          onChange={() => onChange({ ...role, combination: value, ...(value === 'all' || value === 'ordered' ? { windowHours: validRoleWindow(window) ? window : FISH_ROLE_DEFAULT_WINDOW_HOURS } : {}) })}/>
        {text}
      </label>)}
    </div>}
    {(ordered || (cards.length>1 && role.combination==='all')) && <label className="inline-flex items-center gap-1 text-muted-foreground" title="相邻两张卡补齐的时刻相隔超过这个小时数，这个角色的记录清零，之后捕捞到的重新记录">
      补齐间隔 ≤
      <input type="number" inputMode="decimal" min={0.0833} max={FISH_ROLE_WINDOW_MAX_HOURS} step="any" aria-label={`${role.name} 补齐间隔小时`}
        className="h-6 w-16 rounded-md border border-border/60 bg-background px-1 text-right font-mono text-[11px]" disabled={modeLocked}
        placeholder="不限" value={window ?? ''} onChange={e => { const v = Number(e.target.value); if (validRoleWindow(v)) onChange({ ...role, windowHours: v }); }}/>
      小时
    </label>}
    <FishDetailsToggle label={role.name} expanded={expanded} onToggle={()=>setExpanded(v=>!v)}/>
    <div hidden={!expanded} className={expanded?'contents':undefined}>
    <RoleRazorBinding editor={razor} cards={cards} label={role.name} rolePlan={role.razorId} onBind={razorId=>onChange({...role,razorId})}/>
    </div>
    <button type="button" className="ml-auto inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-primary/30 bg-primary/5 px-2 font-medium text-primary hover:bg-primary/10 disabled:opacity-40"
      aria-label={`为${role.name}增加算法`} title={addBlocked ?? `在${role.name}末尾增加算法`}
      disabled={locked || !!addBlocked} onClick={onAdd}><Plus aria-hidden className="h-3 w-3"/>算法</button>
    {roleCount > 1 && onDelete && <button type="button" className="h-6 rounded-md px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
      aria-label={`删除 ${role.name}`} title="删除这个角色，它的卡移到第一个角色" disabled={locked} onClick={onDelete}>删除角色</button>}
    {ordered&&<span className="basis-full text-muted-foreground">
      本角色从第 1 步开始，未启用的算法不占步骤。{scanning?'本轮捕捞结束后可调整步骤。':locked?'当前操作结束后可调整步骤。':'选择步骤可调整顺序，未参与的算法可直接选步启用。'}
    </span>}
  </div>;
}

export function FishCardRoleSelect({ card, roles, locked, onMove }: { card: FishCard; roles: readonly FishSniffRole[]; locked: boolean; onMove: (roleId: string) => void }) {
  if (roles.length < 2) return null;
  const current = roles.some(r => r.id === card.role) ? card.role! : roles[0].id;
  return <label className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
    角色
    <select aria-label="移到嗅探角色" className="h-6 w-24 truncate rounded-md border border-border/60 bg-background px-1 text-[11px]" disabled={locked}
      value={current} onChange={e => onMove(e.target.value)}>
      {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
    </select>
  </label>;
}

export function FishOrderControls({index,step,count,locked,move}: {
  index:number; step:number; count:number; locked:boolean; move:(target:number)=>void;
}) {
  return <div className="inline-flex shrink-0 items-center gap-0.5 text-[11px]">
    <select aria-label={`算法 ${index} 补齐步骤`} value={step} disabled={locked}
      className={`h-6 w-20 rounded-md border px-1 text-[11px] tabular-nums ${step?'border-primary/40 bg-primary/5 font-medium text-primary':'border-border/60 bg-muted/50 text-muted-foreground'}`}
      onChange={e=>move(Number(e.target.value))}>
      {!step&&<option value={0} disabled>未参与</option>}
      {Array.from({length:count},(_,i)=><option key={i} value={i+1}>{step?'':'启用为'}第 {i+1} 步</option>)}
    </select>
    {step>0&&count>1&&([-1, 1] as const).map(delta=>{
      const Icon=delta<0?ChevronUp:ChevronDown;
      const label=`${delta<0?'上移':'下移'}第 ${step} 步`;
      return <button key={delta} type="button" aria-label={label} title={label}
        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-25"
        disabled={locked||step+delta<1||step+delta>count} onClick={()=>move(step+delta)}>
        <Icon aria-hidden className="h-3.5 w-3.5"/>
      </button>;
    })}
  </div>;
}
