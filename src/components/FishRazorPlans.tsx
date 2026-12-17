import {RazorGateRows,newGate,gateDraft,parseGate,type GateDraft} from './FishRazorRows';
import type {RazorBand} from '@/lib/fish/razorLimits';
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

const control='h-6 min-w-0 rounded border bg-background px-2 disabled:opacity-50';
export function FishRazorPlans({cards,book,draft,locked,onChange}:{
  cards:FishCard[];book?:RazorBook;draft?:RazorDraft;locked:boolean;onChange:(value:RazorDraft)=>void;
}) {
  const [selected,select]=useState('');
  const [open,setOpen]=useState(false);
  const value=useMemo(()=>{
    try { return draft??editRazors(book); } catch { return null; }
  },[draft,book]);
  if(!value) return <p role="alert">剃刀方案校验失败，请重新载入完整模板。</p>;
  const {plans,bindings}=value;
  const active=plans.find(p=>p.id===selected)??plans[0];
  const routes=new Map(cards.map(card=>[razorRoute(card.featureId,card.pref.statistic),card]));
  const count=[...routes.keys()].filter(key=>bindings[key]).length;
  const update=(patch:Partial<typeof active>)=>onChange({...value,plans:plans.map(p=>p===active?{...p,...patch}:p)});
  const add=()=>{
    let i=0,name='';
    do { name='方案 '+(i<26?String.fromCharCode(65+i):String(i+1));i++; }
    while(plans.some(p=>p.name.trim()===name));
    const id=crypto.randomUUID();
    onChange({...value,plans:[...plans,{id,name,rows:[],gates:[]}]});
    select(id);
  };
  return <FishCaptureSettingsSection title="分路剃刀" hint={plans.length+' 个方案 · 已绑定 '+count+' / '+routes.size+(draft?' · 未保存':'')}
    onToggle={e=>setOpen(e.currentTarget.open)}>
    {open && <div className="space-y-2 py-2 text-[11px]">
      <p className="text-muted-foreground">按特征值和统计量分别筛选，再取并集或交集。未绑定则跳过。共用方案的算法会一起更新。保存捕捞设置后生效。</p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={locked} className={control+' text-primary'} onClick={add}>＋ 新建方案</button>
        {active && <>
          <select aria-label="编辑剃刀方案" className={control} value={active.id} onChange={e=>select(e.target.value)}>
            {plans.map(p=><option key={p.id} value={p.id}>{p.name||'未命名'}</option>)}
          </select>
          <input className={control+' w-36'} aria-label="剃刀方案名称" maxLength={48} disabled={locked} value={active.name} onChange={e=>update({name:e.target.value})}/>
          <span>已勾选 {[...active.rows,...active.gates].filter(r=>r.enabled).length} 项</span>
          <button type="button" className={control+' ml-auto'} disabled={locked||Object.values(bindings).includes(active.id)}
            title="请先解除全部绑定" onClick={()=>onChange({...value,plans:plans.filter(p=>p!==active)})}>删除方案</button>
        </>}
      </div>
      {Object.entries({...Object.fromEntries([...routes.keys()].map(key=>[key,''])),...bindings}).map(([key,id])=>{
        const card=routes.get(key);
        const [feature,stat]=JSON.parse(key);
        const label=feature==='adx-signed-return-v1'?'ADX-自制':feature==='bss'?'BSS':card?.frozen?.definition.short || feature;
        const metric=stat==='avg_ADX_SIGNED_RETURN'||stat==='avg_BSS'?'avg':
          stat==='avg_ADX_SIGNED_RETURN_2'||stat==='avg_BSS_2'?'avg₂':stat;
        const title=label+' · '+metric;
        return <label key={key} className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-1">
          <span className="min-w-0 break-all">{title}{!card?'（未在本轮）':''}</span>
          <select className={control+' ml-auto w-40'} aria-label={'绑定剃刀 '+title} disabled={locked} value={id}
            onChange={e=>{
              const next={...bindings};
              if(e.target.value) {next[key]=e.target.value;select(e.target.value);}
              else delete next[key];
              onChange({...value,bindings:next});
            }}>
            <option value="">不绑定</option>
            {plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>;
      })}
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
