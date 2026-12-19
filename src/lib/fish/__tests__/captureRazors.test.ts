import {checkLimit,rejects} from '../razorLimits';
import {expect,it} from 'vitest';
import {loadRazorBook,makeRazors,boundRazor,razorRoute,validateRazors} from '../captureRazors';
import {captureTemplateVersion,freezeFishCaptureTemplate,validateFishCaptureTemplate} from '../captureTemplates';
import {DIRECTIONAL_ADX_DEF,SIGNED_ADX_DEF} from '@/lib/deepDig/features';
import {buildFishScanSettings} from '../scanPlan';

const defs=[SIGNED_ADX_DEF];
const metrics=['avg_ADX_SIGNED_RETURN','avg_ADX_SIGNED_RETURN_2'];
const key=razorRoute(defs[0].id,metrics[1]);
const plans=['A','B'].map(id=>({id,name:'方案 '+id,rules:[]}));
const razors=makeRazors(plans,{[key]:'B'});
it('版本 9 保留绑定和方案快照，重排、改门槛不串路，改绑定须重新冻结',()=>{
  const cards=metrics.map((statistic,i)=>({id:String(i),enabled:true,featureId:defs[0].id,
    pref:{statistic,threshold:i?'81':'60',constraints:[],direction:'>' as const}}));
  const settings=freezeFishCaptureTemplate({razors,cards,combination:'or',selection:{exchanges:['binance'],includeDuplicates:false},
    wick:{enabled:false,hours:12,atrMultiple:5},turnover:{enabled:false,floors:[{hours:1,min:600000},{hours:12,min:4000000},{hours:24,min:7000000}]},
    lookback:{hours:120/3600,followsInterval:false}},defs);
  expect(captureTemplateVersion(settings)).toBe(9);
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
