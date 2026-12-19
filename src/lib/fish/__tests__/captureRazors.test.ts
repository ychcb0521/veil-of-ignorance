import {checkLimit,rejects} from '../razorLimits';
import {expect,it} from 'vitest';
import {loadRazorBook,makeRazors,boundRazor,razorRoute,validateRazors} from '../captureRazors';
import {captureTemplateVersion,freezeFishCaptureTemplate,validateFishCaptureTemplate} from '../captureTemplates';
import {DIRECTIONAL_ADX_DEF,SIGNED_ADX_DEF,STATE_DEF} from '@/lib/deepDig/features';
import {buildFishScanSettings} from '../scanPlan';
import {fishFeatureDefinitions} from '../features';

const defs=[SIGNED_ADX_DEF];
const metrics=['avg_ADX_SIGNED_RETURN','avg_ADX_SIGNED_RETURN_2'];
const key=razorRoute(defs[0].id,metrics[1]);
const plans=['A','B'].map(id=>({id,name:'方案 '+id,rules:[]}));
const razors=makeRazors(plans,{[key]:'B'});
it('v18 识别主卡、停用证据及未启用的分钟剃刀，优先于 DBL-5 事件和触发次数',()=>{
  const dbl={featureId:'fish-dbl5-support-confirmed-v1'};
  for(const featureId of ['star-volume-1h-1m-v1','star-rise-6h-1m-v1']){
    const extra={featureId,enabled:false};
    expect(captureTemplateVersion({cards:[extra]} as never)).toBe(18);
    expect(captureTemplateVersion({cards:[dbl],roles:[{evidence:{cards:[extra]}}]} as never)).toBe(18);
  }
  for(const kind of ['day-gap-1m-v1','day-mdd-1m-v1','day-rise-1m-v1','day-vol-1m-v1']){
    expect(captureTemplateVersion({countFingerprint:'x',razors:{plans:[{gates:[{kind,enabled:false}]}]}} as never)).toBe(18);
  }
});
it('v18 保留旧逐卡绑定和未启用剃刀，导入后仍核验分钟条件的冻结指纹',()=>{
  const cards=[{id:'first',enabled:true,featureId:defs[0].id,
    pref:{statistic:metrics[1],threshold:'81',constraints:[],direction:'>' as const}}];
  const legacy=freezeFishCaptureTemplate({razors,cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:2},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:120/3600,followsInterval:false}},defs);
  const added=makeRazors([plans[0],{...plans[1],gates:[
    {kind:'day-gap-1m-v1',enabled:true,limit:{mode:'>',lower:5}},
    {kind:'day-rise-1m-v1',enabled:false,limit:{mode:'>',lower:40}}
  ]}],{[key]:'B'});
  const frozen=freezeFishCaptureTemplate({...legacy,razors:added},[]);
  expect(captureTemplateVersion(frozen)).toBe(18);
  expect(captureTemplateVersion(legacy)).toBe(9);
  const imported=JSON.parse(JSON.stringify(frozen));
  validateFishCaptureTemplate(imported);
  expect(freezeFishCaptureTemplate(imported,[])).toEqual(frozen);
  expect(buildFishScanSettings({...imported,defs:[],time:''}).settings?.algorithm?.razor?.gates).toEqual(added.plans[1].gates);
  imported.razors.plans[1].gates[1].limit.lower=41;
  expect(()=>validateFishCaptureTemplate(imported)).toThrow(/指纹/);
  expect(freezeFishCaptureTemplate(legacy,[])).toEqual(legacy);
});
it('版本 9 保留绑定和方案快照，重排、改门槛不串路，改绑定须重新冻结',()=>{
  const cards=metrics.map((statistic,i)=>({id:String(i),enabled:true,featureId:defs[0].id,
    pref:{statistic,threshold:i?'81':'60',constraints:[],direction:'>' as const}}));
  const settings=freezeFishCaptureTemplate({razors,cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:120/3600,followsInterval:false}},defs);
  expect(captureTemplateVersion(settings)).toBe(9);
  const counted=freezeFishCaptureTemplate({...settings,cards:cards.map(c=>({...c,pref:{...c.pref,count:'2'}}))},defs);
  expect(captureTemplateVersion(counted)).toBe(16);
  const cloned=JSON.parse(JSON.stringify(counted));
  validateFishCaptureTemplate(cloned);
  cloned.cards[0].pref.count='3';
  expect(()=>validateFishCaptureTemplate(cloned)).toThrow(/指纹/);
  const copy=freezeFishCaptureTemplate({...settings,cards:settings.cards.map((c,i)=>({...c,role:String(i)})),
    roles:['A','B'].map((razorId,i)=>({id:String(i),name:String(i),combination:'or' as const,razorId}))},defs);
  expect(captureTemplateVersion(copy)).toBe(11);
  const saved=JSON.parse(JSON.stringify(copy));
  validateFishCaptureTemplate(saved);
  expect(buildFishScanSettings({...saved,defs,time:''}).settings!.algorithms!.map(a=>a.algorithm.razor?.id)).toEqual(['A','B']);
  saved.roles[0].razorId='B';
  expect(()=>validateFishCaptureTemplate(saved)).toThrow(/指纹/);
  const restored=JSON.parse(JSON.stringify(settings));
  validateFishCaptureTemplate(restored);
  const built=buildFishScanSettings({...settings,cards:cards.reverse(),defs,time:''});
  expect(built.error).toBeUndefined();
  expect(built.settings!.algorithms!.map(a=>a.algorithm.razor?.id)).toEqual(['B',undefined]);
  restored.razors.bindings[key]='A';
  expect(()=>validateFishCaptureTemplate(restored)).toThrow(/指纹/);
  expect(boundRazor(razors,defs[0].id,metrics[1])?.id).toBe('B');
  expect(boundRazor(razors,'bss',metrics[1])).toBeUndefined();
});
it('同币连续间隔单独冻结，保留旧角色指纹，拒绝损坏或缺失的间隔',()=>{
 const legacy=freezeFishCaptureTemplate({cards:[{id:'a',role:'one',enabled:true,featureId:defs[0].id,
    pref:{statistic:metrics[0],threshold:'30',constraints:[],direction:'>'}}],
    roles:[{id:'one',name:'1',combination:'or'}],combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:120/3600,followsInterval:false}},defs);
 const updated=freezeFishCaptureTemplate({...legacy,continuityGapHours:168},defs);
 expect(captureTemplateVersion(updated)).toBe(14);
 expect(captureTemplateVersion(legacy)).toBe(11);
 expect(updated.roleFingerprint).toBe(legacy.roleFingerprint);
 validateFishCaptureTemplate(JSON.parse(JSON.stringify(updated)));
 expect(buildFishScanSettings({...updated,defs,time:''}).settings?.continuityGapHours).toBe(168);
 for(const continuityGapHours of [undefined,-1,169,Infinity]) {
   expect(()=>validateFishCaptureTemplate({...updated,continuityGapHours})).toThrow(/连续/);
 }
 expect(()=>validateFishCaptureTemplate({...updated,continuityFingerprint:undefined})).toThrow(/连续/);
});
it('拒绝悬空绑定、损坏规则和重名方案',()=>{
  expect(()=>makeRazors(plans,{[key]:'C'})).toThrow();
  expect(()=>makeRazors([...plans,{...plans[0],id:'X'}],{})).toThrow();
  expect(()=>validateRazors({...razors,plans:[]})).toThrow();
});

it('切回原模板解除绑定，重载不丢已有方案，也不重复增加',()=>{
  const old=loadRazorBook(razors);
  expect(old?.bindings).toEqual({});
  expect(old?.plans).toEqual(plans);
  expect(loadRazorBook(old,razors)).toEqual(razors);
  expect(razors.bindings[key]).toBe('B');
});

it('双门槛含边界，允许负数和相等端点，拒绝倒置和非有限值',()=>{
  for(const [lower,upper] of [[-5,0],[2,2],[0.1,0.2]]){
    for(const value of [lower-1,lower,upper,upper+1]){
      expect(rejects({mode:'inside',lower,upper},value)).toBe(value>=lower&&value<=upper);
      expect(rejects({mode:'outside',lower,upper},value)).toBe(value<lower||value>upper);
    }
  }
  expect(()=>checkLimit({mode:'inside',lower:1,upper:0})).toThrow();
  expect(()=>checkLimit({mode:'outside',lower:1,upper:Infinity})).toThrow();
  expect(()=>makeRazors([{...plans[0],bands:[{mode:'inside',lower:0,upper:1}]}],{})).toThrow();
});

it('指定顺序单独冻结为 v12，保存剃刀和三张带方向 ADX，篡改顺序须拒绝',()=>{
 const cards=['avg_DIRECTIONAL_ADX_2','avg_DIRECTIONAL_ADX','DIRECTIONAL_ADX'].map((statistic,i)=>({
  id:String(i),role:'r',enabled:true,featureId:DIRECTIONAL_ADX_DEF.id,pref:{statistic,threshold:'25',constraints:[],direction:'>' as const}}));
 const saved=freezeFishCaptureTemplate({razors,cards,combination:'and',selection:{exchanges:['binance'],includeDuplicates:false},
  roles:[{id:'r',name:'方向',combination:'ordered',windowHours:6,razorId:'A'}],
  wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
  lookback:{hours:120/3600,followsInterval:false}},[DIRECTIONAL_ADX_DEF]);
 expect(captureTemplateVersion(saved)).toBe(12);
 const both=freezeFishCaptureTemplate({...saved,roleFingerprint:undefined,roleJoin:'and',
   roles:[...saved.roles!,{id:'s',name:'第二组',combination:'or'}],
   cards:saved.cards.map((c,i)=>i===2?{...c,role:'s'}:c)},[]);
 expect(captureTemplateVersion(both)).toBe(13);
 expect(buildFishScanSettings({...both,defs:[],time:''}).settings?.combination).toMatchObject({roleJoin:'and'});
 expect(()=>validateFishCaptureTemplate({...both,roleJoin:undefined})).toThrow(/指纹/);
 const copy=JSON.parse(JSON.stringify(saved));
 validateFishCaptureTemplate(copy);
 const built=buildFishScanSettings({...copy,defs:[],time:''});
 expect(built.settings?.combination).toEqual({roles:[{name:'方向',mode:'ordered',members:[0,1,2],windowHours:6}]});
 expect(built.settings?.algorithms?.map(a=>a.algorithm.razor?.id)).toEqual(['A','A','A']);
 const altered=structuredClone(copy);
 altered.cards[0].pref.statistic='DIRECTIONAL_ADX';
 expect(()=>validateFishCaptureTemplate(altered)).toThrow(/指纹/);
 copy.cards.reverse();
 expect(()=>validateFishCaptureTemplate(copy)).toThrow(/指纹/);
});

it('趋势证据+ v15 独立冻结同指标不同门槛和未启用卡，保留 v14 的原指纹',()=>{
 const cards=['a','b'].map(role=>({id:role,role,enabled:true,featureId:DIRECTIONAL_ADX_DEF.id,
   pref:{statistic:'DIRECTIONAL_ADX',threshold:'30',constraints:[],direction:'>' as const}}));
 const base={cards,roles:cards.map(c=>({id:c.role,name:c.role,combination:'or' as const})),continuityGapHours:12,
   combination:'or' as const,selection:{exchanges:['binance' as const],includeDuplicates:false},
   wick:{enabled:false,hours:12 as const,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
   lookback:{hours:120/3600,followsInterval:false}};
 const legacy=freezeFishCaptureTemplate(base,[DIRECTIONAL_ADX_DEF]);
 const withEvidence={...base,roles:base.roles.map((role,i)=>({...role,evidence:{
   mode:'at-least' as const,minimum:2,cards:['state','avg_state','avg_state_2'].map((statistic,k)=>({
     id:role.id+'-'+k,featureId:STATE_DEF.id,enabled:k<2,
     pref:{statistic,threshold:i?'0.72':'0.63',direction:'>' as const,constraints:[]},
   })),
 }}))};
 const saved=freezeFishCaptureTemplate(withEvidence,fishFeatureDefinitions([DIRECTIONAL_ADX_DEF,STATE_DEF]));
 expect(captureTemplateVersion(saved)).toBe(15);
 expect(captureTemplateVersion(legacy)).toBe(14);
 expect(freezeFishCaptureTemplate(legacy,[])).toEqual(legacy);
 expect(saved.roleFingerprint).not.toBe(legacy.roleFingerprint);
 expect(saved.roles!.map(r=>r.evidence!.cards[0].pref.threshold)).toEqual(['0.63','0.72']);
 expect(saved.roles!.flatMap(r=>r.evidence!.cards).every(c=>c.frozen?.definition.id===STATE_DEF.id)).toBe(true);
 const restored=JSON.parse(JSON.stringify(saved));
 validateFishCaptureTemplate(restored);
 expect(freezeFishCaptureTemplate(restored,[])).toEqual(saved);
 const built=buildFishScanSettings({...restored,defs:[],time:''});
 expect(built.error).toBeUndefined();
 const specs=built.settings!.algorithms!.map(a=>a.algorithm.trendEvidence!);
 expect(specs.map(s=>s.algorithms.map(a=>[a.algorithm.statistic,a.algorithm.threshold]))).toEqual([
   [['state',0.63],['avg_state',0.63]],[['state',0.72],['avg_state',0.72]],
 ]);
 expect(specs[0].fingerprint).not.toEqual(specs[1].fingerprint);
 expect(specs.every(s=>s.required===2)).toBe(true);
 expect(()=>freezeFishCaptureTemplate(withEvidence,[DIRECTIONAL_ADX_DEF])).toThrow(/原公式/);
 for (const change of [
   (s:typeof saved)=>{s.roles![0].evidence!.minimum=1;},
   (s:typeof saved)=>{s.roles![1].evidence!.mode='or';},
   (s:typeof saved)=>{s.roles![0].evidence!.cards[2].pref.threshold='0.7';},
   (s:typeof saved)=>{s.roles![0].evidence!.cards[2].frozen!.definition.formula='C';},
   (s:typeof saved)=>{delete s.roles![0].evidence!.cards[2].frozen;},
   (s:typeof saved)=>{s.cards[0].pref.threshold='40';},
   (s:typeof saved)=>{delete s.roles![1].evidence;},
 ]) {
   const copy=structuredClone(saved);
   change(copy);
   expect(()=>validateFishCaptureTemplate(copy)).toThrow();
   expect(()=>freezeFishCaptureTemplate(copy,fishFeatureDefinitions([DIRECTIONAL_ADX_DEF,STATE_DEF]))).toThrow();
 }
});

it('仅可变周期最大回撤切换至 v19，停用时保留其时长，冻结后拒绝修改周期',()=>{
  const gate={kind:'window-mdd-1m-v1' as const,enabled:false,window:3,limit:{mode:'>' as const,lower:3}};
  expect(captureTemplateVersion({razors:{plans:[{gates:[gate]}]}} as never)).toBe(19);
  const settings=freezeFishCaptureTemplate({
    cards:[{id:'first',enabled:true,featureId:defs[0].id,pref:{statistic:metrics[1],threshold:'50',direction:'>',constraints:[]}}],
    combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:2},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:120/3600,followsInterval:false},
    razors:makeRazors([{...plans[1],gates:[gate]}],{[key]:'B'}),
  },defs);
  const loaded=JSON.parse(JSON.stringify(settings));
  validateFishCaptureTemplate(loaded);
  expect(freezeFishCaptureTemplate(loaded,[])).toEqual(settings);
  loaded.razors.plans[0].gates[0].window=6;
  expect(()=>validateFishCaptureTemplate(loaded)).toThrow(/指纹/);
});
