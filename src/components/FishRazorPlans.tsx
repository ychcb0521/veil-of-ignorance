import {RazorGateRows,newGate,gateDraft,parseGate,type GateDraft} from './FishRazorRows';import type {RazorBand} from '@/lib/fish/razorLimits';
import { useMemo,useState } from 'react';
import { type RazorBook, makeRazors, razorRoute, validateRazors } from '@/lib/fish/captureRazors';
import { indicatorVetoDrafts, parseIndicatorVetoRows, type IndicatorVetoDraft } from '@/lib/fish/qualityEntryVetoDraft';
import { CaptureExclusionFields } from './FishCaptureExclusions';
import { FishCaptureSettingsSection } from './FishCaptureSettingsSection';
import type { FishCard } from './FishAlgorithmCard';

export type RazorDraft = {
  plans:{id:string;name:string;gates:GateDraft[];rows:IndicatorVetoDraft[]}[];
  bindings:Record<string,string>;
};
export function editRazors(book?:RazorBook): RazorDraft {
  if(!book) return {plans:[],bindings:{}};
  validateRazors(book);
  return {plans:book.plans.map(({id,name,rules,bands,gates})=>({
    id,name,gates:gates?.map(gateDraft)??[],rows:(indicatorVetoDrafts(rules)??[]).map((row,i)=>{
      const band=bands?.[i];
      return band?{...row,band:{mode:band.mode,upper:String(band.upper)}}:row;
    }),
  })),bindings:book.bindings};
}
export function parseRazors(draft:RazorDraft) {
  return makeRazors(draft.plans.map(({id,name,rows,gates})=>{
    const kept=rows.filter(row=>row.enabled||row.threshold.trim()||row.band);
    const bands=kept.map((row):RazorBand|null=>{
      if(!row.band)return null;
      if(!row.threshold.trim()||!row.band.upper.trim())throw Error(name+' 请填写完整区间');
      return {mode:row.band.mode,lower:Number(row.threshold),upper:Number(row.band.upper)};
    });
    return {id,name:name.trim(),rules:parseIndicatorVetoRows(kept),
      ...(bands.some(Boolean)?{bands}:{}),...(gates.length?{gates:gates.map(parseGate)}:{})};
  }),draft.bindings);
}

export const LEGACY_PLAN_NAME='方案 0';
export type LegacyRazorSource={
  flow:{minutes:number;coins:number};
  turnover:{floors:readonly {hours:number;min:number}[]};
  wick:{duration:string;unit:'hour'|'minute';multiple:string};
  blacklist:readonly string[];
  rows:readonly IndicatorVetoDraft[];
};
/** 旧版全局剃刀逐项搬进一个方案：数值照旧版填好，全部不勾选，等手动勾选后才生效。 */
export function legacyPlanZero(src:LegacyRazorSource):{gates:GateDraft[];rows:IndicatorVetoDraft[]} {
  const off=(g:GateDraft):GateDraft=>({...g,enabled:false});
  const wickHours=src.wick.unit==='hour'?src.wick.duration:String(Number(src.wick.duration)/60);
  return {
    gates:[
      off(newGate('short')),off(newGate('joint')),off(newGate('ctba')),
      off({...newGate('crowd'),mode:'>=',window:String(src.flow.minutes),lower:String(src.flow.coins)}),
      ...src.turnover.floors.map(f=>off({...newGate('turnover'),mode:'<',window:String(f.hours),lower:String(f.min)})),
      off({...newGate('wick'),mode:'>',window:wickHours,lower:src.wick.multiple}),
      off({...newGate('blacklist'),text:src.blacklist.join(' ')}),
    ],
    rows:src.rows.map(row=>({...structuredClone(row),enabled:false})),
  };
}
const rowKey=(r:IndicatorVetoDraft)=>JSON.stringify([r.base.snapshot?.featureId,r.base.metric,r.base.direction,r.threshold.trim(),r.band??null]);
const gateKey=(g:GateDraft)=>JSON.stringify([g.kind,g.mode,g.window.trim(),g.lower.trim(),g.upper.trim(),g.text.trim()]);
/** 已有方案 0 时把旧版各项补进去：方案里已有的同一项（同指标、方向、数值）不重复，原有各项和勾选不动，补入的一律不勾选。 */
export function mergeLegacyIntoPlan<P extends {rows:IndicatorVetoDraft[];gates:GateDraft[]}>(plan:P,src:LegacyRazorSource):{plan:P;added:number} {
  const zero=legacyPlanZero(src);
  const rows=new Set(plan.rows.map(rowKey)),gates=new Set(plan.gates.map(gateKey));
  const newRows=zero.rows.filter(r=>!rows.has(rowKey(r))),newGates=zero.gates.filter(g=>!gates.has(gateKey(g)));
  return {plan:{...plan,rows:[...plan.rows,...newRows],gates:[...plan.gates,...newGates]},added:newRows.length+newGates.length};
}

const control='h-6 min-w-0 rounded border bg-background px-2 disabled:opacity-50';
export function useRazorEditor(book:RazorBook|undefined,draft:RazorDraft|undefined,locked:boolean,onChange:(value:RazorDraft)=>void) {
  const [selected,select]=useState('');
  const value=useMemo(()=>{
    try { return draft??editRazors(book); } catch { return null; }
  },[draft,book]);
  return {value,locked,onChange,selected,select,dirty:!!draft};
}
type Editor=ReturnType<typeof useRazorEditor>;
export type RazorEditor=Editor;

function routeTitle(key:string,card?:FishCard) {
  const [feature,stat]=JSON.parse(key);
  const label=feature==='directional-adx-v1'?'带方向的 ADX':feature==='adx-signed-return-v1'?'ADX-自制':feature==='bss'?'BSS':card?.frozen?.definition.short || feature;
  const metric=stat==='avg_DIRECTIONAL_ADX'||stat==='avg_ADX_SIGNED_RETURN'||stat==='avg_BSS'?'avg':
    stat==='avg_DIRECTIONAL_ADX_2'||stat==='avg_ADX_SIGNED_RETURN_2'||stat==='avg_BSS_2'?'avg₂':stat;
  return label+' · '+metric;
}

export function RazorBinding({editor,card,route}:{editor:Editor;card:FishCard;route?:never}|{editor:Editor;route:string;card?:never}) {
  const {value,locked,onChange,select}=editor;
  if(!value)return <span role="alert">剃刀读取失败</span>;
  const key=route??razorRoute(card!.featureId,card!.pref.statistic);
  const title=routeTitle(key,card);
  const id=value.bindings[key]??'';
  const hint=value.plans.length?value.plans.find(p=>p.id===id)?.name??'不绑定':'请先在奥卡姆剃刀中新建方案';
  return <label className="fish-razor-binding inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground" title={hint}>
    {card?'剃刀':title}
    <select className={control+' w-20 truncate px-1 '+(id?'text-primary':'text-muted-foreground')}
      aria-label={'绑定剃刀 '+title} disabled={locked||!value.plans.length} value={id}
      onChange={e=>{
        const next={...value.bindings};
        if(e.target.value){next[key]=e.target.value;select(e.target.value);}
        else delete next[key];
        onChange({...value,bindings:next});
      }}>
      <option value="">不绑定</option>
      {value.plans.map(p=><option key={p.id} value={p.id}>{p.name||'未命名'}</option>)}
    </select>
  </label>;
}

/** 嗅探角色的剃刀：以角色为准，未指定时保留旧逐卡绑定。各卡不同时显示「各卡不同」。 */
export function RoleRazorBinding({editor,cards,label,rolePlan,onBind}:{rolePlan?:string;onBind:(id:string)=>void;editor:Editor;cards:FishCard[];label:string}) {
  const {value,locked,onChange,select}=editor;
  if(!value)return <span role="alert">剃刀读取失败</span>;
  const routes=[...new Set(cards.map(c=>razorRoute(c.featureId,c.pref.statistic)))];
  const ids=new Set(routes.map(r=>value.bindings[r]??''));
  const id=rolePlan ?? (ids.size===1?[...ids][0]:routes.length?'mixed':'');
  const hint=value.plans.length?id==='mixed'?'角色内各卡绑定不同，选一个方案统一':value.plans.find(p=>p.id===id)?.name??'不绑定':'请先在奥卡姆剃刀中新建方案';
  return <label className="fish-razor-binding inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground" title={hint}>
    剃刀
    <select className={control+' w-20 truncate px-1 '+(id&&id!=='mixed'?'text-primary':'text-muted-foreground')}
      aria-label={'绑定剃刀 '+label} disabled={locked||!value.plans.length||!routes.length} value={id}
      onChange={e=>{
        if(e.target.value)select(e.target.value);
        onBind(e.target.value);
      }}>
      {id==='mixed'&&<option value="mixed" disabled>各卡不同</option>}
      <option value="">不绑定</option>
      {value.plans.map(p=><option key={p.id} value={p.id}>{p.name||'未命名'}</option>)}
    </select>
  </label>;
}

export function InactiveRazorBindings({cards,editor}:{cards:FishCard[];editor:Editor}) {
  const routes=new Set(cards.map(c=>razorRoute(c.featureId,c.pref.statistic)));
  const extra=Object.keys(editor.value?.bindings??{}).filter(key=>!routes.has(key));
  return extra.length?<details className="border-t px-2 py-1 text-[11px] text-muted-foreground">
    <summary className="cursor-pointer">未在本轮的剃刀绑定 · {extra.length}</summary>
    <div className="mt-1 flex flex-wrap gap-3">{extra.map(key=><RazorBinding key={key} route={key} editor={editor}/>)}</div>
  </details>:null;
}

export function FishRazorPlans({cards,editor,legacy,roles=[]}:{roles?:readonly import('@/lib/fish/sniffRoles').FishSniffRole[];cards:FishCard[];editor:Editor;legacy?:()=>LegacyRazorSource}) {
  const {value,selected,select,locked,onChange,dirty}=editor;
  const [open,setOpen]=useState(false);
  if(!value) return <p role="alert">剃刀方案校验失败，请重新载入完整模板。</p>;
  const {plans,bindings}=value;
  const active=plans.find(p=>p.id===selected)??plans[0];
  const routes=new Map(cards.map(card=>[razorRoute(card.featureId,card.pref.statistic),card]));
  const count=cards.filter(c=>roles.find(r=>r.id===c.role)?.razorId??bindings[razorRoute(c.featureId,c.pref.statistic)]).length;
  const update=(patch:Partial<typeof active>)=>onChange({...value,plans:plans.map(p=>p===active?{...p,...patch}:p)});
  const add=()=>{
    let i=0,name='';
    do { name='方案 '+(i<26?String.fromCharCode(65+i):String(i+1));i++; }
    while(plans.some(p=>p.name.trim()===name));
    const id=crypto.randomUUID();
    onChange({...value,plans:[...plans,{id,name,rows:[],gates:[]}]});
    select(id);
  };
  const hasZero=plans.some(p=>p.name.trim()===LEGACY_PLAN_NAME);
  const addZero=()=>{
    if(!legacy||hasZero)return;
    const id=crypto.randomUUID();
    onChange({...value,plans:[{id,name:LEGACY_PLAN_NAME,...legacyPlanZero(legacy())},...plans]});
    select(id);
  };
  const [merged,setMerged]=useState('');
  const mergeZero=()=>{
    const zero=plans.find(p=>p.name.trim()===LEGACY_PLAN_NAME);
    if(!legacy||!zero)return;
    const {plan,added}=mergeLegacyIntoPlan(zero,legacy());
    if(added)onChange({...value,plans:plans.map(p=>p===zero?plan:p)});
    select(zero.id);
    setMerged(added?`已补入 ${added} 项（未勾选），保存后生效`:'方案 0 已包含旧版全部条目');
  };
  return <FishCaptureSettingsSection title="分路剃刀" hint={plans.length+' 个方案 · 已绑定 '+count+' / '+cards.length+(dirty?' · 未保存':'')}
    onToggle={e=>setOpen(e.currentTarget.open)}>
    {open && <div className="space-y-2 py-2 text-[11px]">
      <p className="text-muted-foreground">在「趋势指南针」的算法行绑定方案。未绑定则跳过分路筛选。共用方案的算法会一起更新。保存捕捞设置后生效。</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={locked} className={control+' text-primary'} onClick={add}>＋ 新建方案</button>
        {legacy && !hasZero && <button type="button" disabled={locked} className={control+' text-primary'} onClick={addZero}
          title="把旧版全局剃刀的各项按现有数值汇总成方案 0，全部不勾选">＋ 方案 0 · 汇总旧版</button>}
        {legacy && hasZero && <button type="button" disabled={locked} className={control+' text-primary'} onClick={mergeZero}
          title="把旧版全局剃刀和算法条件里方案 0 还没有的条目补进去，全部不勾选；已有条目不动">＋ 补入旧版到方案 0</button>}
        {merged && <span role="status" className="text-muted-foreground">{merged}</span>}
        {active && <>
          <select aria-label="编辑剃刀方案" className={control} value={active.id} onChange={e=>select(e.target.value)}>
            {plans.map(p=><option key={p.id} value={p.id}>{p.name||'未命名'}</option>)}
          </select>
          <input className={control+' w-36'} aria-label="剃刀方案名称" maxLength={48} disabled={locked} value={active.name} onChange={e=>update({name:e.target.value})}/>
          <span>已勾选 {[...active.rows,...active.gates].filter(r=>r.enabled).length} 项</span>
          <button type="button" className={control+' ml-auto'} disabled={locked||Object.values(bindings).includes(active.id)||roles.some(r=>r.razorId===active.id)}
            title="请先解除全部绑定" onClick={()=>onChange({...value,plans:plans.filter(p=>p!==active)})}>删除方案</button>
        </>}
      </div>
      {active && <div key={active.id} className="razor-list border-t pt-2">
        <p className="mb-1 font-medium">{active.name} · 任一条件命中即剔除，区间含两端</p>
        <CaptureExclusionFields pinPreset="occamB" unified={{
          add:kind=>update({gates:[...active.gates,newGate(kind)]}),
          rows:<RazorGateRows gates={active.gates} locked={locked} change={gates=>update({gates})}/>,
        }} rows={active.rows} enabled={!locked} onChange={rows=>update({rows})}/>
      </div>}
    </div>}
  </FishCaptureSettingsSection>;
}
