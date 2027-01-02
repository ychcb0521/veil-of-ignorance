import {FishSettingsHelp} from './FishSettingsHelp';
import {CookingSection} from './CookingSection';
import {createContext,type ReactNode} from 'react';
import {MEMORY5} from '@/lib/fish/razorLimits';
import {a5Gap,type PaperGap} from '@/lib/fish/paperGap';

export const GapRules=createContext<{fullExit?:ReactNode;loss?:ReactNode;profit?:ReactNode;balance?:ReactNode;trigger?:ReactNode;inspection?:ReactNode}>({});
export function PaperGapEditor({value,set,basic,position,children,memory,live=false}:{live?:boolean;basic?:ReactNode;memory?:boolean;value?:PaperGap;set:(v?:PaperGap)=>void;position?:ReactNode;children?:ReactNode}){
 const visible=value?.windows.map((w,i)=>({...w,i})).filter(w=>!(w.from===240 && w.until==null && w.reset));
 const intervals=visible?.filter(w=>w.enabled).map(w=>w.until==null?`≥ ${w.from} h`:`${w.from}–${w.until} h`);
 const mode=live?'实盘':'模拟';
 const rolling=value?.minuteExitPct===15 && value.doubleVeto?.addition?.maxRounds===4;
 const profit=memory&&<p className="text-xs">{mode} · 净盈 · 5m 量能记忆 ＜ −10</p>;
 const exits=value?.liveExits;
 const updateLive=(net90:boolean,price?:5|8)=>{
   if(!value)return;
   const {liveExits:old,...base}=value;
   set(net90||price?{...base,liveExits:{version:'live-exits-v1',...(net90?{net90:true}:{}),...(price?{price}:{})}}:base);
 };
 const fullExit=value&&<>
    {live&&<fieldset className="space-y-2 border-b pb-3">
      <legend className="font-medium">实盘卖出 · 新仓</legend>
      <label className="flex items-center gap-2"><input type="checkbox" checked={!!exits?.net90}
        onChange={e=>updateLive(e.target.checked,exits?.price)}/>实盘 · 持仓净累积回撤 ≥ 90% 无条件全平</label>
      <p className="text-muted-foreground">每 5 分钟收线检查普通 12 小时净累积，从首笔成交起跟踪正峰，加减仓不重置。</p>
      {([8,5] as const).map(p=><label key={p} className="flex items-center gap-2"><input type="checkbox" checked={exits?.price===p}
        onChange={e=>updateLive(!!exits?.net90,e.target.checked?p:undefined)}/>实盘 · 卖出 · 5 小时高点回撤 ＞ {p}% 且区间位置 ＜ 5% 全平</label>)}
      <p className="text-muted-foreground">两档价格规则选一，可与 90% 并用。含建仓前及当前的 300 根连续已收分钟线，缺口或无振幅跳过。任一已选规则满足即请求平掉余仓，不分盈亏，成交以交易所回报为准。旧仓沿用原设置。</p>
      <p>实盘须保存并连接支持新版卖出的执行器，旧模拟勾选不会自动启用实盘。</p>
    </fieldset>}
    {live&&<p className="font-medium">模拟卖出 · 独立设置</p>}
    <label className="flex items-start gap-2">
      <input className="mt-0.5" type="checkbox" checked={!!value.holdingNetExit}
        onChange={e=>set({...value,holdingNetExit:e.target.checked?'holding-net-dd90-v1':undefined})}/>
      <span>仅模拟 · 持仓净累积回撤 ≥ 90% 无条件全平
        <span className="block text-muted-foreground">5 分钟收线 · 两因素 ADX 14/3 普通 12 小时净累积。从首笔成交跟踪最高正值，加减仓不重置。无论盈亏，次分钟开盘全平，原退出优先。</span>
      </span>
    </label>
    <label className="flex items-start gap-2">
      <input className="mt-0.5" type="checkbox" checked={!!value.razorBExit}
        onChange={e=>set({...value,razorBExit:e.target.checked?'razor-b-5h-8-5-v1':undefined})}/>
      <span>仅模拟 · 卖出 · 5 小时高点回撤 ＞ 8% 且区间位置 ＜ 5% 全平
        <span className="block text-muted-foreground">每分钟收线，取含当前及建仓前的最近 300 根完整分钟线。区间位置为（收盘价 − 最低价）÷（最高价 − 最低价）。两项同时满足，不分盈亏，次分钟开盘全平。缺失或区间为零时跳过。</span>
      </span>
    </label>
    <label className="flex items-start gap-2">
      <input className="mt-0.5" type="checkbox" checked={!!value.razorB555Exit}
        onChange={e=>set({...value,razorB555Exit:e.target.checked?'razor-b-5h-5-5-v1':undefined})}/>
      <span>仅模拟 · 卖出 · 5 小时高点回撤 ＞ 5% 且区间位置 ＜ 5% 全平
        <span className="block text-muted-foreground">取最近 300 根连续已收分钟线，包含当前和建仓前数据。缺口或高低相等时跳过。无论盈亏，次分钟开盘全平。两项卖出规则同时启用时，回撤超过 5% 即满足回撤条件。</span>
      </span>
    </label>
    </>;
 const loss=value&&<div className="space-y-2 py-1 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium text-muted-foreground">{mode}全平</span>
      {memory&&<span>净亏 · 5m 量能记忆 ＜ −1</span>}
      <FishSettingsHelp label={mode+"全平说明"}>
        {memory&&<p>整笔净亏时，检查 5 分钟量能充沛度·记忆原值。</p>}
        <p>A5-B 镜像前出现 DBL-5 红叉，下一分钟开盘亏损或平价时全平。</p>
        {value.minuteExitPct!==undefined && (rolling
          ? <p>从最近 60 秒内的最高成交价计算回撤，等于 14% 不触发。</p>
          : <p>单分钟开盘至最低、最高至收盘，任一回撤超过阈值即全平。</p>)}
      </FishSettingsHelp>
    </div>
    <label className="flex items-center gap-2"><input type="checkbox" checked={!!value.lossGuard} onChange={e=>set({...value,lossGuard:e.target.checked?'paper-dbl5-loss-v1':undefined})}/>镜像前 DBL-5 红叉 · 次分钟开盘不盈利</label>
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2"><input type="checkbox" checked={value.minuteExitPct!==undefined} onChange={e=>set({...value,minuteExitPct:e.target.checked?15:undefined})}/>急跌保护</label>
      {rolling ? <span>滚动60秒回撤 ＞ 14% 全平</span> :
        value.minuteExitPct!==undefined&&<label>单分钟回撤 ＞
        <input aria-label="1分钟急跌保护阈值" type="number" min="0.01" max="99.99" step="any" className="mx-1 w-16 rounded border bg-background px-2" value={value.minuteExitPct||''} onChange={e=>set({...value,minuteExitPct:Number(e.target.value)})}/>%</label>}
    </div>
 </div>;
 const inspection=value?.doubleVeto&&<div className="space-y-1 rounded-md bg-muted/50 p-3 text-xs">
      {value.doubleVeto.version!=='a5c-double-v1'&&<div className="font-medium">本笔持仓累计否决 3 次后停止加仓。同一时刻只计一次，加仓成功不清零，退出规则不变。</div>}
      {value.doubleVeto.version==='a5c-net12-v4'&&<div>加仓否决 · 带方向的两因素 ADX 原值（14 / 3），最近 48 根已收盘 15 分钟 K 线的 12 小时净累积 ＜ 0。缺读数时跳过本次加仓。</div>}
      {(value.doubleVeto.version==='a5c-double-raw4-v3'||value.doubleVeto.version==='a5c-net12-v4')&&<div>方案 0 含 5 分钟 ATR 占比 ＜0.3% 或 ＞4.5%、15 分钟 ＜{value.doubleVeto.capture.razors?.plans[0]?.gates?.flatMap(g=>g.kind==='atr14-15m-signal-pct-v1'?[g.upperExclusive]:[])[0]??1}% 否决。另查已收盘 15 分钟原版、自制双因素 ADX 原值，任一 ＜−4 否决。</div>}
      {value.doubleVeto.capture.razors?.plans.flatMap(p=>p.gates??[]).map((g,i)=>g.kind===MEMORY5&&g.enabled?<div key={i}>加仓否决 · 量能充沛度·记忆 5分钟原值 ＜ {g.upperExclusive}（14 / 3 / 7，正负权重 1.5 / 0.7，最小分母 1）</div>:null)}
      <label className="flex items-start gap-2 py-1">
        <input type="checkbox" className="mt-0.5" checked={!!value.additionNet55}
          onChange={e=>set({...value,additionNet55:e.target.checked?'addition-net-dd55-v1':undefined})}/>
        <span>仅模拟 · 加仓趋势辅助 · 净累积滚动正峰回撤 ＜ 55%
          <span className="block text-muted-foreground">与捕捞「2026最优＋55%」一致。每轮按本币已收 5 分钟两因素 ADX 14/3 普通 12 小时净累积，取最近 144 个读数（含当前）。达到 55%、峰值非正或缺读数均否决加仓。</span>
        </span>
      </label>
      <div>每次先查方案 0 的 {value.doubleVeto.capture.razors.plans.reduce((n,p)=>n+p.rules.filter(r=>r.enabled).length+(p.gates??[]).filter(g=>g.enabled).length,0)} 项否决，再核验{value.additionNet55?"六":"五"}项趋势佐证。缺读数跳过。加仓后按最新均衡线或 AVG₂ 退出。</div>
 </div>;
 const addition=value?.doubleVeto?.addition;
 const balance=addition&&<div className="space-y-1 text-xs">
    <strong>A5-C · 平衡线位置及冗余</strong>
    {(addition.rounds?.length?addition.rounds:[addition]).map(({structure},i)=>structure&&
      <div key={i}>{addition.rounds?.length?`第 ${i+1} 轮`:'各轮'} · {structure.kSource==='guard'?'防守线':'箱体支撑'} − {structure.buffer} {structure.bufferUnit==='atr'?'ATR':'%'}</div>)}
 </div>;
 const trigger=value?.doubleVeto&&<div className="space-y-1 text-xs">
      <strong className="text-primary">A5-C · {mode}镜像后均衡加仓</strong>
      <div>DBL-5 新箱体确认 · 仅实线 · 最多 {value.doubleVeto.addition.maxRounds} 次 · 不限最低涨幅</div>
 </div>;
 return <>
 <CookingSection kind="basic">
 {basic}
 <details className="cook-gap">
  <summary><strong>开仓间隔</strong><span className="cook-metrics">{!value?'未启用':intervals?.length?'跳过 '+intervals.join('、'):'不跳过'}</span></summary>
  <div className="cook-fields"><section>
  <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={!!value} onChange={e=>set(e.target.checked?a5Gap():undefined)}/>启用{mode}首仓规则</label>
  {value&&visible?.map(w=>{
      const i=w.i;
      const patch=(v:Partial<typeof w>)=>set({...value,windows:value.windows.map((a,j)=>i===j?{...a,...v}:a)});
      return <div key={i} className="flex flex-wrap items-center gap-2 py-1">
        <label><input type="checkbox" checked={w.enabled} onChange={e=>patch({enabled:e.target.checked})}/> 跳过区间 {i+1}</label>
        {(['from','until'] as const).map(k=><label key={k}>{k==='from'?'≥ ':'且 < '}<input aria-label={'区间'+(i+1)+(k==='from'?'起点':'终点')} className="w-24 rounded border bg-background px-2 py-1" type="number" min="0" step="any" placeholder="不限" value={w[k]||''} onChange={e=>patch({[k]:e.target.value===''&&k==='until'?null:Number(e.target.value)})}/> 小时</label>)}
      </div>;
    })}
    <p className="text-muted-foreground">所有币共用{mode}首仓成交时间，首笔放行，终点留空表示不限。{value?.windows.some(w=>w.enabled&&w.reset)&&'此模板另有计时规则生效，保留原设置。'}</p>
  </section></div>
 </details>
 </CookingSection>
 <CookingSection kind="position">
 <div className="cook-account">{position}{value&&<>
    {value.return373B ? <span className="py-2 font-medium">{live?'实盘首仓上限 · 总权益 3% × 20 倍，受实际预算限制':'模拟首仓 · 总权益 3% × 20 倍'}</span> :
    <label className="flex items-center gap-2 py-2">{mode}首仓
      <select value={value.equityThree?'equity':value.fixedThree?'3':value.fixedFive?'5':'default'}
        onChange={e=>set({...value,equityThree:e.target.value==='equity'?true:undefined,fixedFive:e.target.value==='5',fixedThree:e.target.value==='3'?true:undefined})}>
        <option value="default">沿用通用仓位</option>
        <option value="5">可用资金 5% · 20 倍</option>
        {value.fixedThree&&<option value="3">可用资金 3% · 20 倍</option>}
        {value.equityThree&&<option value="equity">总权益 3% · 20 倍</option>}
      </select>
    </label>}
    {value.doubleVeto?.addition.quantityMode==='calculator'&&<span>均衡加、减仓计算器</span>}
    {value.return373B || value.doubleVeto?.addition.maxRounds===4
      ? <span className="py-2">保证金不足时缩量加仓 · {value.return373B || value.additionBudget==='paper-add-shared-v2'?'已启用':'未启用'}</span>
      : <label className="flex items-center gap-2 py-2"><input type="checkbox" checked={value.additionBudget==='paper-add-shared-v2'} onChange={e=>set({...value,additionBudget:e.target.checked?'paper-add-shared-v2':undefined})}/>保证金不足时缩量加仓</label>}
 </>}</div>
 {value&&<>
  <details className="cook-notes">
    <summary>查看资金核算与执行规则</summary>
    {live&&<div>需配套 1344 执行器核验模板。3% 为保证金上限，仍受网页预算和交易所杠杆限制。旧仓沿用原规则。</div>}
    {value.return373B&&<div>Return373B · 首仓总权益 3% × 20，初始风险 2.7%。按含浮盈亏可用和现金风险余额双限，首仓不足跳过，加仓按成交时预算缩量。</div>}
    <div>按{mode}账户共享余额核算，预留其他持仓占用。无法核对余额、步长或最低数量时跳过加仓。保存后仅对新仓生效。</div>
  </details>
 </>}
 </CookingSection>
 {children&&<CookingSection kind="fire">
   <GapRules.Provider value={{fullExit,loss,profit,balance,trigger,inspection}}>{children}</GapRules.Provider>
 </CookingSection>}
 </>
}
