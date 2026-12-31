import {CookingSection} from './CookingSection';
import {createContext,type ReactNode} from 'react';
import {MEMORY5} from '@/lib/fish/razorLimits';
import {a5Gap,type PaperGap} from '@/lib/fish/paperGap';

export const GapRules=createContext<{loss?:ReactNode;profit?:ReactNode;balance?:ReactNode;trigger?:ReactNode;inspection?:ReactNode}>({});
export function PaperGapEditor({value,set,basic,position,children,memory}:{basic?:ReactNode;memory?:boolean;value?:PaperGap;set:(v?:PaperGap)=>void;position?:ReactNode;children?:ReactNode}){
 const visible=value?.windows.map((w,i)=>({...w,i})).filter(w=>!(w.from===240 && w.until==null && w.reset));
 const intervals=visible?.filter(w=>w.enabled).map(w=>w.until==null?`≥ ${w.from} h`:`${w.from}–${w.until} h`);
 const profit=memory&&<p className="text-xs">模拟全平 · 整笔净盈时，5 分钟量能充沛度·记忆原值 ＜ −10</p>;
 const loss=value&&<div className="text-xs">
    {memory&&<p>模拟全平 · 整笔净亏时，5 分钟量能充沛度·记忆原值 ＜ −1</p>}
    <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={!!value.lossGuard} onChange={e=>set({...value,lossGuard:e.target.checked?'paper-dbl5-loss-v1':undefined})}/>A5-B · 镜像前 DBL-5 红叉，下一分钟开盘亏损或平价全平，盈利忽略（模拟）</label>
    <div className="flex flex-wrap items-center gap-2 py-2">
      <label><input type="checkbox" checked={value.minuteExitPct!==undefined} onChange={e=>set({...value,minuteExitPct:e.target.checked?15:undefined})}/> 1分钟急跌保护（仅模拟）</label>
      {value.minuteExitPct===15 && value.doubleVeto?.addition?.maxRounds===4 && <p>新版 A5-C 四次均衡加仓 v3 新模拟仓使用滚动 60 秒回撤超过 14% 全平，替代下方旧版 15% 规则。其他自定义阈值仍按单分钟计算。</p>}
      {value.minuteExitPct!==undefined&&<label>原规则 · 单分钟开盘至最低或最高至收盘回撤超过
        <input aria-label="1分钟急跌保护阈值" type="number" min="0.01" max="99.99" step="any" className="mx-1 w-16 rounded border bg-background px-2" value={value.minuteExitPct||''} onChange={e=>set({...value,minuteExitPct:Number(e.target.value)})}/>% 全平</label>}
    </div>
 </div>;
 const inspection=value?.doubleVeto&&<div className="space-y-1 rounded-md bg-muted/50 p-3 text-xs">
      {value.doubleVeto.version!=='a5c-double-v1'&&<div className="font-medium">本笔持仓累计否决 3 次后停止加仓。同一时刻只计一次，加仓成功不清零，退出规则不变。</div>}
      {value.doubleVeto.version==='a5c-net12-v4'&&<div>加仓否决 · 带方向的两因素 ADX 原值（14 / 3），最近 48 根已收盘 15 分钟 K 线的 12 小时净累积 ＜ 0。缺读数时跳过本次加仓。</div>}
      {(value.doubleVeto.version==='a5c-double-raw4-v3'||value.doubleVeto.version==='a5c-net12-v4')&&<div>方案 0 含 5 分钟 ATR 占比 ＜0.3% 或 ＞4.5%、15 分钟 ＜{value.doubleVeto.capture.razors?.plans[0]?.gates?.flatMap(g=>g.kind==='atr14-15m-signal-pct-v1'?[g.upperExclusive]:[])[0]??1}% 否决。另查已收盘 15 分钟原版、自制双因素 ADX 原值，任一 ＜−4 否决。</div>}
      {value.doubleVeto.capture.razors?.plans.flatMap(p=>p.gates??[]).map((g,i)=>g.kind===MEMORY5&&g.enabled?<div key={i}>加仓否决 · 量能充沛度·记忆 5分钟原值 ＜ {g.upperExclusive}（14 / 3 / 7，正负权重 1.5 / 0.7，最小分母 1）</div>:null)}
      <div>每次先查方案 0 的 {value.doubleVeto.capture.razors.plans.reduce((n,p)=>n+p.rules.filter(r=>r.enabled).length+(p.gates??[]).filter(g=>g.enabled).length,0)} 项否决，再核验五项趋势佐证。缺读数跳过。加仓后按最新均衡线或 AVG₂ 退出。</div>
 </div>;
 const addition=value?.doubleVeto?.addition;
 const balance=addition&&<div className="space-y-1 text-xs">
    <strong>A5-C · 平衡线位置及冗余</strong>
    {(addition.rounds?.length?addition.rounds:[addition]).map(({structure},i)=>structure&&
      <div key={i}>{addition.rounds?.length?`第 ${i+1} 轮`:'各轮'} · {structure.kSource==='guard'?'防守线':'箱体支撑'} − {structure.buffer} {structure.bufferUnit==='atr'?'ATR':'%'}</div>)}
 </div>;
 const trigger=value?.doubleVeto&&<div className="space-y-1 text-xs">
      <strong className="text-primary">A5-C · 模拟镜像后均衡加仓</strong>
      <div>DBL-5 新箱体确认 · 仅实线 · 最多 {value.doubleVeto.addition.maxRounds} 次 · 不限最低涨幅</div>
 </div>;
 return <>
 <CookingSection kind="basic">
 {basic}
 <details className="cook-gap">
  <summary><strong>开仓间隔</strong><span className="cook-metrics">{!value?'未启用':intervals?.length?'跳过 '+intervals.join('、'):'不跳过'}</span></summary>
  <div className="cook-fields"><section>
  <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={!!value} onChange={e=>set(e.target.checked?a5Gap():undefined)}/>启用模拟首仓规则（默认 A5）</label>
  {value&&visible?.map(w=>{
      const i=w.i;
      const patch=(v:Partial<typeof w>)=>set({...value,windows:value.windows.map((a,j)=>i===j?{...a,...v}:a)});
      return <div key={i} className="flex flex-wrap items-center gap-2 py-1">
        <label><input type="checkbox" checked={w.enabled} onChange={e=>patch({enabled:e.target.checked})}/> 跳过区间 {i+1}</label>
        {(['from','until'] as const).map(k=><label key={k}>{k==='from'?'≥ ':'且 < '}<input aria-label={'区间'+(i+1)+(k==='from'?'起点':'终点')} className="w-24 rounded border bg-background px-2 py-1" type="number" min="0" step="any" placeholder="不限" value={w[k]||''} onChange={e=>patch({[k]:e.target.value===''&&k==='until'?null:Number(e.target.value)})}/> 小时</label>)}
      </div>;
    })}
    <p className="text-muted-foreground">所有币共用模拟成交时间，首笔放行，终点留空表示不限。{value?.windows.some(w=>w.enabled&&w.reset)&&'此模板另有计时规则生效，保留原设置。'}</p>
  </section></div>
 </details>
 </CookingSection>
 <CookingSection kind="position">
 <div className="cook-account">{position}{value&&<>
    <label className="flex items-center gap-2 py-2">模拟首仓
      <select disabled={!!value.return373B} value={value.equityThree?'equity':value.fixedThree?'3':value.fixedFive?'5':'default'}
        onChange={e=>set({...value,equityThree:e.target.value==='equity'?true:undefined,fixedFive:e.target.value==='5',fixedThree:e.target.value==='3'?true:undefined})}>
        <option value="default">沿用通用仓位</option>
        <option value="5">可用资金 5% · 20 倍</option>
        {value.fixedThree&&<option value="3">可用资金 3% · 20 倍</option>}
        {value.equityThree&&<option value="equity">总权益 3% · 20 倍</option>}
      </select>
    </label>
    {value.doubleVeto?.addition.quantityMode==='calculator'&&<span>均衡加、减仓计算器</span>}
    <label className="flex items-center gap-2 py-2"><input type="checkbox" disabled={value.doubleVeto?.addition.maxRounds===4} checked={!!value.return373B || value.additionBudget==='paper-add-shared-v2'} onChange={e=>set({...value,additionBudget:e.target.checked?'paper-add-shared-v2':undefined})}/>保证金不足时缩量加仓</label>
 </>}</div>
 {value&&<>
  <details className="cook-notes">
    <summary>查看资金核算与执行规则</summary>
    {value.return373B&&<div>Return373B · 首仓总权益 3% × 20，初始风险 2.7%。按含浮盈亏可用和现金风险余额双限，首仓不足跳过，加仓按成交时预算缩量。</div>}
    <div>按模拟账户共享余额核算，预留其他持仓占用。无法核对余额、步长或最低数量时跳过加仓。保存后仅对新仓生效。</div>
  </details>
 </>}
 </CookingSection>
 {children&&<CookingSection kind="fire">
   <GapRules.Provider value={{loss,profit,balance,trigger,inspection}}>{children}</GapRules.Provider>
 </CookingSection>}
 </>
}
