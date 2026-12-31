import {copyCaptureToMining,initialMiningSettings,readMiningSettings,saveMiningSettings} from '@/lib/fish/miningSettings';
import {newMiningState} from '@/lib/fish/miningState';
import {miningCards} from '@/lib/fish/mining';
import { openCaptureDialog, closeCaptureDialog, startCapture } from './captureDialog';
import { makeRazors, razorRoute } from '@/lib/fish/captureRazors';
import { initialFishProgress } from '@/lib/fishScanner';
import { readCaptureExclusions } from '@/lib/fish/captureExclusions';
import * as downloads from '@/lib/downloadTextFile';
import * as sync from '@/lib/simStateSync';
import { FISH_HIT_RATE_SETTINGS_KEY, type FishHitRateSettings } from '@/lib/fish/hitRateSettings';
import { FISH_WICK_SETTINGS_KEY } from '@/lib/fish/downwardWick';
import { FISH_CAPTURE_TURNOVER_KEY } from '@/lib/fish/turnoverSettings';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { useState } from 'react';
import { FISH_CAPTURE_EXCLUSIONS_KEY, FISH_ACCOUNT_SETTINGS_KEY, FISH_CAPTURE_TEMPLATES_KEY, readFishAccountSettings } from '@/lib/fish/accountSettings';
import { buildFishScanSettings } from '@/lib/fish/scanPlan';
import { captureTemplateVersion } from '@/lib/fish/captureTemplates';
import { freezeCaptureDefinition } from '@/lib/fish/captureDefinition';
import {beforeEach,it,expect,vi} from 'vitest';
import {fireEvent,render,screen,cleanup,waitFor,within} from '@testing-library/react';
import {FishPanel,FISH_DEFAULT_ALGORITHMS} from '@/components/FishPanel';
import {BSS_DEF,CBA_DEF,CDA_DEF,CBI2_DEF,CBI_DEF,DRIFT_SPEED_Z_DEF,STATE_DEF,type DeepDigFeatureDef} from '@/lib/deepDig/features';
import {fishFeatureDefinitions} from '@/lib/fish/features';
const defs=vi.hoisted(()=>({list:[] as DeepDigFeatureDef[]}));
vi.mock('@/hooks/useFishFeatures',()=>({useFishFeatures:()=>defs.list}));
const start=vi.fn();
const panel=(extra:object={})=><FishPanel defaultAlgorithms={FISH_DEFAULT_ALGORITHMS} signals={[]} progress={null} inputs={{time:'',threshold:''}} onInputsChange={()=>{}} selection={{exchanges:['binance'],includeDuplicates:false}} onSelectionChange={()=>{}} onStart={start} onCancel={()=>{}} onJump={()=>{}} onDelete={()=>{}} onRate={()=>{}} jumpingSignalId={null} tradedDayIndex={new Set()} campaignDayIndex={new Set()} {...extra}/>;
const features=()=>[1,2,3,4,5,6].flatMap(i=>{const el=screen.queryByLabelText(i===1?'捕捞算法':`算法 ${i} 特征值`,{selector:'select'});return el?[(el as HTMLSelectElement).selectedOptions[0]?.dataset.featureId]:[];});
beforeEach(()=>{localStorage.clear();sessionStorage.setItem('veil.fish.open', JSON.stringify({ settings: true }));start.mockClear();defs.list=fishFeatureDefinitions([CBI2_DEF,CBI_DEF,CBA_DEF,DRIFT_SPEED_Z_DEF,CDA_DEF,BSS_DEF,STATE_DEF]);});
async function editCaptureExclusion() {
  fireEvent.click(screen.getByRole('button', {name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
  fireEvent.click(screen.getByText('算法条件', {selector:'summary'}));
  const add = await screen.findByLabelText<HTMLSelectElement>('添加算法否决');
  const adx = Array.from(add.options).find(option => option.value.startsWith('adx-v1:'))!;
  fireEvent.change(add, {target:{value:adx.value}});
  fireEvent.change(screen.getByLabelText('算法否决 1 阈值'), {target:{value:'30'}});
  fireEvent.click(screen.getByRole('button', {name:'趋势指南针'}));
}
it('区间穿越保存重开、启动与复制到批量捕捞保持一致',async()=>{
  const view=render(panel());
  fireEvent.change(screen.getByLabelText('捕捞方向'),{target:{value:'cross-up'}});
  fireEvent.change(screen.getByLabelText('捕捞终点'),{target:{value:'10'}});
  const crossing={version:'fish-crossing-v1',start:'0',hours:'1'};
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.cards[0].pref.crossing).toEqual(crossing));
  view.unmount();
  render(panel());
  expect(screen.getByLabelText('捕捞方向')).toHaveValue('cross-up');
  expect(screen.getByLabelText('捕捞终点')).toHaveValue(10);
  const selection=readFishAccountSettings()!.selection;
  saveMiningSettings(copyCaptureToMining(initialMiningSettings(newMiningState(),selection),selection));
  expect(miningCards(readMiningSettings()!.rules)[0].pref.crossing).toEqual(crossing);
  startCapture();
  await waitFor(()=>expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0][0].algorithms[0].algorithm.crossing).toEqual({...crossing,start:0,hours:1});
});

it.each([true,false])('趋势起源可独立保存、重开、复制至批量并按原参数启动，严格目标 %s',async(strict)=>{
  const view=render(panel());
  const change=(name:string,value:string)=>fireEvent.change(screen.getByLabelText('捕捞'+name),{target:{value}});
  change('方向','origin-up');
  expect(screen.getByLabelText('捕捞最短积累')).toHaveValue(null);
  expect(screen.getByLabelText('捕捞最长积累')).toHaveValue(null);
  expect(screen.getByLabelText('捕捞允许中途回落')).toBeChecked();
  expect(screen.getByLabelText('捕捞达标后保持有效')).toBeChecked();
  change('终点','10');
  change('最短积累','0.5');
  change('最长积累','6');
  change('此前连续时长','1');
  change('此前最低值','-3');
  fireEvent.click(screen.getByLabelText('捕捞允许中途回落'));
  expect(screen.getByLabelText('捕捞趋势年龄')).toBeChecked();
  expect(screen.getByLabelText('捕捞趋势年龄上限')).toHaveValue(3);
  expect(screen.getByLabelText('捕捞当前值仍须满足目标')).toBeChecked();
  expect(screen.getByLabelText('捕捞严格目标')).not.toBeChecked();
  if(strict)fireEvent.click(screen.getByLabelText('捕捞严格目标'));
  change('趋势年龄上限','2.5');
  fireEvent.click(screen.getByLabelText('捕捞当前值仍须满足目标'));
  const rule={...(strict?{version:'fish-origin-crossing-v3',strictTarget:true}:{version:'fish-origin-crossing-v2'}),ageEnabled:true,ageHours:'2.5',requireTarget:false,start:'0',minHours:'0.5',maxHours:'6',priorHours:'1',priorExtreme:'-3',allowPullback:false,retain:true};
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.cards[0].pref.originCrossing).toEqual(rule));
  view.unmount();
  render(panel());
  expect(screen.getByLabelText('捕捞方向')).toHaveValue('origin-up');
  expect(screen.getByLabelText('捕捞此前最低值')).toHaveValue(-3);
  expect((screen.getByLabelText('捕捞严格目标') as HTMLInputElement).checked).toBe(strict);
  expect(screen.getByLabelText('捕捞允许中途回落')).not.toBeChecked();
  const selection=readFishAccountSettings()!.selection;
  saveMiningSettings(copyCaptureToMining(initialMiningSettings(newMiningState(),selection),selection));
  expect(miningCards(readMiningSettings()!.rules)[0].pref.originCrossing).toEqual(rule);
  startCapture();
  await waitFor(()=>expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0][0].algorithms[0].algorithm.originCrossing).toEqual({...rule,ageHours:2.5,start:0,minHours:.5,maxHours:6,priorHours:1,priorExtreme:-3});
});

const expectedExclusion = {enabled:true, indicator:{threshold:30,snapshot:{featureId:'adx-v1'}}};

it('同币连续间隔默认 12，手动可改，保存后重载，空值不能覆盖存档或开跑',async()=>{
  const view=render(panel());
  const gap=()=>screen.getByLabelText('同币连续捕捞间隔（小时）');
  const save=()=>fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  const run=()=>{startCapture();openCaptureDialog();};
  expect(gap()).toHaveValue(12);
  run();
  await waitFor(()=>expect(start.mock.calls[0][0].continuityGapHours).toBe(12));
  start.mockClear();
  fireEvent.change(gap(),{target:{value:'168'}});
  save();
  await waitFor(()=>expect(readFishAccountSettings()?.continuityGapHours).toBe(168));
  view.unmount();
  render(panel());
  expect(gap()).toHaveValue(168);
  run();
  await waitFor(()=>expect(start.mock.calls[0][0].continuityGapHours).toBe(168));
  fireEvent.change(gap(),{target:{value:''}});
  save();
  run();
  expect(readFishAccountSettings()?.continuityGapHours).toBe(168);
  expect(start).toHaveBeenCalledTimes(1);
  fireEvent.change(gap(),{target:{value:'0'}});
  run();
  await waitFor(()=>expect(start.mock.calls[1][0].continuityGapHours).toBe(0));
});

it('移除未在本轮的绑定和旧版全局剃刀入口，保留存档',()=>{
 const bindings=Object.fromEntries(['avg_ADX_SIGNED_RETURN','avg_ADX_SIGNED_RETURN_2','ADX_SIGNED_RETURN'].map(s=>[razorRoute('adx-signed-return-v1',s),'zero']));
 const razors=makeRazors([{id:'zero',name:'方案 0',rules:[]}],bindings);
 const profile={version:1,razors,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'结果',direction:'>',threshold:'4',constraints:[]}}],
   combination:'or',lookbackHours:1,downwardWick:{enabled:true,hours:48,atrMultiple:3},selection:{exchanges:['binance'],includeDuplicates:false}};
 localStorage.setItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY,JSON.stringify(profile));
 render(panel());
 expect(screen.queryByText(/^未在本轮的剃刀绑定/)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
 expect(screen.queryByText(/^旧版全局剃刀/)).toBeNull();
 expect(readFishAccountSettings()?.razors).toEqual(razors);
});

it('keeps a saved main algorithm selected while its definition is loading and uses its saved bounds when it arrives', async () => {
  const available = defs.list;
  const profile = {version:1,cards:[
    {id:'first',featureId:'bss',enabled:true,pref:{statistic:'BSS',direction:'>',threshold:'[0.712428,]',constraints:[]}},
    {id:'extra',featureId:'cbi2',enabled:false,pref:{statistic:'结果',direction:'>',threshold:'4',constraints:[]}}],
    combination:'or',lookbackHours:1,downwardWick:{enabled:true,hours:48,atrMultiple:3},selection:{exchanges:['binance'],includeDuplicates:false}};
  localStorage.setItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY, JSON.stringify(profile));
  defs.list=available.filter(d=>d.id!=='bss');
  const view=render(panel());
  expect(features()).toEqual(['bss','cbi2']);
  closeCaptureDialog(); expect(screen.getByRole('button',{name:'开始捕捞'})).toBeDisabled(); openCaptureDialog();
  defs.list=available;
  view.rerender(panel());
  expect(features()).toEqual(['bss','cbi2']);
  expect(screen.getByLabelText('捕捞下限')).toHaveValue(0.712428);
  startCapture();
  await waitFor(()=>expect(start.mock.calls.at(-1)?.[0]?.feature.id).toBe('bss'));
});

it('restores submitted main-card bounds on reload after a failed save, then clears the pending edit after confirmation', async () => {
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'capture-card-retry'}}));
  const accountKey = getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY;
  const frozen = freezeCaptureDefinition(defs.list.find(def => def.id === 'bss')!);
  const profile = {version:1,cards:[{id:'first',featureId:'bss',enabled:true,frozen,pref:{statistic:'BSS',direction:'>',threshold:'[0.712428,]',constraints:[]}}],
    combination:'or',lookbackHours:2/60,downwardWick:{enabled:true,hours:48,atrMultiple:3},selection:{exchanges:['binance'],includeDuplicates:false},
    auto:{mode:'auto',hours:1,intervalMinutes:2}};
  localStorage.setItem(accountKey,JSON.stringify(profile));
  const push = vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(false);
  try {
    const first = render(panel());
    fireEvent.change(screen.getByLabelText('捕捞下限'),{target:{value:'0.765432'}});
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('云端尚未确认');
    first.unmount();
    // Simulate the account read on a freshly loaded page.
    localStorage.setItem(accountKey,JSON.stringify(profile));
    const retry = render(panel());
    expect(screen.getByLabelText('捕捞下限')).toHaveValue(0.765432);
    expect(screen.getByText(/上次提交的算法尚未确认/)).toBeVisible();
    push.mockResolvedValue(true);
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
    retry.unmount();
    render(panel());
    expect(screen.getByLabelText('捕捞下限')).toHaveValue(0.765432);
    expect(readFishAccountSettings()?.cards[0].frozen).toEqual(frozen);
    expect(screen.queryByText(/上次提交的算法尚未确认/)).toBeNull();
  } finally {push.mockRestore();}
});

it('exports the local template and dismisses the dialog while cloud confirmation is pending', async () => {
  localStorage.setItem('sb-fixture-auth-token', JSON.stringify({user:{id:'capture-pending-template'}}));
  let confirm!: (ok: boolean) => void;
  const pending = new Promise<boolean>(resolve => { confirm = resolve; });
  const push = vi.spyOn(sync, 'pushSimStateImmediately').mockReturnValue(pending);
  const download = vi.spyOn(downloads, 'downloadTextFile').mockReturnValue('待确认.json');
  try {
    render(panel());
    const open = () => fireEvent.click(screen.getByRole('button', {name:'捕捞模板'}));
    open();
    fireEvent.click(screen.getByRole('button', {name:'保存当前设置为模板'}));
    fireEvent.change(screen.getByRole('textbox', {name:'模板名称'}), {target:{value:'待确认'}});
    fireEvent.click(screen.getByRole('button', {name:'保存模板'}));
    const row = JSON.parse(localStorage.getItem(getUserPrefix() + FISH_CAPTURE_TEMPLATES_KEY)!)[0];
    fireEvent.click(await screen.findByRole('button', {name:'导出模板 待确认'}));
    expect(download).toHaveBeenCalledWith('待确认.json', JSON.stringify(row, null, 2), 'application/json', false);
    fireEvent.click(screen.getByRole('button', {name:'关闭'}));
    expect(screen.queryByRole('dialog',{name:'捕捞模板'})).toBeNull();
    open();
    expect(screen.getByRole('button', {name:'保存模板'})).toBeDisabled();
    fireEvent.keyDown(document, {key:'Escape'});
    expect(screen.queryByRole('dialog',{name:'捕捞模板'})).toBeNull();
    confirm(false);
    expect(await screen.findByRole('alert')).toHaveTextContent('云端尚未确认');
    open();
    expect(screen.getByRole('textbox', {name:'模板名称'})).toHaveValue('待确认');
    push.mockResolvedValue(true);
    fireEvent.click(screen.getByRole('button', {name:'保存模板'}));
    await waitFor(() => expect(screen.queryByRole('textbox', {name:'模板名称'})).toBeNull());
    const saved = JSON.parse(localStorage.getItem(getUserPrefix() + FISH_CAPTURE_TEMPLATES_KEY)!);
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe(row.id);
  } finally {
    confirm(true);
    download.mockRestore();
    push.mockRestore();
  }
});

it('同币连续间隔随模板恢复，载入旧模板回到 192 小时且不改原快照', async()=>{
  localStorage.setItem('sb-fixture-auth-token',JSON.stringify({user:{id:'gap-template-test'}}));
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  const gap=()=>screen.getByLabelText('同币连续捕捞间隔（小时）');
  const storageKey=getUserPrefix()+FISH_CAPTURE_TEMPLATES_KEY;
  const save=async(name:string)=>{
    click('另存为模板');
    fireEvent.change(screen.getByRole('textbox',{name:'模板名称'}),{target:{value:name}});
    click('保存模板');
    await screen.findByText('模板已同步到账号');
    expect(screen.getByRole('option',{name})).toBeInTheDocument();
  };
  try {
    const view=render(panel());
    await save('默认');
    const [saved]=JSON.parse(localStorage.getItem(storageKey)!);
    expect(saved).toMatchObject({version:14,settings:{continuityGapHours:12}});
    view.unmount();
    const old=structuredClone(saved);
    delete old.settings.continuityFingerprint;
    delete old.settings.continuityGapHours;
    old.version=captureTemplateVersion(old.settings);
    old.name='旧版';
    old.id='original-template';
    localStorage.setItem(storageKey,JSON.stringify([old,saved]));
    render(panel());
    fireEvent.change(gap(),{target:{value:'168'}});
    const profileBeforeCopy=localStorage.getItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY);
    await save('七天');
    expect(localStorage.getItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY)).toBe(profileBeforeCopy);
    const snapshot=localStorage.getItem(storageKey)!;
    expect(JSON.parse(snapshot).slice(0,2)).toEqual([old,saved]);
    expect(JSON.parse(snapshot).find(r=>r.name==='七天')).toMatchObject({version:14,settings:{continuityGapHours:168}});
    fireEvent.change(gap(),{target:{value:'4'}});
    const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try {
      const picker=screen.getByRole('combobox',{name:'捕捞模板'});
      fireEvent.change(picker,{target:{value:saved.id}});
      expect(gap()).toHaveValue(4);
      expect(localStorage.getItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY)).toBe(profileBeforeCopy);
      fireEvent.change(picker,{target:{value:saved.id}});
      await waitFor(()=>expect(picker).toBeEnabled());
      expect(gap()).toHaveValue(12);
      expect(confirm).toHaveBeenCalledTimes(2);
    } finally { confirm.mockRestore(); }
    for (const [name,hours] of [['旧版',192],['七天',168],['默认',12]] as const) {
      click('捕捞模板');
      click('载入模板 '+name);
      await waitFor(()=>expect(screen.queryByRole('dialog',{name:'捕捞模板'})).toBeNull());
      expect(readFishAccountSettings()?.continuityGapHours).toBe(hours);
      expect(gap()).toHaveValue(hours);
      expect(localStorage.getItem(storageKey)).toBe(snapshot);
    }
  } finally { push.mockRestore(); }
},30000);

it('saves and reloads capture templates and runs the original formula after the catalog changes', async () => {
  const push = vi.spyOn(sync, 'pushSimStateImmediately').mockResolvedValue(true);
  try {
  localStorage.setItem('sb-fixture-auth-token', JSON.stringify({user:{id:'capture-template-test'}}));
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const formula = defs.list.find(def => def.id === 'cbi2')!.formula;
  const view = render(panel());
  await editCaptureExclusion();
  fireEvent.change(screen.getByLabelText('捕捞阈值'), {target:{value:'0.12345678'}});
  fireEvent.click(screen.getByRole('radio', {name:'并集'}));
  fireEvent.click(screen.getByRole('button', {name:'捕捞模板'}));
  fireEvent.click(screen.getByRole('button', {name:'保存当前设置为模板'}));
  fireEvent.change(screen.getByRole('textbox', {name:'模板名称'}), {target:{value:'原公式'}});
  fireEvent.click(screen.getByRole('button', {name:'保存模板'}));
  const storageKey = getUserPrefix() + FISH_CAPTURE_TEMPLATES_KEY;
  await waitFor(() => expect(screen.getByRole('button', {name:'载入模板 原公式'})).toBeEnabled());
  const serialized = localStorage.getItem(storageKey)!;
  expect(JSON.parse(serialized)[0].settings.exclusions).toMatchObject([expectedExclusion]);
  const download = vi.spyOn(downloads, 'downloadTextFile').mockReturnValue('原公式.json');
  fireEvent.click(screen.getByRole('button', {name:'导出模板 原公式'}));
  const [filename, json] = download.mock.calls[0];
  expect(filename).toBe('原公式.json');
  expect(JSON.parse(json)).toEqual(JSON.parse(serialized)[0]);
  expect(localStorage.getItem(storageKey)).toBe(serialized);
  download.mockRestore();
  expect(JSON.parse(serialized)[0].settings.cards[0].frozen.definition.formula).toBe(formula);

  view.unmount();
  defs.list = defs.list.map(def => def.id === 'cbi2' ? {...def, formula:'avg_CBI2 = C\navg_CBI2_2 = C'} : def);
  render(panel());
  fireEvent.click(screen.getByRole('button', {name:'捕捞模板'}));
  fireEvent.click(screen.getByRole('button', {name:'载入模板 原公式'}));
  await waitFor(() => expect(screen.queryByRole('dialog', {name:'捕捞模板'})).toBeNull());
  expect(screen.getByLabelText('捕捞阈值')).toHaveValue(0.12345678);
  expect(screen.getByRole('radio',{name:'并集'})).toBeChecked();
  startCapture();
  await waitFor(() => expect(start).toHaveBeenCalled());
  expect(start.mock.calls[0][0].algorithms[0].feature.formula).toBe(formula);
  expect(start.mock.calls[0][0].exclusions).toBeUndefined();
  expect(readCaptureExclusions()).toMatchObject([expectedExclusion]);
  const profile = readFishAccountSettings()!;
  const automatic = buildFishScanSettings({cards:profile.cards, defs:defs.list, combination:profile.combination,
    selection:profile.selection,time:'',lookbackHours:profile.lookbackHours});
  expect(automatic.settings?.algorithms[0].feature.formula).toBe(formula);
  expect(localStorage.getItem(storageKey)).toBe(serialized);
  openCaptureDialog();
  fireEvent.click(screen.getByRole('button', {name:'捕捞模板'}));
  fireEvent.change(screen.getByLabelText('选择模板文件'), {target:{files:[{text:async () => json}]}});
  await waitFor(() => expect(JSON.parse(localStorage.getItem(storageKey)!)).toHaveLength(2));
  const [original, imported] = JSON.parse(localStorage.getItem(storageKey)!);
  expect(imported.id).not.toBe(original.id);
  expect(imported.settings).toEqual(original.settings);
  } finally { push.mockRestore(); }
}, 30000);
it('默认四条规则全部勾选，开始捕捞使用截图的阈值、序列和交集',async()=>{
 render(panel());
 expect(FISH_DEFAULT_ALGORITHMS).toEqual(['cbi2','cba','cbi2','cba']);
 expect(features()).toEqual(['cbi2','cba','cbi2','cba']);
 for(const i of [1,2,3,4])expect(screen.getByLabelText(`启用算法 ${i}`,{selector:'input'})).toBeChecked();
 expect(screen.queryByLabelText('启用算法 5',{selector:'input'})).toBeNull();
 expect([screen.getByLabelText('捕捞阈值'),...[2,3,4].map(i=>screen.getByLabelText(`算法 ${i} 阈值`))].map(e=>(e as HTMLInputElement).value)).toEqual(['0.04','8','0.04','8']);
 expect(screen.queryByRole('alert')).toBeNull();
 expect(screen.getByLabelText('算法 2 统计量')).toHaveValue('avg_CBA_2');
 expect((screen.getByLabelText('算法 2 特征值') as HTMLSelectElement).selectedOptions[0].label).toBe('CBA·avg₂');
 expect(screen.getByLabelText('算法 3 统计量')).toHaveValue('avg_CBI2');
 expect(screen.getByLabelText('算法 4 统计量')).toHaveValue('avg_CBA');
 expect(screen.queryByTestId('fish-rule')).toBeNull();
 for(const i of [1,2,3,4])expect(screen.getByRole('button',{name:`算法 ${i} 说明`})).toBeVisible();
 expect(screen.getByRole('radio',{name:'交集'})).toBeChecked();
 startCapture();
 await vi.waitFor(()=>expect(start).toHaveBeenCalled());
 expect(start.mock.calls[0][0].combination).toBe('and');
 expect(start.mock.calls[0][0].algorithms.map((a:{feature:DeepDigFeatureDef})=>a.feature.id)).toEqual(['cbi2','cba','cbi2','cba']);
});
it('重新打开保留手动增删、勾选、阈值和组合',()=>{
 render(panel());
 fireEvent.change(screen.getByLabelText('算法 2 阈值'),{target:{value:'12'}});
 fireEvent.click(screen.getByLabelText('启用算法 2',{selector:'input'}));
 fireEvent.click(screen.getByRole('radio',{name:'并集'}));
 fireEvent.click(screen.getByRole('button',{name:'算法 4 的更多操作'}));fireEvent.click(screen.getByRole('button',{name:'删除算法 4'}));
 fireEvent.click(screen.getByRole('button',{name:'+ 算法'}));
 cleanup();render(panel());
 expect(features()).toEqual(['cbi2','cba','cbi2','cbi2']);
 expect(screen.getByLabelText('启用算法 2',{selector:'input'})).not.toBeChecked();
 expect(screen.getByLabelText('算法 2 阈值')).toHaveValue(12);
 expect(screen.getByRole('radio',{name:'并集'})).toBeChecked();
});
it('Deep dig 里删掉的算法跳过；不传 defaultAlgorithms 时仍恢复上次保存的卡片',()=>{
 defs.list=defs.list.filter(d=>d.id!=='cba');render(panel());expect(features()).toEqual(['cbi2','cbi2']);
 cleanup();render(panel({defaultAlgorithms:undefined}));expect(features()).toEqual(['cbi2','cbi2']);
 fireEvent.click(screen.getByRole('button',{name:'算法 2 的更多操作'}));fireEvent.click(screen.getByRole('button',{name:'删除算法 2'}));
 cleanup();render(panel({defaultAlgorithms:undefined}));expect(features()).toEqual(['cbi2']);
});
it('刷新后恢复上一轮：打开时不按默认卡重新合并（新鱼不变），用户改了勾选才重新合并',()=>{
 const recombine=vi.fn(()=>true);
 render(panel({hasRound:true,onRecombine:recombine,progress:{status:'complete',total:1,done:1,current:'',cutoffMs:1,counts:{hit:1,below:0,unknown:0,gap:0,readings:0,failed:0}}}));
 expect(recombine).not.toHaveBeenCalled();
 fireEvent.click(screen.getByLabelText('启用算法 2',{selector:'input'}));
 expect(recombine).toHaveBeenCalledTimes(1);
});

it('CBA·avg₂ 卡修改阈值后刷新仍保留，avg 卡不受影响',()=>{
 render(panel());
 fireEvent.change(screen.getByLabelText('算法 2 阈值'),{target:{value:'12'}});
 cleanup();render(panel());
 expect(screen.getByLabelText('算法 2 统计量')).toHaveValue('avg_CBA_2');
 expect(screen.getByLabelText('算法 2 阈值')).toHaveValue(12);
 expect(screen.getByLabelText('算法 4 阈值')).toHaveValue(8);
});

it('捕捞、鱼舱、鱼质量是三个同级模块，独立折叠', async () => {
 const {newQualityStudy}=await import('@/lib/fish/quality');
 const {enableQualityComparison}=await import('@/lib/fish/qualityComparison');
 const q={study:enableQualityComparison(newQualityStudy()),ready:true,running:false,progress:null,warning:'',error:'',start:vi.fn(),cancel:vi.fn(),setRule:vi.fn(),setObserveHours:vi.fn(),selectSell:vi.fn(),setSelectedRows:vi.fn()};
 render(panel({quality:q}));
 const host=screen.getByTestId('fish-panel');
 for(const id of ['fish-catching','fish-cabin','fish-quality'])expect(screen.getByTestId(id).parentElement).toBe(host);
 expect(screen.getByTestId('fish-quality')).toBeVisible();
 closeCaptureDialog();
 const captureProcess = screen.getByRole('region', { name: '递进捕捞' });
 expect(screen.queryByRole('region', { name: '捕捞质量' })).toBeNull();
 expect(within(captureProcess).getByTestId('fish-new')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'捕捞'}));
 expect(screen.getByRole('button',{name:/^鱼质量/,expanded:true})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:/^鱼质量/,expanded:true}));
 expect(within(screen.getByTestId('fish-old')).getByRole('button',{name:/^鱼舱/,expanded:true})).toBeVisible();
});

it('邮件来源展示实际捕捞序列与已保存的额外来源，打开或调整捕捞阈值不会覆盖邮件选择',()=>{
 const source={key:JSON.stringify(['drift-speed-z','avg_a_2']),label:'DSP·a·avg₂'};
 const notify={config:{enabled:false,emails:[],serviceId:'',templateId:'',publicKey:'',sourceAlgorithms:[source],sourceCombination:'or' as const},status:null,sending:false,update:vi.fn(),send:vi.fn(),test:vi.fn()};
 render(panel({notify}));
 fireEvent.click(screen.getByRole('button',{name:'其他'}));
 fireEvent.click(screen.getByText('邮件提醒', { selector: 'summary' }));
 fireEvent.click(screen.getByText(/来源算法 ·/));
 expect(screen.getByRole('checkbox',{name:'邮件来源：DSP·a·avg₂'})).toBeChecked();
 expect(screen.getByRole('checkbox',{name:'邮件来源：CBI-2·avg₂'})).not.toBeChecked();
 expect(screen.getByRole('checkbox',{name:'邮件来源：CBI-2·avg'})).not.toBeChecked();
 expect(screen.getByRole('checkbox',{name:'邮件来源：CBA·avg'})).not.toBeChecked();
 fireEvent.change(screen.getByLabelText('算法 2 阈值'),{target:{value:'12'}});
 expect(notify.update).not.toHaveBeenCalled();
 expect(screen.getByRole('checkbox',{name:'邮件来源：DSP·a·avg₂'})).toBeChecked();
},15_000);

it('保存参数提交整套账号配置，重开时忽略本机旧卡片和未保存的临时阈值',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'saved-user'}}));
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
 const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
 const view=render(panel());
 await editCaptureExclusion();
 const algorithm=screen.getByLabelText('捕捞算法');
 const avg=within(algorithm).getByRole('option',{name:/^CBI-2·avg · /}) as HTMLOptionElement;
 fireEvent.change(algorithm,{target:{value:avg.value}});
 expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_CBI2');
 fireEvent.change(screen.getByLabelText('捕捞阈值'),{target:{value:'0.765'}});
 fireEvent.change(screen.getByLabelText('算法 2 阈值'),{target:{value:'23'}});
 fireEvent.click(screen.getByRole('radio',{name:'并集'}));
 fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
 expect(push.mock.calls.find(call => call[1] === 'fish-capture-exclusions.v1')?.[2]).toMatchObject([expectedExclusion]);
 expect(readFishAccountSettings()).toMatchObject({combination:'or',cards:[{pref:{threshold:'0.765',statistic:'avg_CBI2'}},{pref:{threshold:'23'}},{pref:{threshold:'0.04'}},{pref:{threshold:'8'}}]});
 await waitFor(()=>expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
 fireEvent.change(screen.getByLabelText('捕捞阈值'),{target:{value:'99'}});
 view.unmount();render(panel());
 expect(screen.getByLabelText('捕捞阈值')).toHaveValue(0.765);
 expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_CBI2');
 startCapture();
 await waitFor(()=>expect(start).toHaveBeenCalledWith(expect.objectContaining({algorithm:expect.objectContaining({statistic:'avg_CBI2',threshold:.765})})));
 expect(start.mock.calls[0][0].exclusions).toBeUndefined();
  expect(readCaptureExclusions()).toMatchObject([expectedExclusion]);
 openCaptureDialog();
 expect(screen.getByLabelText('算法 2 阈值')).toHaveValue(23);
 expect(screen.getByRole('radio',{name:'并集'})).toBeChecked();
 push.mockRestore();
});


it('keeps edited exclusion values available to retry when the account has not acknowledged the save', async () => {
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'save-retry'}}));
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  let online = false;
  const push = vi.spyOn(sync,'pushSimStateImmediately').mockImplementation(async (_owner,key) => online || key !== 'fish-capture-exclusions.v1');
  try {
    const first = render(panel());
    fireEvent.click(screen.getByRole('button', {name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
    fireEvent.click(screen.getByText('算法条件', {selector:'summary'}));
    const add = await screen.findByLabelText('添加算法否决');
    for (const [i, [choice, direction, threshold]] of [
      ['atr-price-pct-v1:ATRP','>=','4'], ['adx-v1:ADX','<=','25'], ['bss:avg_BSS_2','<=','-0.3'],
    ].entries()) {
      fireEvent.change(add,{target:{value:choice}});
      const label = `算法否决 ${i+1} `;
      fireEvent.change(screen.getByLabelText(label+'比较方式'),{target:{value:direction}});
      fireEvent.change(screen.getByLabelText(label+'阈值'),{target:{value:threshold}});
    }
    fireEvent.click(screen.getByLabelText('算法否决 2 周期参数'));
    fireEvent.change(screen.getByLabelText('算法否决 2 ADX 周期（根）'),{target:{value:'12'}});
    fireEvent.click(screen.getByLabelText('算法否决 3 周期参数'));
    fireEvent.change(screen.getByLabelText('算法否决 3 均值窗口（小时）'),{target:{value:'6'}});
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('云端尚未确认');
    expect(screen.getByText('算法条件', {selector:'summary'})).toHaveTextContent('已选 3 项 · 未保存');
    first.unmount();
    // A reload can hydrate the previous cloud settings before the retry.
    localStorage.setItem(getUserPrefix()+'fish-capture-exclusions.v1','[]');
    render(panel());
    fireEvent.click(screen.getByRole('button', {name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
    const exclusions = screen.getByText('算法条件', {selector:'summary'});
    expect(exclusions).toHaveTextContent('已选 3 项 · 未保存');
    fireEvent.click(exclusions);
    expect(await screen.findByLabelText('算法否决 2 阈值')).toHaveValue(25);
    expect(screen.getByLabelText('算法否决 2 周期参数')).toHaveTextContent('12 根');
    expect(screen.getByLabelText('算法否决 3 周期参数')).toHaveTextContent('均值 6h');
    expect(screen.getByLabelText('算法否决 2 ADX 周期（根）')).toHaveValue(12);
    expect(screen.getByLabelText('算法否决 3 均值窗口（小时）')).toHaveValue(6);
    online = true;
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    await waitFor(() => expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
    expect(exclusions).not.toHaveTextContent('未保存');
    expect(push.mock.calls.filter(call => call[1] === 'fish-capture-exclusions.v1')).toHaveLength(2);
    expect(exclusions).toHaveTextContent('已启用 3 项');
    expect(sessionStorage.getItem(getUserPrefix()+'fish-capture-exclusions.v1')).toBeNull();
  } finally { push.mockRestore(); }
});

// 【用户要求】2026-12-07 改了阈值保存未确认时，后台自动重存当时提交的设置，自动捕捞随即读到新阈值。
it('retries an unconfirmed capture save in the background until the account confirms it', async () => {
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'capture-auto-retry'}}));
  const accountKey = getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY;
  const frozen = freezeCaptureDefinition(defs.list.find(def => def.id === 'bss')!);
  const profile = {version:1,cards:[{id:'first',featureId:'bss',enabled:true,frozen,pref:{statistic:'BSS',direction:'>',threshold:'[0.712428,]',constraints:[]}}],
    combination:'or',lookbackHours:2/60,downwardWick:{enabled:true,hours:48,atrMultiple:3},selection:{exchanges:['binance'],includeDuplicates:false},
    auto:{mode:'auto',hours:1,intervalMinutes:2}};
  localStorage.setItem(accountKey,JSON.stringify(profile));
  const push = vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(false);
  vi.useFakeTimers({shouldAdvanceTime:true});
  try {
    render(panel());
    fireEvent.change(screen.getByLabelText('捕捞下限'),{target:{value:'0.707196'}});
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('云端尚未确认');
    expect(screen.getByText(/正在后台自动重试保存/)).toBeVisible();
    push.mockResolvedValue(true);
    await vi.advanceTimersByTimeAsync(31_000);
    await waitFor(()=>expect(screen.queryByText(/上次提交的算法尚未确认/)).toBeNull());
    expect(readFishAccountSettings()?.cards[0].pref.threshold).toContain('0.707196');
  } finally {push.mockRestore();vi.useRealTimers();}
}, 60000);

it('奥卡姆剃刀支持上下插针比，明确填写阈值后保存并恢复同一窗口',async()=>{
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const view=render(panel());
  const open=async()=>{
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
    fireEvent.click(screen.getByText('算法条件',{selector:'summary'}));
    return screen.findByLabelText<HTMLSelectElement>('添加算法否决');
  };
  const menu=await open();
  const key='sec_hawkes_pin_toxicity:bg_up_down_pin_ratio';
  expect(Array.from(menu.options).find(o=>o.value===key)?.text).toContain('上下插针比');
  fireEvent.change(menu,{target:{value:key}});
  expect(screen.getByLabelText('算法否决 1 比较方式')).toHaveValue('<');
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue(0.55);
  expect(screen.queryByText(/未满窗或下针为零/)).toBeNull();
  expect(screen.queryByText(/命中条件即排除/)).toBeNull();
  const help=screen.getByRole('button',{name:'算法否决 1 调查说明'});
  fireEvent.click(help);
  const tip=await screen.findByRole('dialog',{name:'算法否决 1 调查说明'});
  expect(tip).toHaveTextContent('未满窗或下针为零');
  expect(tip).toHaveTextContent('2029');
  expect(tip).toHaveTextContent('命中条件即排除');
  fireEvent.keyDown(tip,{key:'Escape'});
  await waitFor(()=>expect(screen.queryByText(/未满窗或下针为零/)).toBeNull());
  const params=screen.getByLabelText('算法否决 1 调查参数');
  expect(params.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(params);
  expect(params.closest('details')).toHaveAttribute('open');
  fireEvent.change(screen.getByLabelText('算法否决 1 阈值'),{target:{value:'0.875'}});
  fireEvent.change(screen.getByLabelText('算法否决 1 本底窗口'),{target:{value:'576'}});
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readCaptureExclusions()).toMatchObject([{enabled:true,indicator:{threshold:.875,direction:'<',metric:'bg_up_down_pin_ratio'}}]));
  view.unmount();
  render(panel());
  await open();
  expect(await screen.findByLabelText('算法否决 1 指标')).toHaveValue(key);
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue(.875);
  expect(screen.getByLabelText('算法否决 1 本底窗口')).toHaveValue(576);
},30000);

it('奥卡姆剃刀上下插针差值允许先输入负号，切换比值带入对应默认阈值并恢复已保存负数',async()=>{
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const view=render(panel());
  const open=async()=>{
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
    fireEvent.click(screen.getByText('算法条件',{selector:'summary'}));
    return screen.findByLabelText<HTMLSelectElement>('添加算法否决');
  };
  const menu=await open(), key='sec_hawkes_pin_toxicity:bg_up_down_pin_difference';
  const edit=(label:string,value:string)=>fireEvent.change(screen.getByLabelText('算法否决 1 '+label),{target:{value}});
  fireEvent.change(menu,{target:{value:key}});
  expect(screen.getByLabelText('算法否决 1 比较方式')).toHaveValue('<');
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue('-5');
  edit('阈值','-');
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue('-');
  edit('阈值','−4');
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue('-4');
  edit('指标','sec_hawkes_pin_toxicity:bg_up_down_pin_ratio');
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue(0.55);
  edit('阈值','1.25');
  edit('指标',key);
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue('-5');
  edit('阈值','－1.5');
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue('-1.5');
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readCaptureExclusions()).toMatchObject([{enabled:true,indicator:{threshold:-1.5,direction:'<',metric:'bg_up_down_pin_difference'}}]));
  view.unmount();
  render(panel());
  await open();
  expect(await screen.findByLabelText('算法否决 1 指标')).toHaveValue(key);
  expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue('-1.5');
},30000);

it('奥卡姆剃刀可分别编辑完整窗口的上针、下针及合计次数，切换带入对应默认阈值',async()=>{
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const view=render(panel());
  const open=async()=>{
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
    fireEvent.click(screen.getByText('算法条件',{selector:'summary'}));
    return screen.findByLabelText<HTMLSelectElement>('添加算法否决');
  };
  const menu=await open(),prefix='sec_hawkes_pin_toxicity:';
  const entry=(metric:string)=>Array.from(menu.options).find(o=>o.value===prefix+metric)!;
  for(const metric of ['bg_event_count','bg_up_event_count']) expect(entry(metric).text).toContain('允许短窗');
  const metrics=['bg_up_pin_count','bg_down_pin_count','bg_total_pin_count'];
  const directions=['<','>=','<'];
  const control=(i:number,field:string)=>screen.getByLabelText('算法否决 '+(i+1)+' '+field);
  for(const [i,metric] of metrics.entries()){
    expect(entry(metric).text).toContain('完整窗口');
    fireEvent.change(menu,{target:{value:prefix+metric}});
    expect(control(i,'比较方式')).toHaveValue(directions[i]);
    expect(control(i,'阈值')).toHaveValue([8,16,19][i]);
    fireEvent.change(control(i,'阈值'),{target:{value:String(i+3)}});
  }
  fireEvent.change(control(0,'指标'),{target:{value:prefix+metrics[2]}});
  expect(control(0,'阈值')).toHaveValue(19);
  fireEvent.change(control(0,'指标'),{target:{value:prefix+metrics[0]}});
  fireEvent.change(control(0,'阈值'),{target:{value:'0'}});
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readCaptureExclusions()).toMatchObject(metrics.map((metric,i)=>({
    enabled:true,indicator:{metric,direction:directions[i],threshold:i?i+3:0},
  }))));
  view.unmount();
  render(panel());
  await open();
  for(const [i,metric] of metrics.entries()){
    expect(control(i,'指标')).toHaveValue(prefix+metric);
    expect(control(i,'阈值')).toHaveValue(i?i+3:0);
  }
},30000);

async function showCaptureExclusions() {
  fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
  fireEvent.click(screen.getByText('全局过滤',{selector:'summary'}));
  fireEvent.click(screen.getByText('算法条件',{selector:'summary'}));
  return screen.findByLabelText<HTMLSelectElement>('添加算法否决');
}

it('奥卡姆剃刀无排除记录时只预勾四项，保存后五行完整恢复，修改和删空均不会回填',async()=>{
  const key=getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY;
  let view=render(panel());
  await showCaptureExclusions();
  expect(screen.getByText('算法条件',{selector:'summary'})).toHaveTextContent('默认勾选 4 项 · 保存后生效');
  const flags=()=>screen.queryAllByLabelText<HTMLInputElement>(/^启用算法否决 /).map(el=>el.checked);
  expect(flags()).toEqual([true,true,true,true,false]);
  expect(screen.getAllByLabelText(/^算法否决 .* 调查说明$/)).toHaveLength(5);
  expect(screen.queryByText(/计算与风险方向无关/)).toBeNull();
  expect(screen.queryByText(/方案 B 同时设置/)).toBeNull();
  fireEvent.click(screen.getByLabelText('插针预设说明'));
  const presetTip=await screen.findByRole('dialog',{name:'插针预设说明'});
  expect(presetTip).toHaveTextContent('上针＜8、下针≥16、合计＜19、差值＜−5');
  fireEvent.keyDown(presetTip,{key:'Escape'});
  expect(localStorage.getItem(key)).toBeNull();
  expect(readCaptureExclusions()).toEqual([]);
  const save=async()=>{
    const button=screen.getByRole('button',{name:'保存设置'});
    fireEvent.click(button);
    await waitFor(()=>expect(button).toBeEnabled());
  };
  const reopen=async()=>{
    view.unmount();
    view=render(panel());
    await showCaptureExclusions();
  };
  await save();
  expect(readCaptureExclusions().map(r=>[r.indicator?.metric,r.indicator?.direction,r.indicator?.threshold,r.enabled])).toEqual([
    ['bg_up_pin_count','<',8,true],['bg_down_pin_count','>=',16,true],['bg_total_pin_count','<',19,true],
    ['bg_up_down_pin_difference','<',-5,true],['bg_up_down_pin_ratio','<',0.55,false],
  ]);
  await reopen();
  expect(flags()).toEqual([true,true,true,true,false]);
  fireEvent.click(screen.getByLabelText('启用算法否决 5'));
  fireEvent.change(screen.getByLabelText('算法否决 5 阈值'),{target:{value:'0.73'}});
  fireEvent.click(screen.getByLabelText('启用算法否决 1'));
  fireEvent.click(screen.getByLabelText('移除算法否决 2'));
  await save();
  await reopen();
  expect(flags()).toEqual([false,true,true,true]);
  expect(screen.getByLabelText('算法否决 4 阈值')).toHaveValue(0.73);
  for(let i=4;i>0;i--) fireEvent.click(screen.getByLabelText('移除算法否决 '+i));
  await save();
  expect(localStorage.getItem(key)).toBe('[]');
  await reopen();
  expect(flags()).toEqual([]);
},60000);

it('奥卡姆剃刀手动套用只改完整窗口五项勾选、保留参数及其他规则，补缺后重复套用不增行',async()=>{
  const key=getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY;
  localStorage.setItem(key,'[]');
  const first=render(panel());
  const add=await showCaptureExclusions();
  const edit=(field:string,value:string)=>fireEvent.change(screen.getByLabelText(field),{target:{value}});
  for(const [i,[value,threshold]] of [['adx-v1:ADX','30'],['sec_hawkes_pin_toxicity:bg_down_pin_count','7'],
      ['sec_hawkes_pin_toxicity:bg_up_down_pin_ratio','0.82']].entries()){
    fireEvent.change(add,{target:{value}});
    edit('算法否决 '+(i+1)+' 阈值', threshold);
  }
  edit('算法否决 2 比较方式','<=');
  edit('算法否决 2 本底窗口','576');
  fireEvent.click(screen.getByLabelText('启用算法否决 2'));
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readCaptureExclusions()).toHaveLength(3));
  const saved=readCaptureExclusions();
  first.unmount();
  render(panel());
  await showCaptureExclusions();
  const preset=screen.getByRole('button',{name:'默认勾选四项'});
  fireEvent.click(preset);
  fireEvent.click(preset);
  expect(readCaptureExclusions()).toEqual(saved);
  expect(screen.getAllByLabelText<HTMLInputElement>(/^启用算法否决 /).map(el=>el.checked)).toEqual([true,true,false,true,true,true]);
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readCaptureExclusions()).toHaveLength(6));
  expect(readCaptureExclusions().slice(0,3)).toEqual([saved[0],{...saved[1],enabled:true},{...saved[2],enabled:false}]);
  const beforeB=readCaptureExclusions();
  fireEvent.click(screen.getByRole('button',{name:'套用 B 数值'}));
  expect(readCaptureExclusions()).toEqual(beforeB);
  expect(screen.getByLabelText('算法否决 2 本底窗口')).toHaveValue(576);
  expect(screen.getByLabelText('算法否决 2 比较方式')).toHaveValue('>=');
  expect(screen.getByLabelText('算法否决 2 阈值')).toHaveValue(16);
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readCaptureExclusions()[1].indicator?.threshold).toBe(16));
  expect(readCaptureExclusions()[0]).toEqual(saved[0]);
  expect(readCaptureExclusions()[2]).toEqual({...saved[2],enabled:false});
  expect(readCaptureExclusions().map(r=>r.indicator?.threshold)).toEqual([30,16,0.82,8,19,-5]);
},60000);

it('分路剃刀独立编辑，绑定后保存并重开，只给选定的成员传入剃刀',async()=>{
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'razor-profile'}}));
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  const open=async()=>{
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
    fireEvent.click(screen.getByText('分路剃刀',{selector:'summary'}));
    return screen.findByText('＋ 新建方案');
  };
  try {
    const first=render(panel());
    const add=await open();
    fireEvent.click(add);
    const id=(screen.getByLabelText('编辑剃刀方案') as HTMLSelectElement).value;
    expect(within(screen.getByRole('region',{name:'指标排除'})).queryByLabelText(/^绑定剃刀 /)).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'趋势指南针'}));
    // 剃刀跟角色绑定：新建嗅探 2 号并把算法 2 移过去，嗅探 1 号绑方案、嗅探 2 号不绑
    fireEvent.click(screen.getByRole('button',{name:'+ 嗅探角色'}));
    fireEvent.click(screen.getByRole('button',{name:'算法 2 详细参数'}));
    const moves=screen.getAllByLabelText('移到嗅探角色') as HTMLSelectElement[];
    fireEvent.change(moves[1],{target:{value:(within(moves[1]).getByRole('option',{name:'嗅探 2 号'}) as HTMLOptionElement).value}});
    fireEvent.click(screen.getByRole('button',{name:'嗅探 1 号 详细参数'}));
    const bindings=within(screen.getByTestId('fish-algorithms')).getAllByLabelText(/^绑定剃刀 /);
    expect(bindings).toHaveLength(2);
    expect(bindings[0]).toBeVisible();
    fireEvent.change(bindings[0],{target:{value:id}});
    expect(bindings[0]).toHaveValue(id);
    expect(bindings[1]).toHaveValue('');
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
    fireEvent.change(screen.getByLabelText('添加算法否决'),{target:{value:'adx-v1:ADX'}});
    fireEvent.change(screen.getByLabelText('算法否决 1 阈值'),{target:{value:'30'}});
    fireEvent.click(add);
    expect(screen.queryByLabelText('算法否决 1 阈值')).toBeNull();
    fireEvent.change(screen.getByLabelText('剃刀方案名称'),{target:{value:'独立方案'}});
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    await waitFor(()=>expect(readFishAccountSettings()?.razors?.plans).toHaveLength(2));
    expect(readFishAccountSettings()?.razors?.plans[0].rules).toMatchObject([expectedExclusion]);
    expect(readCaptureExclusions()).toEqual([]);
    first.unmount();
    render(panel());
    await open();
    expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue(30);
    fireEvent.click(screen.getByRole('button',{name:'趋势指南针'}));
    expect(screen.getAllByLabelText(/^绑定剃刀 /)[0]).toHaveValue(id);
    startCapture();
    await waitFor(()=>expect(start).toHaveBeenCalled());
    const razorIds=start.mock.calls[0][0].algorithms.map((a:any)=>a.algorithm.razor?.id??'');
    expect(razorIds[0]).toBe(id);
    expect(razorIds[1]).toBe('');
    expect(razorIds.slice(2).every((x:string)=>x===id)).toBe(true);
  } finally {push.mockRestore();}
});

it('分路方案同一列表加入短窗、成交额和指标区间，保存后重新载入',async()=>{
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'band-profile'}}));
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  const open=async()=>{
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
    expect(screen.getByText('全局过滤',{selector:'summary'}).closest('details')).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('分路剃刀',{selector:'summary'}));
    return screen.findByText('＋ 新建方案');
  };
  try{
    const v=render(panel());
    fireEvent.click(await open());
    const change=(key:string,value:string)=>fireEvent.change(screen.getByLabelText(key),{target:{value}});
    for(const choice of ['gate:short','gate:turnover','adx-v1:ADX'])change('添加算法否决',choice);
    change('成交额 2 比较方式','outside');
    change('成交额 2 上限','1200000');
    change('算法否决 1 比较方式','inside');
    change('算法否决 1 下限','20');
    change('算法否决 1 上限','60');
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    await waitFor(()=>expect(readFishAccountSettings()?.razors?.version).toBe('capture-razors-v2'));
    expect(readFishAccountSettings()?.razors?.plans[0]).toMatchObject({
      bands:[{mode:'inside',lower:20,upper:60}],
      gates:[{kind:'short'},{kind:'turnover',window:1,limit:{mode:'outside',lower:600000,upper:1200000}}],
    });
    v.unmount();render(panel());await open();
    expect(screen.getByLabelText('算法否决 1 上限')).toHaveValue(60);
    expect(screen.getByLabelText('成交额 2 上限')).toHaveValue(1200000);
    expect(readCaptureExclusions()).toEqual([]);
  }finally{push.mockRestore();}
});

it('方案 0 汇总旧版全局剃刀：数值照旧，全部不勾选，保存重开后仍未勾选',async()=>{
  const {BUILTIN_FEATURES}=await import('@/lib/deepDig/features');
  const {makeQualityBuyFilter}=await import('@/lib/fish/qualityFilters');
  const {INDICATOR_ENTRY_VETO_VERSION}=await import('@/lib/fish/qualityAdditionVeto');
  const {FISH_CAPTURE_BLACKLIST_KEY}=await import('@/lib/fish/captureBlacklist');
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'plan-zero'}}));
  const {label,metric,snapshot}=makeQualityBuyFilter('adx-v1:ADX','<',30,true,BUILTIN_FEATURES);
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,JSON.stringify([{kind:'indicator',enabled:true,indicator:{version:INDICATOR_ENTRY_VETO_VERSION,label,metric,snapshot,direction:'<=',threshold:30}}]));
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_BLACKLIST_KEY,JSON.stringify(['RAVE','ORDI']));
  localStorage.setItem(getUserPrefix()+FISH_WICK_SETTINGS_KEY,JSON.stringify({enabled:true,hours:48,atrMultiple:3}));
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  const open=async()=>{
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
    fireEvent.click(screen.getByText('分路剃刀',{selector:'summary'}));
    return screen.findByText('＋ 新建方案');
  };
  try{
    const v=render(panel());
    await open();
    fireEvent.click(screen.getByRole('button',{name:'＋ 方案 0 · 汇总旧版'}));
    expect(screen.queryByRole('button',{name:'＋ 方案 0 · 汇总旧版'})).toBeNull();
    expect(screen.getByLabelText('剃刀方案名称')).toHaveValue('方案 0');
    expect(screen.getByText('已勾选 0 项')).toBeInTheDocument();
    const list=screen.getByText(/^方案 0 · 任一条件命中即剔除/).closest('.razor-list') as HTMLElement;
    const boxes=within(list).getAllByRole('checkbox');
    expect(boxes.length).toBeGreaterThanOrEqual(6);
    boxes.forEach(b=>expect(b).not.toBeChecked());
    for(const name of ['短窗 CBA','联合 CBA','CTBA','市场拥挤度'])expect(within(list).queryByText(name,{selector:'.razor-label'})).toBeNull();
    for(const name of ['向下插针','币种黑名单'])expect(within(list).getAllByText(name).length).toBeGreaterThan(0);
    expect(within(list).getAllByText('成交额',{selector:'.razor-label'})).toHaveLength(3);
    expect(within(list).getByDisplayValue('RAVE ORDI')).toBeInTheDocument();
    expect(within(list).getByDisplayValue('10000000')).toBeInTheDocument();
    expect(screen.getByLabelText('算法否决 1 阈值')).toHaveValue(30);
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    await waitFor(()=>expect(readFishAccountSettings()?.razors?.plans).toHaveLength(1));
    const saved=readFishAccountSettings()!.razors!.plans[0];
    expect(saved.name).toBe('方案 0');
    expect(saved.gates!.map(g=>g.kind)).toEqual(['short','joint','ctba','crowd','turnover','turnover','turnover','wick','blacklist']);
    expect(saved.gates!.every(g=>!g.enabled)).toBe(true);
    expect(saved.gates![7]).toMatchObject({kind:'wick',window:48,limit:{mode:'>',lower:3}});
    expect(saved.rules).toMatchObject([{enabled:false,indicator:{threshold:30}}]);
    v.unmount();render(panel());await open();
    expect(screen.queryByRole('button',{name:'＋ 方案 0 · 汇总旧版'})).toBeNull();
    expect(screen.getByText('已勾选 0 项')).toBeInTheDocument();
  }finally{push.mockRestore();}
});

// 【用户要求】2026-12-18「我需要的是三卡同时满足」
it('先后补齐（原同时满足）：缺省补齐间隔 6 小时；账号存 and + intersection 给旧页面，并存角色；本页重开仍是先后补齐',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'simultaneous-user'}}));
 localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
 const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
 try{
  const view=render(panel());
  const mode=()=>screen.getByRole('radiogroup',{name:'嗅探 1 号 合并方式'});
  fireEvent.click(within(mode()).getByRole('radio',{name:'先后补齐'}));
  expect(within(mode()).getByRole('radio',{name:'先后补齐'})).toBeChecked();
  expect(within(mode()).getByRole('radio',{name:'交集'})).not.toBeChecked();
  expect(screen.getByLabelText('嗅探 1 号 补齐间隔小时')).toHaveValue(6);
  fireEvent.change(screen.getByLabelText('嗅探 1 号 补齐间隔小时'),{target:{value:'8'}});
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.intersection).toBe('simultaneous-v1'));
  expect(readFishAccountSettings()?.combination).toBe('and');
  expect(readFishAccountSettings()?.roles).toMatchObject([{name:'嗅探 1 号',combination:'all',windowHours:8}]);
  await waitFor(()=>expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
  view.unmount();render(panel());
  expect(within(mode()).getByRole('radio',{name:'先后补齐'})).toBeChecked();
  startCapture();
  await vi.waitFor(()=>expect(start).toHaveBeenCalled());
  const enabled=readFishAccountSettings()!.cards.filter(c=>c.enabled).length;
  expect(start.mock.calls.at(-1)![0].combination).toEqual({roles:[{name:'嗅探 1 号',mode:'all',members:[...Array(enabled).keys()],windowHours:8}]});
 }finally{push.mockRestore();}
});

it('按行收起低频参数，捕捞期间可展开查看且不可编辑',()=>{
  const view=render(panel());
  fireEvent.click(screen.getByRole('button',{name:'+ 嗅探角色'}));
  const eye=(name:string)=>screen.getByRole('button',{name:name+' 详细参数'});
  const period=screen.getByLabelText('捕捞算法 K 线周期');
  const role=screen.getAllByLabelText('移到嗅探角色')[0];
  const razor=screen.getByLabelText('绑定剃刀 嗅探 1 号');
  expect(period).not.toBeVisible();
  expect(role).not.toBeVisible();
  expect(razor).not.toBeVisible();
  expect(screen.getByLabelText('捕捞阈值')).toBeVisible();
  fireEvent.click(eye('算法 1'));
  expect(period).toBeVisible();
  expect(role).toBeVisible();
  expect(screen.getByLabelText('算法 2 K 线周期')).not.toBeVisible();
  fireEvent.change(period,{target:{value:'15m'}});
  fireEvent.click(eye('算法 1'));
  expect(period).not.toBeVisible();
  fireEvent.click(eye('嗅探 1 号'));
  expect(razor).toBeVisible();
  expect(screen.getByLabelText('绑定剃刀 嗅探 2 号')).not.toBeVisible();
  view.rerender(panel({progress:initialFishProgress()}));
  fireEvent.click(eye('算法 1'));
  expect(period).toBeVisible();
  expect(period).toHaveValue('15m');
  expect(period).toBeDisabled();
  expect(role).toBeDisabled();
});
it('按角色追加算法：空角色、非末角色、保存恢复及捕捞锁', async()=>{
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'role-add-user'}}));
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  try {
    const view=render(panel());
    const group=(n:number)=>within(screen.getByTestId('fish-sniff-role-'+n));
    const add=(n:number)=>group(n).getByRole('button',{name:'为嗅探 '+n+' 号增加算法'});
    fireEvent.click(screen.getByRole('button',{name:'+ 嗅探角色'}));
    fireEvent.click(add(2));
    fireEvent.click(add(1));
    expect(group(2).getByLabelText('算法 5 阈值')).toBeInTheDocument();
    expect(group(1).getByLabelText('算法 6 阈值')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    await waitFor(()=>expect(readFishAccountSettings()?.cards).toHaveLength(6));
    const saved=readFishAccountSettings()!;
    expect(saved.cards.slice(-2).map(c=>c.role)).toEqual([saved.roles![1].id,saved.roles![0].id]);
    expect(new Set(saved.cards.map(c=>c.id)).size).toBe(6);
    await waitFor(()=>expect(add(1)).toBeEnabled());
    view.unmount();
    const reopened=render(panel());
    expect(group(2).getByLabelText('算法 5 阈值')).toBeInTheDocument();
    expect(group(1).getByLabelText('算法 6 阈值')).toBeInTheDocument();
    reopened.rerender(panel({progress:initialFishProgress()}));
    expect(add(1)).toBeDisabled();
    expect(add(2)).toBeDisabled();
  } finally { push.mockRestore(); }
});

// 【用户要求】2026-12-18 嗅探角色：新建嗅探 2 号，把卡移过去，各角色自选合并方式；开始捕捞按角色组合并，保存后重开仍在
it('嗅探角色：新建嗅探 2 号、移卡、各自合并方式；开始捕捞按角色组；旧页面读到交集',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'roles-user'}}));
 localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
 const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
 try{
  const view=render(panel());
  expect(screen.queryAllByLabelText('移到嗅探角色')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'+ 嗅探角色'}));
  fireEvent.click(screen.getByRole('button',{name:'算法 2 详细参数'}));
  const selects=screen.getAllByLabelText('移到嗅探角色') as HTMLSelectElement[];
  const role2=within(selects[1]).getByRole('option',{name:'嗅探 2 号'}) as HTMLOptionElement;
  fireEvent.change(selects[1],{target:{value:role2.value}});
  expect(within(screen.getByTestId('fish-sniff-role-2')).getAllByRole('group').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.roles).toHaveLength(2));
  expect(readFishAccountSettings()?.combination).toBe('and');
  expect(readFishAccountSettings()!.cards[1].role).toBe(role2.value);
  await waitFor(()=>expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
  view.unmount();render(panel());
  expect(screen.getByTestId('fish-sniff-role-2')).toBeInTheDocument();
  startCapture();
  await vi.waitFor(()=>expect(start).toHaveBeenCalled());
  const c=start.mock.calls.at(-1)![0].combination;
  expect(c.roles.map((r:any)=>r.name)).toEqual(['嗅探 1 号','嗅探 2 号']);
  expect(c.roles[1].members).toEqual([1]);
  expect(c.roles[0].members).not.toContain(1);
 }finally{push.mockRestore();}
});

it('已有方案 0 时补入旧版：算法条件里后加的插针各项补进方案 0，不勾选，已有项和勾选不动，不重复',async()=>{
  const {BUILTIN_FEATURES}=await import('@/lib/deepDig/features');
  const {makeQualityBuyFilter}=await import('@/lib/fish/qualityFilters');
  const {INDICATOR_ENTRY_VETO_VERSION}=await import('@/lib/fish/qualityAdditionVeto');
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'plan-zero-merge'}}));
  const {label,metric,snapshot}=makeQualityBuyFilter('adx-v1:ADX','<',30,true,BUILTIN_FEATURES);
  localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,JSON.stringify([{kind:'indicator',enabled:true,indicator:{version:INDICATOR_ENTRY_VETO_VERSION,label,metric,snapshot,direction:'<=',threshold:30}}]));
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  try{
    render(panel());
    fireEvent.click(screen.getByRole('button',{name:'奥卡姆剃刀'}));
    fireEvent.click(screen.getByText('分路剃刀',{selector:'summary'}));
    fireEvent.click(await screen.findByRole('button',{name:'＋ 方案 0 · 汇总旧版'}));
    const list=()=>screen.getByText(/^方案 0 · 任一条件命中即剔除/).closest('.razor-list') as HTMLElement;
    const before=within(list()).getAllByRole('checkbox').length;
    fireEvent.click(within(list()).getAllByRole('checkbox')[0]);
    expect(screen.getByText('已勾选 1 项')).toBeInTheDocument();
    fireEvent.click(screen.getByText('算法条件',{selector:'summary'}));
    fireEvent.click(await screen.findByRole('button',{name:'套用 B 数值'}));
    fireEvent.click(screen.getByRole('button',{name:'＋ 补入旧版到方案 0'}));
    expect(screen.getByRole('status')).toHaveTextContent(/已补入 [1-9]\d* 项/);
    const after=within(list()).getAllByRole('checkbox');
    expect(after.length).toBeGreaterThan(before);
    expect(screen.getByText('已勾选 1 项')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'＋ 补入旧版到方案 0'}));
    expect(screen.getByRole('status')).toHaveTextContent('方案 0 已包含旧版全部条目');
    expect(within(list()).getAllByRole('checkbox')).toHaveLength(after.length);
    fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
    await waitFor(()=>expect(readFishAccountSettings()?.razors?.plans).toHaveLength(1));
    const saved=readFishAccountSettings()!.razors!.plans[0];
    expect(saved.rules.filter(r=>r.enabled)).toHaveLength(0);
    expect(saved.rules.length).toBeGreaterThan(1);
  }finally{push.mockRestore();}
});

it('指定顺序可调换前两步，重新打开后手动与自动捕捞使用相同次序，切回旧模式保留间隔',async()=>{
 localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'ordered-user'}}));
 localStorage.setItem(getUserPrefix()+FISH_CAPTURE_EXCLUSIONS_KEY,'[]');
 const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
 try{
  const view=render(panel());
  const ordered=()=>screen.getByRole('radio',{name:'按指定顺序先后补齐'});
  const original=features();
  fireEvent.click(ordered());
  expect(screen.getByLabelText('嗅探 1 号 补齐间隔小时')).toHaveValue(6);
  fireEvent.click(screen.getByLabelText('上移第 2 步'));
  const swapped=[original[1],original[0],...original.slice(2)];
  expect(features()).toEqual(swapped);
  fireEvent.change(screen.getByLabelText('嗅探 1 号 补齐间隔小时'),{target:{value:'3'}});
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.roles?.[0].combination).toBe('ordered'));
  await waitFor(()=>expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
  view.unmount();render(panel());
  expect(ordered()).toBeChecked();
  expect(features()).toEqual(swapped);
  const account=readFishAccountSettings()!;
  const scan=buildFishScanSettings({...account,defs:defs.list,time:''}).settings!;
  expect(scan.combination).toMatchObject({roles:[{mode:'ordered',windowHours:3}]});
  startCapture();
  await waitFor(()=>expect(start).toHaveBeenCalled());
  openCaptureDialog();
  expect(start.mock.calls.at(-1)![0].combination).toEqual(scan.combination);
  expect(start.mock.calls.at(-1)![0].algorithms.map(a=>a.feature.id)).toEqual(scan.algorithms!.map(a=>a.feature.id));
  fireEvent.click(screen.getByRole('radio',{name:'先后补齐'}));
  expect(screen.queryByLabelText('上移第 2 步')).toBeNull();
  expect(screen.getByLabelText('嗅探 1 号 补齐间隔小时')).toHaveValue(3);
 }finally{push.mockRestore();}
});


it('趋势证据+ 按角色独立组合，保存恢复不动主算法，捕捞中只读', async()=>{
  const opened=render(panel());
  const channels=()=>within(screen.getByRole('group',{name:'递进捕捞设置通道'}));
  const tab=(name:string)=>fireEvent.click(channels().getByRole('button',{name}));
  expect(channels().getAllByRole('button').map(b=>b.textContent)).toEqual(['趋势指南针','趋势证据+','奥卡姆剃刀','其他']);
  fireEvent.click(screen.getByRole('button',{name:'+ 嗅探角色'}));
  fireEvent.click(screen.getByRole('button',{name:'为嗅探 2 号增加算法'}));
  const original=features();
  tab('趋势证据+');
  const role=(n:number)=>within(screen.getByRole('group',{name:'嗅探 '+n+' 号 趋势证据'}));
  const add=(n:number)=>role(n).getByRole('button',{name:'为嗅探 '+n+' 号增加证据'});
  const limit=()=>role(1).getByLabelText('嗅探 1 号 证据最少满足项数');
  const first=(field:string)=>role(1).getByLabelText('嗅探 1 号 证据 1 '+field);
  for(const i of [1,2,3]){
    fireEvent.click(add(1));
    const name='嗅探 1 号 证据 '+i+' ';
    if(i>1)fireEvent.change(role(1).getByLabelText(name+'统计量'),{target:{value:i===2?'avg_state':'avg_state_2'}});
    fireEvent.change(role(1).getByLabelText(name+'阈值'),{target:{value:'0.'+(4+i)}});
  }
  fireEvent.click(add(2));
  fireEvent.change(role(2).getByLabelText('嗅探 2 号 证据 1 阈值'),{target:{value:'0.8'}});
  fireEvent.click(role(1).getByRole('radio',{name:'满足任意 N 项'}));
  fireEvent.change(limit(),{target:{value:'2'}});
  fireEvent.click(role(2).getByRole('radio',{name:'交集'}));
  expect(role(1).getByRole('radio',{name:'满足任意 N 项'})).toBeChecked();
  expect(first('统计量')).toHaveValue('state');
  expect(first('K 线周期')).not.toBeVisible();
  fireEvent.click(first('详细参数'));
  fireEvent.change(first('K 线周期'),{target:{value:'15m'}});
  tab('趋势指南针');
  expect(features()).toEqual(original);
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.roles?.[0].evidence?.minimum).toBe(2));
  const saved=readFishAccountSettings()!;
  expect(saved.cards.map(c=>c.featureId)).toEqual(original);
  expect(saved.roles![0].evidence?.cards.map(c=>c.pref.threshold)).toEqual(['0.5','0.6','0.7']);
  expect(saved.roles![0].evidence?.cards.map(c=>c.pref.statistic)).toEqual(['state','avg_state','avg_state_2']);
  expect(saved.roles![1].evidence).toMatchObject({mode:'and',cards:[{enabled:true,pref:{threshold:'0.8'}}]});
  opened.unmount();
  const restored=render(panel());
  tab('趋势证据+');
  expect(limit()).toHaveValue('2');
  expect(first('阈值')).toHaveValue(0.5);
  expect(first('K 线周期')).toHaveValue('15m');
  restored.rerender(panel({progress:initialFishProgress()}));
  fireEvent.click(first('详细参数'));
  expect(first('K 线周期')).toBeVisible();
  expect(first('阈值')).toBeDisabled();
  expect(limit()).toBeDisabled();
  expect(add(2)).toBeDisabled();
  expect(role(2).getByRole('radio',{name:'并集'})).toBeDisabled();
},30000);

it('趋势证据+ 删空后恢复无证据角色，停用全部时不参与计数', async()=>{
  render(panel());
  fireEvent.click(screen.getByRole('button',{name:'趋势证据+'}));
  fireEvent.click(screen.getByRole('button',{name:'为嗅探 1 号增加证据'}));
  fireEvent.click(screen.getByLabelText('启用嗅探 1 号 证据 1'));
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.roles?.[0].evidence?.cards[0].enabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'嗅探 1 号 证据 1 的更多操作'}));
  fireEvent.click(screen.getByRole('button',{name:'删除嗅探 1 号 证据 1'}));
  fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
  await waitFor(()=>expect(readFishAccountSettings()?.roles?.[0]).not.toHaveProperty('evidence'));
});


it('趋势证据+ 门槛为空自动定位，减少到不足 N 不降低要求，删除角色清除其证据', async()=>{
  render(panel());
  const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  const run=()=>screen.getByRole('button',{name:'开始捕捞',hidden:true});
  const set=(name:string,value:string)=>fireEvent.change(screen.getByLabelText('嗅探 2 号 证据 '+name),{target:{value}});
  click('+ 嗅探角色');
  click('为嗅探 2 号增加算法');
  click('趋势证据+');
  click('为嗅探 2 号增加证据');
  click('趋势指南针');
  expect(run()).toBeDisabled();
  click('保存设置');
  expect(screen.getByRole('button',{name:'趋势证据+',pressed:true})).toBeVisible();
  set('1 阈值','0.44');
  click('为嗅探 2 号增加证据');
  set('2 特征值','bss');
  set('2 阈值','0.16');
  expect(run()).toBeEnabled();
  fireEvent.click(screen.getByRole('radio',{name:'满足任意 N 项'}));
  const minimum=screen.getByLabelText('嗅探 2 号 证据最少满足项数');
  fireEvent.change(minimum,{target:{value:'2'}});
  const first=screen.getByLabelText('启用嗅探 2 号 证据 1');
  fireEvent.click(first);
  expect(minimum).toHaveValue('2');
  expect(run()).toBeDisabled();
  fireEvent.click(first);
  expect(run()).toBeEnabled();
  startCapture();
  await waitFor(()=>expect(start).toHaveBeenCalledOnce());
  const settings=start.mock.calls[0][0].algorithms;
  expect(settings).toHaveLength(5);
  expect(settings[0].algorithm.trendEvidence).toBeUndefined();
  expect(settings[4].algorithm.trendEvidence).toMatchObject({mode:'at-least',required:2,algorithms:[{feature:{id:'state'}},{feature:{id:'bss'}}]});
  openCaptureDialog();
  click('删除 嗅探 2 号');
  click('趋势证据+');
  expect(screen.queryByLabelText('启用嗅探 2 号 证据 1')).toBeNull();
  startCapture();
  await waitFor(()=>expect(start).toHaveBeenCalledTimes(2));
  for(const entry of start.mock.calls[1][0].algorithms)expect(entry.algorithm.trendEvidence).toBeUndefined();
},30000);

it('递进捕捞可直接选两种 DBL-5 出现事件，无需输入价格或切换周期',async()=>{
  render(panel());
  const select=screen.getByLabelText<HTMLSelectElement>('捕捞算法',{selector:'select'});
  for(const label of ['DBL-5支撑线','DBL-5急拉线']){
    const option=Array.from(select.options).find(o=>o.label===label)!;
    expect(option).toBeEnabled();
    fireEvent.change(select,{target:{value:option.value}});
    expect(screen.getByText('5m 收盘 · 新线出现')).toBeVisible();
    expect(screen.queryByLabelText('捕捞下限')).toBeNull();
  }
  startCapture();
  await waitFor(()=>expect(start.mock.calls[0]?.[0].algorithms[0]).toMatchObject({
    feature:{short:'DBL-5急拉线',interval:'5m'},algorithm:{direction:'>',threshold:0}
  }));
});

it('本轮详情分开显示实际扫描续时与行情覆盖时间',()=>{
  const scanAt=Date.UTC(2026,11,19,2,4);
  sessionStorage.removeItem('veil.fish.open');
  render(panel({progress:{...initialFishProgress(),anchorMs:scanAt-240000,lookbackHours:2/60,status:'complete',
    continuity:{scanAt,renewed:['binance|crypto|AAAUSDT']}}}));
  fireEvent.click(screen.getByText('本轮详情',{selector:'summary'}));
  expect(screen.getByTitle('AAAUSDT')).toHaveTextContent('本轮扫描 10:04:00 · 续时 1 个');
  expect(screen.getByTestId('fish-scan-window')).toHaveTextContent('10:00:00');
});

it('指定顺序只启用一个算法也显示第 1 步，未参与的可按指定位置启用，捕捞中只读',()=>{
 const view=render(panel({defaultAlgorithms:FISH_DEFAULT_ALGORITHMS.slice(0,2)}));
 const step=(n:number)=>screen.getByLabelText('算法 '+n+' 补齐步骤');
 const flag=(n:number)=>screen.getByLabelText('启用算法 '+n,{selector:'input'});
 const original=features();
 fireEvent.click(flag(2));
 fireEvent.click(screen.getByRole('radio',{name:'按指定顺序先后补齐'}));
 expect(step(1)).toHaveDisplayValue('第 1 步');
 expect(step(2)).toHaveDisplayValue('未参与');
 expect(screen.getByLabelText('嗅探 1 号 补齐间隔小时')).toBeVisible();
 view.rerender(panel({defaultAlgorithms:FISH_DEFAULT_ALGORITHMS.slice(0,2),progress:initialFishProgress()}));
 expect(step(1)).toBeVisible();
 expect(step(2)).toBeDisabled();
 expect(screen.getByText(/本轮捕捞结束后可调整步骤/)).toBeVisible();
 view.rerender(panel({defaultAlgorithms:FISH_DEFAULT_ALGORITHMS.slice(0,2)}));
 fireEvent.change(step(2),{target:{value:'1'}});
 expect(features()).toEqual([...original].reverse());
 expect(flag(1)).toBeChecked();
 expect(flag(2)).toBeChecked();
 expect(step(2)).toHaveDisplayValue('第 2 步');
 fireEvent.click(flag(1));
 expect(step(2)).toHaveDisplayValue('第 1 步');
 expect(step(1)).toHaveDisplayValue('未参与');
});
it('直接选择第几步只移动同一角色的启用卡，跳过未勾选卡且其余步骤相对顺序不变',()=>{
 render(panel());
 const original=features();
 fireEvent.click(screen.getByLabelText('启用算法 2',{selector:'input'}));
 fireEvent.click(screen.getByRole('radio',{name:'按指定顺序先后补齐'}));
 fireEvent.change(screen.getByLabelText('算法 4 补齐步骤'),{target:{value:'1'}});
 expect(features()).toEqual([original[3],original[1],original[0],original[2]]);
 expect(screen.getByLabelText('算法 2 补齐步骤')).toHaveDisplayValue('未参与');
 expect(screen.getByLabelText('算法 4 补齐步骤')).toHaveDisplayValue('第 3 步');
});

it('指定步骤移动同一特征的不同统计量时，保留另一角色、冻结公式和首卡位置，保存后按实际顺序运行',async()=>{
 const role='sniff-1',other='sniff-2';
 const cards=[
  {id:'first',featureId:'cbi2',role,enabled:true,frozen:freezeCaptureDefinition(defs.list.find(d=>d.id==='cbi2')!),pref:{statistic:'avg_CBI2_2',direction:'>',threshold:'0.1',constraints:[]}},
  {id:'other',featureId:'cba',role:other,enabled:true,pref:{statistic:'avg_CBA',direction:'>',threshold:'7',constraints:[]}},
  {id:'third',featureId:'cbi2',role,enabled:false,pref:{statistic:'avg_CBI2',direction:'>',threshold:'0.2',constraints:[]}},
 ];
 const account={version:1,cards,roles:[{id:role,name:'嗅探 1 号',combination:'ordered',windowHours:4},{id:other,name:'嗅探 2 号',combination:'and'}],
  combination:'and',lookbackHours:1,downwardWick:{enabled:false,hours:48,atrMultiple:3},selection:{exchanges:['binance'],includeDuplicates:false}};
 localStorage.setItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY,JSON.stringify(account));
 const view=render(panel());
 expect(screen.queryByLabelText('算法 2 补齐步骤')).toBeNull();
 fireEvent.change(screen.getByLabelText('算法 3 补齐步骤'),{target:{value:'1'}});
 fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'保存设置'})).toBeEnabled());
 expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_CBI2');
 expect(readFishAccountSettings()?.cards[0].pref.statistic).toBe('avg_CBI2');
 const saved=readFishAccountSettings()!;
 expect(saved.cards.map(c=>c.id)).toEqual(['first','other','third']);
 expect(saved.cards[1]).toMatchObject(cards[1]);
 expect(saved.cards[2]).toMatchObject({...cards[0],id:'third'});
 expect(saved.cards[0].enabled).toBe(true);
 view.unmount();render(panel());
 expect(screen.getByLabelText('算法 3 补齐步骤')).toHaveDisplayValue('第 2 步');
 const scan=buildFishScanSettings({...saved,defs:defs.list,time:''}).settings!;
 expect(scan.combination).toMatchObject({roles:[{mode:'ordered',members:[0,2],windowHours:4},{mode:'and',members:[1]}]});
 expect(scan.algorithms!.map(a=>a.algorithm.statistic)).toEqual(['avg_CBI2','avg_CBA','avg_CBI2_2']);
});

it('指南针单点从趋势起源切换后只保存一个阈值，重开、批量和启动保持方向',async()=>{
 const view=render(panel());
 const change=(field:string,value:string)=>fireEvent.change(screen.getByLabelText('捕捞'+field),{target:{value}});
 change('方向','origin-up');
 change('终点','10');
 expect(within(screen.getByLabelText('捕捞方向')).getByText('单点上穿')).toBeTruthy();
 change('方向','point-up');
 expect(screen.getByLabelText('捕捞阈值')).toHaveValue(10);
 expect(screen.queryByLabelText('捕捞起点')).toBeNull();
 change('方向','point-down');
 change('阈值','-2.5');
 fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
 const crossing={version:'fish-point-crossing-v1'};
 await waitFor(()=>expect(readFishAccountSettings()?.cards[0].pref.crossing).toEqual(crossing));
 expect(localStorage.getItem(getUserPrefix()+'fish-account-settings.v19')).toBeTruthy();
 view.unmount();render(panel());
 expect(screen.getByLabelText('捕捞方向')).toHaveValue('point-down');
 expect(screen.getByLabelText('捕捞阈值')).toHaveValue(-2.5);
 const selection=readFishAccountSettings()!.selection;
 saveMiningSettings(copyCaptureToMining(initialMiningSettings(newMiningState(),selection),selection));
 expect(localStorage.getItem(getUserPrefix()+'fish-mining-settings.v11')).toBeTruthy();
 expect(miningCards(readMiningSettings()!.rules)[0].pref).toMatchObject({crossing,direction:'<',threshold:'-2.5'});
 startCapture();
 await waitFor(()=>expect(start).toHaveBeenCalled());
 expect(start.mock.calls[0][0].algorithms[0].algorithm).toMatchObject({crossing,direction:'<',threshold:-2.5});
});

it('持续时间从指南针保存重开、复制到批量、发起捕捞均保留小时和方向',async()=>{
 const view=render(panel());
 const change=(name:string,value:string)=>fireEvent.change(screen.getByLabelText('捕捞'+name),{target:{value}});
 change('方向','duration-down');change('阈值','0');change('持续时间','1.5');
 fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
 const crossing={version:'fish-duration-v1',hours:'1.5'};
 await waitFor(()=>expect(readFishAccountSettings()?.cards[0].pref.crossing).toEqual(crossing));
 expect(localStorage.getItem(getUserPrefix()+'fish-account-settings.v20')).toBeTruthy();
 view.unmount();render(panel());
 expect(screen.getByLabelText('捕捞方向')).toHaveValue('duration-down');
 expect(screen.getByLabelText('捕捞持续时间')).toHaveValue(1.5);
 const selection=readFishAccountSettings()!.selection;
 saveMiningSettings(copyCaptureToMining(initialMiningSettings(newMiningState(),selection),selection));
 expect(localStorage.getItem(getUserPrefix()+'fish-mining-settings.v12')).toBeTruthy();
 expect(miningCards(readMiningSettings()!.rules)[0].pref).toMatchObject({crossing,direction:'<',threshold:'0'});
 startCapture();
 await waitFor(()=>expect(start).toHaveBeenCalled());
 expect(start.mock.calls[0][0].algorithms[0].algorithm).toMatchObject({crossing:{...crossing,hours:1.5},direction:'<',threshold:0});
});

it('可调涨幅保存重开并复制到批量捕捞',async()=>{
 const view=render(panel());
 const select=screen.getByLabelText('捕捞算法',{selector:'select'}) as HTMLSelectElement;
 const opt=Array.from(select.options).find(o=>o.label.includes('24小时涨幅'));
 expect(opt).toBeDefined();
 fireEvent.change(select,{target:{value:opt!.value}});
 const hours=()=>screen.getByLabelText('捕捞算法 涨幅周期（小时）');
 expect(hours()).toBeVisible();
 fireEvent.change(hours(),{target:{value:'6'}});
 expect(select.selectedOptions[0].label).toContain('6小时涨幅');
 fireEvent.change(screen.getByLabelText('捕捞阈值'),{target:{value:'5'}});
 fireEvent.click(screen.getByRole('button',{name:'保存设置'}));
 await waitFor(()=>expect(readFishAccountSettings()?.cards[0].pref.time?.avgh).toBe('6'));
 view.unmount();render(panel());
 expect(hours()).toHaveValue(6);
 const selection=readFishAccountSettings()!.selection;
 saveMiningSettings(copyCaptureToMining(initialMiningSettings(newMiningState(),selection),selection));
 expect(miningCards(readMiningSettings()!.rules)[0].pref.time?.avgh).toBe('6');
 startCapture();
 await waitFor(()=>expect(start).toHaveBeenCalled());
 expect(start.mock.calls[0][0].algorithms[0].feature.avgHours).toBe(6);
});
