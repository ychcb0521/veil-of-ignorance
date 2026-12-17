import { validateCaptureExclusions, type CaptureExclusions } from './captureExclusions';
import { stableEntryJson } from './preEntryThreeStage';
import { shortFishHash } from './algorithm';

export type RazorPlan = {id:string; name:string; rules:CaptureExclusions};
export type RazorBook = {
  version: 'capture-razors-v1';
  plans: RazorPlan[];
  bindings: Record<string,string>;
  fingerprint: string;
};

// Card order and thresholds may change. The statistic distinguishes avg and avg₂.
export const razorRoute = (feature:string, statistic?:string) => JSON.stringify([feature,statistic ?? '结果']);
const fingerprint = ({version,plans,bindings}: Omit<RazorBook,'fingerprint'>) =>
  shortFishHash(stableEntryJson([version,plans,bindings]));

export function validateRazors(book:RazorBook) {
  if(book?.version !== 'capture-razors-v1' || !Array.isArray(book.plans) ||
    !book.bindings || typeof book.bindings !== 'object' || Array.isArray(book.bindings) ||
    book.fingerprint !== fingerprint(book)) throw Error('剃刀方案版本或指纹不匹配');
  const ids=new Set<string>(), names=new Set<string>();
  for(const plan of book.plans) {
    if(typeof plan.id !== 'string' || !plan.id || ids.has(plan.id) || !plan.name?.trim() || names.has(plan.name.trim()))
      throw Error('剃刀方案名称不能为空或重复');
    ids.add(plan.id);
    names.add(plan.name.trim());
    validateCaptureExclusions(plan.rules);
  }
  for(const [key,id] of Object.entries(book.bindings)) {
    const route=JSON.parse(key);
    if(!Array.isArray(route) || route.length!==2 || !route.every(v=>typeof v==='string') ||
      key!==razorRoute(route[0],route[1]) || !ids.has(id)) throw Error('剃刀方案绑定无效');
  }
  return book;
}

export function makeRazors(plans:RazorPlan[], bindings:RazorBook['bindings']):RazorBook {
  const value={version:'capture-razors-v1' as const,plans,bindings};
  return validateRazors({...value,fingerprint:fingerprint(value)});
}

export function boundRazor(book:RazorBook|undefined, feature:string, statistic?:string) {
  if(!book) return undefined;
  const id=validateRazors(book).bindings[razorRoute(feature,statistic)];
  const plan=book.plans.find(p=>p.id===id);
  return plan && {...plan,fingerprint:shortFishHash(stableEntryJson(plan))};
}

// Loading a template only activates its own bindings. Keep other saved plans
// available for later use, without modifying either frozen template.
export function loadRazorBook(current?:RazorBook, incoming?:RazorBook) {
  if(!current) return incoming && structuredClone(validateRazors(incoming));
  if(!incoming) return makeRazors(structuredClone(validateRazors(current).plans),{});
  const {plans,bindings}=structuredClone(validateRazors(incoming));
  for(const old of validateRazors(current).plans) {
    const sameId=plans.find(p=>p.id===old.id);
    if(sameId && stableEntryJson(sameId)===stableEntryJson(old)) continue;
    if(plans.some(p=>stableEntryJson(p.rules)===stableEntryJson(old.rules) && p.name===old.name)) continue;
    let name=old.name, i=1;
    while(plans.some(p=>p.name===name)) name=old.name.slice(0,38)+'（保留 '+(i++)+'）';
    plans.push({...structuredClone(old),name,id:sameId?crypto.randomUUID():old.id});
  }
  return makeRazors(plans,bindings);
}
