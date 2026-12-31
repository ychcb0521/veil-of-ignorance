import {MEMORY5,ATR5_HIGH,ATR5,ATR15,HOURLY_BELOW_GATE,HOURLY_ADX_GATE,DECAY_GATE,AMPLITUDE_GATE,isFallingKind,isRangeKind,isStudyKind,fixedDefaults,ADX_ATR_RAZOR,ADX_RAZOR,bandMode,gateLabels,isStarGateKind,starGateDefaults,WINDOW_MDD_HOURS,type RazorGate,type RazorLimit} from '@/lib/fish/razorLimits';
import {readPersistedStateRaw} from '@/lib/persistedStateStorage';
import {getUserPrefix} from '@/lib/userStoragePrefix';
import {parseBlacklistText,decodeCaptureBlacklist,FISH_CAPTURE_BLACKLIST_KEY} from '@/lib/fish/captureBlacklist';

export type LimitDraft={mode:RazorLimit['mode'];lower:string;upper:string};
export type GateDraft=LimitDraft & {addedInEditor?:true;kind:RazorGate['kind'];enabled:boolean;window:string;text:string};
export function limitDraft(limit:RazorLimit):LimitDraft {
  return {mode:limit.mode,lower:String(limit.lower),upper:'upper' in limit?String(limit.upper):''};
}
const number=(s:string)=>s.trim()?Number(s):NaN;
export function parseLimit(d:LimitDraft):RazorLimit {
  const lower=number(d.lower);
  return bandMode(d.mode)?{mode:d.mode,lower,upper:number(d.upper)}:{mode:d.mode,lower};
}
export function gateDraft(g:RazorGate):GateDraft {
  if(g.kind===ATR5_HIGH)return {...newGate(g.kind),enabled:g.enabled,upper:String(g.lowerExclusive)};
  if(g.kind===MEMORY5||g.kind===ATR5||g.kind===ATR15||g.kind===HOURLY_BELOW_GATE)return {...newGate(g.kind),enabled:g.enabled,upper:String(g.upperExclusive)};
  if(g.kind===HOURLY_ADX_GATE)return {...newGate(g.kind),enabled:g.enabled,lower:String(g.lower),upper:String(g.upperExclusive)};
  return {kind:g.kind,enabled:g.enabled,window:'window' in g?String(g.window):'',
    text:g.kind==='blacklist'?g.bases.join(' '):'',...limitDraft('limit' in g?g.limit:{mode:'>',lower:0})};
}
export function parseGate(d:GateDraft):RazorGate {
  const {kind,enabled}=d;
  if(kind===ATR5_HIGH)return {kind,enabled,lowerExclusive:number(d.upper)};
  if(kind===MEMORY5||kind===ATR5||kind===ATR15||kind===HOURLY_BELOW_GATE)return {kind,enabled,upperExclusive:number(d.upper)};
  if(kind===HOURLY_ADX_GATE)return {kind,enabled,lower:number(d.lower),upperExclusive:number(d.upper)};
  if(kind===ADX_RAZOR||kind===ADX_ATR_RAZOR)return {kind,enabled,limit:{mode:'<',lower:number(d.lower)}};
  if(isRangeKind(kind)||isStudyKind(kind))return {kind,enabled,limit:parseLimit(d)};
  if(isStarGateKind(kind))return {kind,enabled,limit:parseLimit(d)};
  if(kind==='blacklist')return {kind,enabled,bases:parseBlacklistText(d.text)};
  if(kind==='crowd'||kind==='wick'||kind==='turnover'||kind==='window-mdd-1m-v1')return {kind,enabled,window:number(d.window),limit:parseLimit(d)};
  return {kind,enabled};
}
/** 本账号已保存的旧版币种黑名单；读不到时为空。 */
export function savedBlacklist():string[] {
  try{return decodeCaptureBlacklist(readPersistedStateRaw(getUserPrefix()+FISH_CAPTURE_BLACKLIST_KEY));}
  catch{return [];}
}
export function newGate(kind:RazorGate['kind']):GateDraft {
  const base:GateDraft={kind,enabled:true,mode:'>' as const,lower:'',upper:'',window:'',text:''};
  if(kind===MEMORY5)return {...base,mode:'<',upper:'0'};
  if(kind===ATR5_HIGH)return {...base,enabled:false,mode:'>',upper:'4.5'};
  if(kind===ATR5||kind===ATR15)return {...base,enabled:false,mode:'<',upper:kind===ATR5?'0.3':'1'};
  if(kind===HOURLY_BELOW_GATE)return {...base,enabled:false,mode:'<',upper:'-5'};
  if(kind===HOURLY_ADX_GATE)return {...base,enabled:false,mode:'inside',lower:'-10',upper:'-5'};
  if(isRangeKind(kind)||isStudyKind(kind))return {...base,enabled:kind!==DECAY_GATE,mode:fixedDefaults[kind].mode,lower:String(fixedDefaults[kind].lower)};
  if(isStarGateKind(kind)){
    const {lower,enabled}=starGateDefaults[kind];
    return {...base,lower:String(lower),enabled};
  }
  if(kind===ADX_RAZOR||kind===ADX_ATR_RAZOR)return {...base,enabled:false,mode:'<',lower:'25'};
  if(kind==='window-mdd-1m-v1')return {...base,enabled:false,window:'3',lower:'3'};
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

const pinnedKinds=['window-mdd-1m-v1','day-gap-1m-v1','day-rise-1m-v1','day-vol-1m-v1',ADX_RAZOR,ADX_ATR_RAZOR] as const;
const displayKind=(kind:GateDraft['kind'])=>kind==='day-mdd-1m-v1'?'window-mdd-1m-v1':kind;

// Preserve original indices and frozen plan contents. A newly added row must
// stay editable even when its default is off.
const omitUnchecked=new Set<GateDraft['kind']>([...pinnedKinds,'short','joint','ctba','crowd']);
function displayRows(gates:GateDraft[]){
  const rows=gates.map((gate,index)=>({gate,index})).filter(({gate})=>
    gate.enabled||gate.addedInEditor||!omitUnchecked.has(displayKind(gate.kind)));
  return [...pinnedKinds.flatMap(kind=>rows.filter(({gate})=>displayKind(gate.kind)===kind)),
    ...rows.filter(({gate})=>!pinnedKinds.some(kind=>kind===displayKind(gate.kind)))];
}

export function RazorGateRows({gates,locked,change}:{gates:GateDraft[];locked:boolean;change:(rows:GateDraft[])=>void}) {
  const savedList=savedBlacklist;
  return <>{displayRows(gates).map(({gate:g,index:i},position)=>{
    const kind=displayKind(g.kind);
    const mdd=kind==='window-mdd-1m-v1';
    const label=gateLabels[g.kind]+' '+((mdd||kind===ADX_RAZOR||kind===ADX_ATR_RAZOR||isStarGateKind(kind)?position:i)+1);
    const disabled=locked||!g.enabled;
    const patch=(p:Partial<GateDraft>)=>change(gates.map((v,j)=>i===j?{...v,...p}:v));
    return <div key={position} className="fish-razor-rule">
      <input type="checkbox" aria-label={'启用'+label} checked={g.enabled} disabled={locked} onChange={e=>patch({enabled:e.target.checked})}/>
      <span className="razor-label">{gateLabels[kind]}</span>
      {g.kind==='short'?'6 根偏弱':g.kind==='joint'?'12 根偏弱，且 6 根或 18 根偏弱':g.kind==='ctba'?'5 分钟原值 ≤ avg₂':
        g.kind==='blacklist'?<><input type="text" className="min-w-0 flex-1" aria-label={label+' 名单'} disabled={disabled}
          placeholder="币名或交易对，用空格或逗号分隔" value={g.text} onChange={e=>patch({text:e.target.value})}/>
          {!g.text.trim()&&<button type="button" className="shrink-0 text-primary disabled:opacity-40"
            disabled={disabled||!savedList().length} onClick={()=>patch({text:savedList().join(' ')})}>复制旧名单</button>}</>:
        g.kind===MEMORY5?<>＜ <input type="number" step="any" aria-label={label+' 阈值'} disabled={disabled} value={g.upper} onChange={e=>patch({upper:e.target.value})}/> <span className="text-muted-foreground">剔除 · 14 根，平滑 3，记忆 7，正量 1.5，负量 0.7，最小分母 1</span></>:
        (g.kind===ATR5_HIGH||g.kind===ATR5||g.kind===ATR15)?<>{g.kind===ATR5_HIGH?'＞':'＜'} <input type="number" min="0" step="any" aria-label={label+' 阈值'} disabled={disabled} value={g.upper} onChange={e=>patch({upper:e.target.value})}/>% <span className="text-muted-foreground">剔除 · 已收盘 ATR(14) ÷ 信号价</span></>:
        (g.kind===HOURLY_ADX_GATE||g.kind===HOURLY_BELOW_GATE)?<>
          <select aria-label={label+' 比较方式'} disabled={disabled} value={g.kind} onChange={e=>{
            const single=e.target.value===HOURLY_BELOW_GATE;
            patch({kind:single?HOURLY_BELOW_GATE:HOURLY_ADX_GATE,mode:single?'<':'inside',
              lower:single?g.lower:g.lower||String(Number(g.upper)-5)});
          }}>
            <option value={HOURLY_BELOW_GATE}>原值 ＜</option>
            <option value={HOURLY_ADX_GATE}>区间内</option>
          </select>
          {g.kind===HOURLY_ADX_GATE&&<><input type="number" step="any" aria-label={label+' 下限'} disabled={disabled}
          value={g.lower} onChange={e=>patch({lower:e.target.value})}/>
          <span>≤ 原值 ＜</span></>}
          <input type="number" step="any" aria-label={label+(g.kind===HOURLY_ADX_GATE?' 上限':' 阈值')} disabled={disabled}
            value={g.upper} onChange={e=>patch({upper:e.target.value})}/>
          <span className="text-muted-foreground">剔除 · 信号时已收盘 1h · 带方向的两因素 ADX（14，3）</span></>:
        (g.kind===DECAY_GATE||g.kind===AMPLITUDE_GATE)?<>
          <RazorLimitFields value={g} disabled={disabled} label={label} onChange={patch}/>
          <span className="text-muted-foreground">{fixedDefaults[g.kind].detail}</span></>:
        (isRangeKind(g.kind)||isStudyKind(g.kind))?<><span>{g.mode==='>='?'≥':g.mode}</span>
          <input type="number" {...(isFallingKind(g.kind)?{min:2,max:5,step:1}:{step:'any'})} aria-label={label+' 阈值'} disabled={disabled} value={g.lower} onChange={e=>patch({lower:e.target.value})}/>
          <span>{g.kind==='price-position-30m-v1'?'% ':isFallingKind(g.kind)?'次 ':''}剔除</span><span className="text-muted-foreground">{fixedDefaults[g.kind].detail}</span></>:
        (g.kind===ADX_RAZOR||g.kind===ADX_ATR_RAZOR)?<><span>原值 &lt;</span>
          <input type="number" step="any" aria-label={label+' 阈值'} disabled={disabled} value={g.lower}
            onChange={e=>patch({lower:e.target.value})}/>
          <span>剔除</span><span className="text-muted-foreground">信号时已收盘 5m · 14 根 · 权重 10</span></>:
        mdd||isStarGateKind(g.kind)?<>
          <RazorLimitFields value={g} disabled={disabled} label={label} onChange={patch}/>
          <span className="razor-unit text-muted-foreground">%</span>
          {mdd&&<label className="razor-window">回看
            <select value={g.kind==='day-mdd-1m-v1'?'24':g.window} disabled={disabled}
              aria-label={label+' 窗口'} onChange={e=>patch({kind:'window-mdd-1m-v1',window:e.target.value})}>
              {WINDOW_MDD_HOURS.map(hours=><option key={hours}>{hours}</option>)}
            </select>小时
          </label>}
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
