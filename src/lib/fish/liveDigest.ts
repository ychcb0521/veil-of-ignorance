import {checkLiveExits, type LiveExits,gapIdentity,type PaperGap,type GapWindow} from './paperGap';
import type {DoubleVeto} from './paperDoubleVeto';
export const DIGEST_TEMPLATE='tpl-my9wk860-7yvsxa';
export type DigestRules={version:'digest-1344'|'digest-1373';liveExits?:LiveExits;windows:GapWindow[];minuteExitPct?:number};
export type LiveDigest=DigestRules & {doubleVeto:DoubleVeto};
export function checkDigest(d:DigestRules){
 if(d.version==='digest-1373')checkLiveExits(d.liveExits!);
 else if(d.version!=='digest-1344'||d.liveExits!==undefined)throw Error('实盘全平协议不匹配');
 if(!Array.isArray(d.windows)||d.windows.some(w=>w.enabled&&w.reset))
   throw Error('实盘开仓间隔版本不支持');
 gapIdentity({version:'paper-gap-v1',fixedFive:false,windows:d.windows,minuteExitPct:d.minuteExitPct});
}
export function liveDigest(id:string,g?:PaperGap):LiveDigest|undefined{
 if(id!==DIGEST_TEMPLATE||g?.return373B!=='return373b-v1'||!g.equityThree||g.fixedFive||g.fixedThree||
    g.lossGuard!=='paper-dbl5-loss-v1'||g.doubleVeto?.version!=='a5c-double-raw4-v3'||g.additionBudget)return;
 const d:LiveDigest={...(g.liveExits?{version:'digest-1373',liveExits:g.liveExits}:{version:'digest-1344'}),windows:g.windows,doubleVeto:g.doubleVeto,
    ...(g.minuteExitPct!==undefined?{minuteExitPct:g.minuteExitPct}:{})};
 try{checkDigest(d);return d;}catch{return;}
}
