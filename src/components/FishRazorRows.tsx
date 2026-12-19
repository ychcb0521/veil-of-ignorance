import {bandMode,gateLabels,isStarGateKind,starGateDefaults,type RazorGate,type RazorLimit} from '@/lib/fish/razorLimits';
import {readPersistedStateRaw} from '@/lib/persistedStateStorage';
import {getUserPrefix} from '@/lib/userStoragePrefix';
import {parseBlacklistText,decodeCaptureBlacklist,FISH_CAPTURE_BLACKLIST_KEY} from '@/lib/fish/captureBlacklist';

export type LimitDraft={mode:RazorLimit['mode'];lower:string;upper:string};
export type GateDraft=LimitDraft & {kind:RazorGate['kind'];enabled:boolean;window:string;text:string};
export function limitDraft(limit:RazorLimit):LimitDraft {
  return {mode:limit.mode,lower:String(limit.lower),upper:'upper' in limit?String(limit.upper):''};
}
const number=(s:string)=>s.trim()?Number(s):NaN;
export function parseLimit(d:LimitDraft):RazorLimit {
  const lower=number(d.lower);
  return bandMode(d.mode)?{mode:d.mode,lower,upper:number(d.upper)}:{mode:d.mode,lower};
}
export function gateDraft(g:RazorGate):GateDraft {
  return {kind:g.kind,enabled:g.enabled,window:'window' in g?String(g.window):'',
    text:g.kind==='blacklist'?g.bases.join(' '):'',...limitDraft('limit' in g?g.limit:{mode:'>',lower:0})};
}
export function parseGate(d:GateDraft):RazorGate {
  const {kind,enabled}=d;
  if(isStarGateKind(kind))return {kind,enabled,limit:parseLimit(d)};
  if(kind==='blacklist')return {kind,enabled,bases:parseBlacklistText(d.text)};
  if(kind==='crowd'||kind==='wick'||kind==='turnover')return {kind,enabled,window:number(d.window),limit:parseLimit(d)};
  return {kind,enabled};
}
/** 本账号已保存的旧版币种黑名单；读不到时为空。 */
export function savedBlacklist():string[] {
  try{return decodeCaptureBlacklist(readPersistedStateRaw(getUserPrefix()+FISH_CAPTURE_BLACKLIST_KEY));}
  catch{return [];}
}
export function newGate(kind:RazorGate['kind']):GateDraft {
  const base={kind,enabled:true,mode:'>' as const,lower:'',upper:'',window:'',text:''};
  if(isStarGateKind(kind)){
    const {lower,enabled}=starGateDefaults[kind];
    return {...base,lower:String(lower),enabled};
  }
  if(kind==='turnover')return {...base,mode:'<',window:'1',lower:'600000'};
  if(kind==='crowd')return {...base,mode:'>=',window:'60',lower:'3'};
  if(kind==='wick')return {...base,window:'12',lower:'5'};
  return base;
}

export function RazorLimitFields({label,value,disabled,onChange}:{
  label:string;value:LimitDraft;disabled:boolean;onChange:(v:LimitDraft)=>void;
}) {
  const band=bandMode(value.mode);
  return <>
    <select aria-label={label+' 比较方式'} disabled={disabled} value={value.mode}
      onChange={e=>onChange({...value,mode:e.target.value as LimitDraft['mode']})}>
      <option value="inside">区间内剔除</option><option value="outside">区间外剔除</option>
      {['>','>=','<','<='].map(op=><option key={op} value={op}>{op.replace('>=','≥').replace('<=','≤')} 剔除</option>)}
    </select>
    <input type="number" step="any" aria-label={label+(band?' 下限':' 阈值')} placeholder={band?'下限':'阈值'}
      disabled={disabled} value={value.lower} onChange={e=>onChange({...value,lower:e.target.value})}/>
    {band && <><span>至</span><input type="number" step="any" placeholder="上限" aria-label={label+' 上限'}
      disabled={disabled} value={value.upper} onChange={e=>onChange({...value,upper:e.target.value})}/></>}
  </>;
}

export function RazorGateRows({gates,locked,change}:{gates:GateDraft[];locked:boolean;change:(rows:GateDraft[])=>void}) {
  const savedList=savedBlacklist;
  return <>{gates.map((g,i)=>{
    const label=gateLabels[g.kind]+' '+(i+1);
    const disabled=locked||!g.enabled;
    const patch=(p:Partial<GateDraft>)=>change(gates.map((v,j)=>i===j?{...v,...p}:v));
    return <div key={i} className="fish-razor-rule">
      <input type="checkbox" aria-label={'启用'+label} checked={g.enabled} disabled={locked} onChange={e=>patch({enabled:e.target.checked})}/>
      <span className="razor-label">{gateLabels[g.kind]}</span>
      {g.kind==='short'?'6 根偏弱':g.kind==='joint'?'12 根偏弱，且 6 根或 18 根偏弱':g.kind==='ctba'?'5 分钟原值 ≤ avg₂':
        g.kind==='blacklist'?<><input type="text" className="min-w-0 flex-1" aria-label={label+' 名单'} disabled={disabled}
          placeholder="币名或交易对，用空格或逗号分隔" value={g.text} onChange={e=>patch({text:e.target.value})}/>
          {!g.text.trim()&&<button type="button" className="shrink-0 text-primary disabled:opacity-40"
            disabled={disabled||!savedList().length} onClick={()=>patch({text:savedList().join(' ')})}>复制旧名单</button>}</>:
        isStarGateKind(g.kind)?<>
          <RazorLimitFields value={g} disabled={disabled} label={label} onChange={patch}/>
          <span className="razor-unit text-muted-foreground">%</span>
        </>:<>
          <RazorLimitFields value={g} disabled={disabled} label={label} onChange={patch}/>
          <span className="razor-unit text-muted-foreground">{g.kind==='crowd'?'币':g.kind==='wick'?'× ATR(14)':'USDT'}</span>
          <label className="razor-window">回看
          {g.kind==='turnover'?<select value={g.window} disabled={disabled} aria-label={label+' 窗口'} onChange={e=>patch({window:e.target.value})}>
            {[1,12,24].map(n=><option key={n}>{n}</option>)}</select>:
            <input type="number" step="any" value={g.window} aria-label={label+' 窗口'} disabled={disabled} onChange={e=>patch({window:e.target.value})}/>}
          <span>{g.kind==='crowd'?'分钟':'小时'}</span></label>
        </>}
      <button type="button" className="ml-auto h-7 w-7 text-muted-foreground hover:text-destructive" disabled={locked}
        aria-label={'移除'+label} onClick={()=>change(gates.filter((_,j)=>j!==i))}>×</button>
    </div>;
  })}</>;
}
