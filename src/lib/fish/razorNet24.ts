import {makeRazors,validateRazors,type RazorBook} from './captureRazors';
import {INDICATOR_ENTRY_VETO_VERSION,type QualityAdditionEntryVeto} from './qualityAdditionVeto';
import {makeQualityBuyFilter} from './qualityFilters';
import {stableEntryJson} from './preEntryThreeStage';
import {STRENGTH_ID,strengthDefinition} from './strengthDefinition';

export const NET24_LABEL='带方向的两因素 ADX · 5m 原值 · 24h 净累计 < 0';
export function net24Rule():QualityAdditionEntryVeto{
  const {label,metric,snapshot}=makeQualityBuyFilter(STRENGTH_ID+':STRENGTH','<',0,true,[strengthDefinition]);
  return {kind:'indicator',enabled:true,indicator:{label,metric,snapshot,version:INDICATOR_ENTRY_VETO_VERSION,direction:'<',threshold:0}};
}
function index(book:RazorBook){
  const plan=book.plans.find(p=>p.name.trim()==='方案 0');
  if(!plan)return -1;
  const ref=stableEntryJson(net24Rule().indicator);
  return plan.rules.findIndex((r,i)=>!plan.bands?.[i] && r.indicator && stableEntryJson(r.indicator)===ref);
}
export function hasNet24(book?:RazorBook){
  return !!book?.plans.find(p=>p.name.trim()==='方案 0')?.rules[index(book)]?.enabled;
}
export function withNet24(book:RazorBook,on:boolean):RazorBook{
  validateRazors(book);
  const i=index(book);
  if(hasNet24(book)===on)return book;
  const copy={...book,plans:book.plans.map(p=>structuredClone(p))};
  const plan=copy.plans.find(p=>p.name.trim()==='方案 0');
  if(!plan)throw Error('缺少方案 0');
  if(!on){plan.rules.splice(i,1);plan.bands?.splice(i,1)}
  else if(i>=0)plan.rules[i].enabled=true;
  else{plan.rules.push(net24Rule());plan.bands?.push(null)}
  return makeRazors(copy.plans,copy.bindings);
}
