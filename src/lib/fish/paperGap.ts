import type { InstantPositionSettings } from './instantPositionSettings';

export type GapWindow={enabled:boolean; from:number; until:number|null; reset:boolean};
export type LiveExits={version:'live-exits-v1';net90?:true;price?:5|8};
export function checkLiveExits(x:LiveExits){
 if(!x||x.version!=='live-exits-v1'||(!x.net90&&!x.price)||
   (x.net90!==undefined&&x.net90!==true)||(x.price!==undefined&&x.price!==5&&x.price!==8)||
   Object.keys(x).some(k=>!['version','net90','price'].includes(k)))throw Error('实盘全平规则版本或参数不支持');
}
export type PaperGap={liveExits?:LiveExits;version:'paper-gap-v1'; windows:GapWindow[]; return373B?:'return373b-v1'; additionBudget?:'paper-add-shared-v2'; minuteExitPct?:number; additionNet55?:'addition-net-dd55-v1'; razorB555Exit?:typeof import('./razorB').RAZOR_B_555; razorBExit?:typeof import('./razorB').RAZOR_B; holdingNetExit?:'holding-net-dd90-v1'; fixedFive:boolean; fixedThree?:true; equityThree?:true; doubleVeto?:import('./paperDoubleVeto').DoubleVeto; lossGuard?:"paper-dbl5-loss-v1"};
export const a5Gap=():PaperGap=>({version:'paper-gap-v1',fixedFive:true,windows:[
  {enabled:true,from:48,until:72,reset:false},
  {enabled:true,from:240,until:null,reset:true}
]});
// Only an explicitly saved working copy gets the new policy; archived plans keep their identity.
export function paperGapForEdit(g?:PaperGap):PaperGap|undefined{
  return g?.doubleVeto?.addition.maxRounds===4 && !g.return373B && !g.additionBudget
    ? {...g,additionBudget:'paper-add-shared-v2'} : g;
}
export function gapIdentity(g:PaperGap){
  if(g.return373B!==undefined && (g.return373B!=='return373b-v1'||!g.equityThree||g.additionBudget))throw Error('Return373B 模拟预算版本冲突');
  if(g.equityThree!==undefined&&(g.equityThree!==true||g.fixedFive||g.fixedThree))throw Error('模拟权益版本冲突');
  if(g.fixedThree!==undefined&&(g.fixedThree!==true||g.fixedFive))throw Error('模拟首仓比例配置冲突');
  if(g.version!=='paper-gap-v1'||typeof g.fixedFive!=='boolean'||g.windows.length!==2)throw Error('模拟开仓间隔配置无效');
  if(g.liveExits!==undefined){
    checkLiveExits(g.liveExits);
    if(!g.return373B||!g.equityThree||g.additionBudget||g.doubleVeto?.version!=='a5c-double-raw4-v3'||g.windows.some(w=>w.enabled&&w.reset))throw Error('实盘卖出需使用匹配的持仓模板');
  }
  if(g.additionNet55!==undefined && (g.additionNet55!=='addition-net-dd55-v1'||!g.doubleVeto))throw Error('持仓加仓净累积否决需要双否决方案及正确版本');
  if(g.razorB555Exit!==undefined && g.razorB555Exit!=='razor-b-5h-5-5-v1')throw Error('未知卖出版本（5/5/5）');
  if(g.razorBExit!==undefined && g.razorBExit!=='razor-b-5h-8-5-v1')throw Error('未知卖出版本（5/8/5）');
  if(g.holdingNetExit!==undefined && g.holdingNetExit!=='holding-net-dd90-v1')throw Error('未知持仓净累积回撤版本');
  if(g.minuteExitPct!==undefined && (!Number.isFinite(g.minuteExitPct)||g.minuteExitPct<=0||g.minuteExitPct>=100))throw Error('1分钟急跌保护须大于0且小于100');
  if(g.additionBudget!==undefined&&g.additionBudget!=='paper-add-shared-v2')throw Error('未知模拟加仓资金版本');
  let end=0;
  const rows=g.windows.map(({enabled,from,until,reset})=>{
    if(typeof enabled!=='boolean'||typeof reset!=='boolean'||!Number.isFinite(from)||from<=0||
      (until!==null&&(!Number.isFinite(until)||until<=from))||
      (enabled&&(from<end||(!reset&&until===null))))throw Error('请按升序设置不重叠的正数区间，无上限时须重置计时');
    if(enabled)end=until??Infinity;
    return [enabled,from,until,reset];
  });
  if(g.lossGuard!==undefined&&g.lossGuard!=="paper-dbl5-loss-v1")throw Error("未知模拟红叉版本");
  return JSON.stringify([g.version,g.fixedFive,rows,...(g.liveExits?[[g.liveExits.version,!!g.liveExits.net90,g.liveExits.price??0]]:[]),...(g.return373B?[g.return373B]:[]),...(g.equityThree?['paper-equity-three-v1']:[]),...(g.fixedThree?['paper-fixed-three-v1']:[]),...(g.additionBudget?[g.additionBudget]:[]),...(g.lossGuard?[g.lossGuard]:[]),...(g.doubleVeto?[g.doubleVeto.version]:[])]);
}
export function gapDecision(g:PaperGap,at:number,last?:number){
  gapIdentity(g);
  if(!Number.isSafeInteger(at)||at<=0||last!==undefined&&(!Number.isSafeInteger(last)||last>at))throw Error('开仓时间异常或早于已确认的计时起点');
  const hours=last===undefined?-1:(at-last)/3600000;
  const window=g.windows.find(w=>w.enabled&&hours>=w.from&&(w.until===null||hours<w.until));
  return {skip:!!window,anchor:!window||window.reset?at:last,window};
}
export function paperSize(p:InstantPositionSettings|undefined,g?:PaperGap){
  if(!p||(!g?.fixedFive&&!g?.fixedThree))return p;
  const {adaptiveMargin,marginDecision,...rest}=p;
  return {...rest,marginPct:g.fixedThree?3:5,leverage:20};
}
export function paperRound(round:import('./preEntryMonitor').PreEntryRound){
  const g=round.instantMonitor?.plan?.paperGap;
  return g?.fixedFive||g?.fixedThree?{...round,instantPosition:paperSize(round.instantPosition,g)}:round;
}
