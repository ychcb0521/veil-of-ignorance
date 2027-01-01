import {HoldingCompassFields} from './HoldingCompassFields';
import { makeDbl5Sell } from '@/lib/fish/qualityDbl5Sell';
import {MIRROR_LOSS_REVIEW_KIND,MIRROR_PNL_THRESHOLD_VERSION,MIRROR_REVIEW_SCHEDULE_VERSION} from '@/lib/fish/qualityMirrorLossReview';
import {MIRROR_DEADLINE_KIND,MIRROR_DEADLINE_DEFAULT_HOURS} from '@/lib/fish/qualityMirrorDeadline';
import {FishMirrorLossReviewFields} from './FishMirrorLossReviewFields';
import {FishQualityBoxStopEditor} from './FishQualityBoxStopEditor';
import {POST_MIRROR_PROTECTION_VERSION} from '@/lib/fish/qualityPostMirrorProtection';
import {BOX_STOP_CHANNEL_LABELS,boxStopAlgorithmLabel,boxStopRuleEntries,BOX_STOP_KIND,BOX_BREAK_CHOICE,BOX_SECOND_BREAK_CHOICE,BOX_SECOND_EXIT_CHOICE,defaultBoxSecondExit,defaultBoxSecondBreak,defaultBoxBreak,defaultBoxStop} from '@/lib/fish/qualityBoxStop';
import { DBL5_RETEST_GUARD_VERSION } from '@/lib/dbl5m';
import { useFeatureDefinitions } from '@/hooks/useFeatureDefinitions';
import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { qualityFilterDefinitions, qualityFilterMenuChoices, type HoldingVetoDraft } from '@/lib/fish/qualityFilters';
import { TriggerCountField } from './TriggerCountField';
import { FishMetricTimeFields } from './FishMetricTimeFields';
import { LIMITED_STATIC_DRAWDOWN_CHOICE, LIMITED_STATIC_DRAWDOWN_LABEL, FREE_STATIC_DRAWDOWN_LABEL, isHoldingPriceChoice, ADDITION_PROFIT_KIND, ADDITION_PROFIT_LABEL, PAYOFF_STOP_KIND, type QualityOperator } from '@/lib/fish/qualityVeto';
import {mirrorHardStopStage} from '@/lib/fish/qualityMirrorHardStopStages';
import {scopeOf,type Scope} from '@/lib/fish/newWithdrawalDraft';

import {DIRECTIONAL_TWO_ADX_DEF} from '@/lib/deepDig/features';
import {STRENGTH_ID} from '@/lib/fish/strengthDefinition';

type Row=HoldingVetoDraft;
const net24Choice=STRENGTH_ID+':STRENGTH';
const net24Time={strength:{source:DIRECTIONAL_TWO_ADX_DEF,metric:'DIRECTIONAL_TWO_ADX',
  sourceTime:{interval:'5m'},hours:'24',mode:'net',compareHours:'6'}} satisfies NonNullable<Row['time']>;
function isNet24(row:Row){
  const s=row.time?.strength;
  return row.choice===net24Choice && !row.mirrorStage && !row.activation && row.enabled &&
    row.direction==='<' && Number(row.threshold)===0 && Number(row.count||1)===1 &&
    s?.metric==='DIRECTIONAL_TWO_ADX' && s.source.formula===DIRECTIONAL_TWO_ADX_DEF.formula &&
    s.mode==='net' && Number(s.hours)===24 && s.sourceTime?.interval==='5m' && !s.ranking;
}
type ExitView='亏损全平'|'盈利全平';
export type ExitFilter={exitView?:ExitView;onViewChange?:(view:ExitView)=>void};
function exitGroup(choice:string):ExitView|undefined {
  if(choice===PAYOFF_STOP_KIND || choice===ADDITION_PROFIT_KIND)return '盈利全平';
  if(isHoldingPriceChoice(choice)||choice===LIMITED_STATIC_DRAWDOWN_CHOICE||
    [BOX_STOP_KIND,BOX_BREAK_CHOICE,BOX_SECOND_BREAK_CHOICE,BOX_SECOND_EXIT_CHOICE,MIRROR_LOSS_REVIEW_KIND,MIRROR_DEADLINE_KIND].includes(choice))return '亏损全平';
}
type Props=ExitFilter & {compact?:boolean;scope:Scope | "all"; rows:Row[]; update:(next:Row[])=>void; labelPrefix:string};

const field='h-7 min-w-0 max-w-full rounded-md bg-muted/60 px-2 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring';
const action='flex items-center gap-1 rounded-md px-2 py-1.5 text-left text-xs hover:bg-primary/10 hover:text-primary';

// Fold exact copies in the view only. Keep the original indices, including interleaved stages.
function initialCopies(rows:Row[],scope:Scope | "all") {
  const copies=new WeakMap<Row,string>();
  if(scope==='before')for(const row of rows) {
    if(scopeOf(row)==='before' && row.threshold.trim())copies.set(row,JSON.stringify(row));
  }
  return copies;
}

function groupsFor(rows:Row[],scope:Scope | "all",copies:WeakMap<Row,string>) {
  const groups:number[][]=[];
  const seen=new Map<string,number[]>();
  rows.forEach((row,index)=>{
    if(scope!=='all' && scopeOf(row)!==scope)return;
    const key=copies.get(row);
    const previous=key && seen.get(key);
    if(previous)previous.push(index);
    else {
      const indices=[index];
      groups.push(indices);
      if(key)seen.set(key,indices);
    }
  });
  return groups;
}

export function NewWithdrawalRows({compact,scope,rows,update,labelPrefix,exitView,onViewChange}:Props) {
  const definitions=useFeatureDefinitions();
  const choices=useMemo(()=>qualityFilterMenuChoices(definitions),[definitions]);
  const metricDefinitions=useMemo(()=>qualityFilterDefinitions(definitions),[definitions]);
  const indicatorOptions=useMemo(()=>{
    const groups=new Map<string,typeof choices[number][]>();
    for(const choice of choices) {
      if(!groups.has(choice.group))groups.set(choice.group,[]);
      groups.get(choice.group)!.push(choice);
    }
    return [...groups].map(([group,items])=><optgroup key={group} label={group}>
      {items.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}
    </optgroup>);
  },[choices]);
  const cda=choices.find(c=>c.featureId==='cda'&&c.metric==='CDA')??choices.find(c=>c.featureId==='cda');
  const before=scope==='before',afterMirror=scope==='after';
  // Never collapse two independent rows just because a partially typed value matches.
  const [copies]=useState(()=>initialCopies(rows,scope));
  const visible=groupsFor(rows,scope,copies);
  const [showInactive,setShowInactive]=useState(false);
  // Retain the original row indices for edits, duplicate handling and frozen plans.
  const matches=(choice:string)=>!exitView || !exitGroup(choice) || exitGroup(choice)===exitView;
  const inactive=visible.filter(indices=>matches(rows[indices[0]].choice)&&!rows[indices[0]].enabled).length;
  const change=(i:number,fn:(row:Row)=>Row|null)=>update(rows.flatMap((row,index)=>{
    if(!visible[i].includes(index))return [row];
    const next=fn(row);
    const group=copies.get(row);
    if(next && group)copies.set(next,group);
    return next ? [next] : [];
  }));
  const patch=(i:number,p:Partial<Row>)=>change(i,row=>({...row,...p}));
  const stage=(row:Row):Row=>scope==='all'||scope==='general'||row.activation||row.mirrorStage
    ? row : {...row,mirrorStage:mirrorHardStopStage(scope)};

  function defaults(choice:string):Partial<Row> {
    switch(choice) {
      case MIRROR_LOSS_REVIEW_KIND:return {
        threshold:String(MIRROR_DEADLINE_DEFAULT_HOURS),direction:'>=',
        lossThreshold:{version:MIRROR_PNL_THRESHOLD_VERSION,unit:'percent',value:'0'},
        reviewSchedule:{version:MIRROR_REVIEW_SCHEDULE_VERSION,intervalHours:'0.5',endHours:12},
      };
      case PAYOFF_STOP_KIND:return {threshold:'5000',direction:'>='};
      case ADDITION_PROFIT_KIND:return {threshold:'5',geometricMultiple:'100',direction:'>='};
      case BOX_STOP_KIND:return {threshold:'0',boxStop:defaultBoxStop(definitions)};
      case BOX_BREAK_CHOICE:return {threshold:'0',boxStop:defaultBoxBreak(definitions,DBL5_RETEST_GUARD_VERSION)};
      case BOX_SECOND_EXIT_CHOICE:return {threshold:'0',boxStop:defaultBoxSecondExit(definitions,DBL5_RETEST_GUARD_VERSION)};
      case BOX_SECOND_BREAK_CHOICE:return {threshold:'0',boxStop:defaultBoxSecondBreak(definitions,DBL5_RETEST_GUARD_VERSION)};
      default:return isHoldingPriceChoice(choice)||choice===LIMITED_STATIC_DRAWDOWN_CHOICE ? {direction:'>='} : {};
    }
  }
  const add=(choice:string,extra:Partial<Row>={})=>{
    const row=stage({choice,direction:'>=',threshold:'',enabled:false,...defaults(choice),...extra});
    if (compact && !row.enabled) setShowInactive(true);
    update([...rows,row]);
  };
  const button=(label:string,choice:string,extra?:()=>Partial<Row>,aria?:string)=>
    !matches(choice)?null:<button type="button" className={action} aria-label={aria} onClick={()=>add(choice,extra?.())}>
      <Plus className="h-3 w-3 shrink-0"/>{label}
    </button>;
  const numbers={general:0,before:0,after:0};
  return <div data-testid="quality-holding-veto-editor" className={compact ? 'cook-rules' : 'divide-y divide-border/50 border-t border-border/50'}>
    {visible.map((indices,i)=>{
      const d=rows[indices[0]];
      const period=scopeOf(d);
      const before=period==='before',afterMirror=period==='after';
      const number=++numbers[period];
      const prefix=scope==='all' ? {general:'通用 ',before:'镜像前 ',after:'镜像后 未加仓 '}[period] : labelPrefix;
      if(!matches(d.choice))return null;
      if(compact && !d.enabled && !showInactive) return null;
      const choice=choices.find(c=>c.key===d.choice);
      const risk=isHoldingPriceChoice(d.choice)||d.choice===LIMITED_STATIC_DRAWDOWN_CHOICE;
      const addition=d.choice===ADDITION_PROFIT_KIND, payoff=d.choice===PAYOFF_STOP_KIND;
      const periodic=d.choice===MIRROR_LOSS_REVIEW_KIND, deadline=d.choice===MIRROR_DEADLINE_KIND||periodic;
      const box=[BOX_STOP_KIND,BOX_BREAK_CHOICE,BOX_SECOND_BREAK_CHOICE,BOX_SECOND_EXIT_CHOICE].includes(d.choice);
      const indicator=choice || d.saved?.snapshot;
      const label=prefix+'持仓否决 '+number;
      const review=periodic && <FishMirrorLossReviewFields compact={compact} draft={d} label={label+' '} onChange={next=>patch(i,next)}/>;
      const rule=box ? d.boxStop??defaults(d.choice).boxStop : undefined;
      const editor=rule && <FishQualityBoxStopEditor afterMirror={afterMirror} rule={rule}
          onChange={boxStop=>patch(i,{boxStop})} disabled={!d.enabled} prefix={prefix+'箱体止损 '+number+' '} definitions={definitions}/>;
      const boxEditor=compact && rule ? <details className="w-full pl-5" key={d.choice}>
        <summary className="cursor-pointer text-muted-foreground hover:text-primary">
          {boxStopRuleEntries(rule).filter(c=>c.enabled).map(({channel,rule:r})=>
            channel ? BOX_STOP_CHANNEL_LABELS[channel]+' · '+r.structure.buffer+(r.structure.bufferUnit==='atr'?' ATR':'%')
              : boxStopAlgorithmLabel(r)).join(' ／ ') || '两路均未启用'} · 参数
        </summary>
        {editor}
      </details> : editor;
      return <div key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 py-1.5 text-xs">
        <input type="checkbox" className="h-3.5 w-3.5 shrink-0 accent-primary" aria-label={prefix+'启用持仓否决 '+number}
          checked={d.enabled} onChange={e=>{
            if (compact && !e.target.checked) setShowInactive(true);
            patch(i,{enabled:e.target.checked});
          }}/>
        <select aria-label={label+' 指标'} className={field+' flex-[1_1_10rem]'} value={d.choice}
          onChange={e=>{
            const next=e.target.value;
            const group=exitGroup(next);
            if(exitView && group && group!==exitView)onViewChange?.(group);
            change(i,row=>stage({choice:next,enabled:row.enabled,direction:row.direction,threshold:row.threshold.startsWith('[')?'':row.threshold,
              mirrorStage:row.mirrorStage??(period==='general'?undefined:mirrorHardStopStage(period)),...defaults(next)}));
          }}>
          {d.choice.includes(':')&&!choice&&<option disabled value={d.choice}>已保存指标 · {d.saved?.label??d.choice}</option>}
          <optgroup label="回撤">
            <option value={LIMITED_STATIC_DRAWDOWN_CHOICE}>{LIMITED_STATIC_DRAWDOWN_LABEL}</option>
            <option value="static-drawdown">{FREE_STATIC_DRAWDOWN_LABEL}</option>
            <option value="dynamic-drawdown">动态最大回撤</option>
            <option value="drop-1m">1 分钟内跌幅</option>
            <option value="drop-5m">5 分钟内跌幅</option>
          </optgroup>
          {!before && <optgroup label="止盈">
            <option value={PAYOFF_STOP_KIND}>盈亏比止盈</option>
            <option value={ADDITION_PROFIT_KIND}>{ADDITION_PROFIT_LABEL}</option>
          </optgroup>}
          {before && <option value={MIRROR_LOSS_REVIEW_KIND}>未镜像盈亏定时终止</option>}
          {deadline&&!periodic && <option value={MIRROR_DEADLINE_KIND}>限时未实现镜像平衡减仓（原版）</option>}
          <optgroup label="箱体止损">
            <option value={BOX_STOP_KIND}>箱体算法 · K 硬止损</option>
            <option value={BOX_BREAK_CHOICE}>防守线断裂即退出</option>
            {!before && <option value={BOX_SECOND_BREAK_CHOICE}>首次断裂停加仓，二次退出</option>}
            <option value={BOX_SECOND_EXIT_CHOICE}>首次断裂观察，二次退出</option>
          </optgroup>
          {indicatorOptions}
        </select>
        {indicator&&<HoldingCompassFields row={d} label={label} patch={p=>patch(i,p)}/>}
        {!indicator&&!addition&&!box&&!deadline&&<div className="flex items-center gap-1.5">
          <select aria-label={label+' 方向'} className={field+' w-14'} value={d.direction} disabled={risk||payoff}
            onChange={e=>patch(i,{direction:e.target.value as QualityOperator})}>
            {(risk||payoff?['>=']:['>=','>','<=','<']).map(v=><option key={v} value={v}>{v==='>='?'≥':v==='<='?'≤':v}</option>)}
          </select>
          <input aria-label={label+' 阈值'} type="number" step="any" min={risk?0:undefined} max={risk?100:undefined}
            placeholder="阈值" className={field+' w-20 text-right tabular-nums'} value={d.threshold} onChange={e=>patch(i,{threshold:e.target.value})}/>
          <span className="w-4 text-muted-foreground">{risk?'%':payoff?'R':''}</span>
        </div>}
        {indicator && <TriggerCountField label={label} value={d.count} onChange={count=>patch(i,{count})}/>}
        {indices.length>1 && <span className="text-muted-foreground" title="修改或移除时同步处理所有相同条目">相同 ×{indices.length}</span>}
        {scope!=='all'&&afterMirror&&!deadline&&<button type="button" className="text-[11px] text-primary" aria-label={'将镜像后条件 '+number+' 改为全程生效'}
          onClick={()=>patch(i,{activation:undefined,mirrorStage:undefined})}>移至通用</button>}
        {compact && review}
        <button type="button" aria-label={prefix+'删除持仓否决 '+number} className="ml-auto rounded p-1 text-muted-foreground hover:text-destructive"
          onClick={()=>change(i,()=>null)}><X className="h-3.5 w-3.5"/></button>
        {!compact && review}
        {deadline&&!periodic&&<label className="inline-flex flex-wrap items-center gap-1">持仓
          <input aria-label={label+' 镜像时限（小时）'} type="number" min={1/60} max={8784} step="any"
            className={field+' w-20'} value={d.threshold} onChange={e=>patch(i,{threshold:e.target.value})}/>小时未镜像即清仓
        </label>}
        {indicator && <FishMetricTimeFields compactVeto={compact} label={label} className="basis-full pl-4"
          metric={d.saved?.metric ?? choice?.metric} definition={choice && metricDefinitions.get(choice.featureId)}
          snapshot={d.saved?.snapshot} time={d.time} onChange={time=>patch(i,{time})}/>}
        {boxEditor}
        {addition&&<div className={compact?"flex flex-wrap items-center gap-2":"flex w-full flex-wrap items-center gap-2"}>
          <label>几何仓位 ≥ <input aria-label={label+' 几何仓位倍数'} type="number" min="0" step="any" value={d.geometricMultiple??'100'}
            className={field+' w-20'} onChange={e=>patch(i,{geometricMultiple:e.target.value})}/> 倍</label>
          <label>且价格高出均衡价 ≥ <input aria-label={label+' 均衡价涨幅'} type="number" min="0" step="any" value={d.threshold}
            className={field+' w-20'} onChange={e=>patch(i,{threshold:e.target.value})}/> %</label>
        </div>}
      </div>;
    })}
    {compact && inactive>0 && <button type="button" aria-expanded={showInactive} data-settings-image-skip=""
      className="col-span-full w-fit py-1.5 text-muted-foreground hover:text-primary" onClick={()=>setShowInactive(!showInactive)}>
      {showInactive?'收起':'展开'}未启用条件（{inactive}）
    </button>}
    <details className="pt-1 text-xs" data-settings-image-skip="">
      <summary className="w-fit cursor-pointer py-1 text-primary">添加条件</summary>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-1 rounded-md bg-muted/40 p-1" onClick={e=>{
        if(!(e.target instanceof Element)||!e.target.closest('button'))return;
        const menu=e.currentTarget.closest('details');
        if(menu){menu.open=false;menu.querySelector('summary')?.focus();}
      }}>
        {(scope==='all'||scope==='general') && !rows.some(isNet24) &&
          button('双因素 ADX · 24h 净累计 < 0',net24Choice,()=>({
            enabled:true,direction:'<',threshold:'0',time:structuredClone(net24Time),
          }))}
        {exitView==='盈利全平' && cda ? button('添加指标条件',cda.key) : button('添加否决条件','static-drawdown')}
        {before&&button('添加镜像限时终止',MIRROR_LOSS_REVIEW_KIND)}
        {button('添加箱体终止',BOX_STOP_KIND,()=>({direction:'<='}))}
        {before&&button('添加 DBL-5 防守线和急拉线',BOX_STOP_KIND,()=>({
          direction:'<=',boxStop:makeDbl5Sell('sell-dbl5-guard+impulse1115',0,definitions).rule.boxSell,
        }))}
        {button('防守线断裂即退出',BOX_BREAK_CHOICE,()=>({direction:'<='}),before?'添加防守线断裂即退出（镜像前）':undefined)}
        {!before&&button('首次断裂停加仓，二次退出',BOX_SECOND_BREAK_CHOICE,()=>({direction:'<='}))}
        {button('首次断裂观察，二次退出',BOX_SECOND_EXIT_CHOICE,()=>({direction:'<='}),afterMirror?'添加防守线首次观察、二次退出（镜像后）':undefined)}
        {!before&&button('添加加仓止盈约束',ADDITION_PROFIT_KIND)}
        {!before&&button('添加盈亏比止盈',PAYOFF_STOP_KIND,()=>({enabled:true}))}
        {afterMirror&&cda&&button('添加 CDA＜−15',cda.key,()=>({direction:'<',threshold:'-15',activation:POST_MIRROR_PROTECTION_VERSION}))}
      </div>
    </details>
  </div>;
}
