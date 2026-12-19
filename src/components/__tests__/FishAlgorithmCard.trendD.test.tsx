import { startCapture } from './captureDialog';
import {FishPanel, FISH_DEFAULT_ALGORITHMS} from '../FishPanel';
import * as sync from '@/lib/simStateSync';
import {getUserPrefix} from '@/lib/userStoragePrefix';
import {FISH_ACCOUNT_SETTINGS_KEY, FISH_CAPTURE_TEMPLATES_KEY} from '@/lib/fish/accountSettings';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FishAlgorithmCard, type FishCard } from '../FishAlgorithmCard';
import { freezeCaptureDefinition } from '@/lib/fish/captureDefinition';
import { ADX_DEF } from '@/lib/deepDig/features';

const definition = {...ADX_DEF, id:'d-trend-14-81-63-vr078-v1',short:'收益D',builtin:false,chartCore:'SCORE',formula:`SCORE = signed_adx(H, L, C, 14, 10)
Y = signed_adx(H, L, C, 14, 5)
FONE = ln(C / prev(C, 1))
FTHREE = ln(C / prev(C, 3))
SONE = sd(FONE, 3)
STHREE = sd(FTHREE, 2.8333333333333335)
VR = if(SONE > 0, STHREE * STHREE * 33 * 36 / (34 * 3 * SONE * SONE * 35), 0)
SIGNAL = if(SCORE > 81 and prev(SCORE, 1) <= 81 and Y >= 63 and VR >= 0.78, 1, 0)
SCORE = SCORE
avg_SCORE = avg(SCORE, 24)
_chart_m6 = avg(SCORE, 6)
avg_SCORE_2 = (4 * _chart_m6 + 3 * ago(_chart_m6, 6) + 2 * ago(_chart_m6, 12) + ago(_chart_m6, 18)) / 10`};
const card: FishCard = {id:'first',featureId:definition.id,enabled:true,pref:{statistic:'SIGNAL',direction:'>',threshold:'0.5',constraints:[]}};
const modified = {...definition,formula:definition.formula.replace('33 * 36','33 * 35')};
const change=vi.fn();
const panel=(c:FishCard,def=definition)=><FishAlgorithmCard card={c} defs={[def]} locked={false} index={1} onChange={change} onDelete={vi.fn()}/>;
const details=()=>screen.queryByRole('region',{name:'收益D 内部条件'});

it('shows the three AND conditions and the separate live SIGNAL threshold without editing the card',()=>{
  const frozen=freezeCaptureDefinition(definition);
  const current={...card,frozen};
  const original=JSON.stringify(current);
  const view=render(panel(current,modified));
  expect(details()).toBeVisible();
  expect(details()).toHaveTextContent('三项同时满足时 SIGNAL = 1，否则为 0');
  expect(details()).toHaveTextContent('外层门槛 SIGNAL > 0.5');
  expect(details()).toHaveTextContent('上一根 ≤ 81，本根 > 81');
  expect(screen.getByLabelText('收益D 权重5下限')).toHaveValue('63');
  expect(screen.getByLabelText('收益D VR下限')).toHaveValue('0.78');
  view.rerender(panel({...card,pref:{...card.pref,direction:'<',threshold:'0.8'}}));
  expect(details()).toHaveTextContent('外层门槛 SIGNAL < 0.8');
  view.rerender(panel({...card,pref:{...card.pref,threshold:'[0.1,0.9]'}}));
  expect(details()).toHaveTextContent('SIGNAL [0.1, 0.9]');
  expect(change).not.toHaveBeenCalled();
  expect(JSON.stringify(current)).toBe(original);
  view.unmount();
});

it('does not label another formula, invalid freeze, selected score, or changed time frame as D',()=>{
  const view=render(panel(card,modified));
  expect(details()).toBeNull();
  view.rerender(panel({...card,frozen:freezeCaptureDefinition(modified)}));
  expect(details()).toBeNull();
  view.rerender(panel({...card,frozen:{...freezeCaptureDefinition(definition),fingerprint:'invalid'}}));
  expect(details()).toBeNull();
  view.rerender(panel({...card,pref:{...card.pref,statistic:'SCORE'}}));
  expect(details()).toBeNull();
  view.rerender(panel({...card,pref:{...card.pref,time:{interval:'1h'}}}));
  expect(details()).toBeNull();
  view.rerender(panel(card,{...definition,formula:definition.formula.replace('Y >= 63','Y >= 65')}));
  expect(details()).toBeNull();
  view.unmount();
});

it('edits a separate executable snapshot, preserves both crossing comparisons and survives JSON reload',()=>{
  const old={...card,frozen:freezeCaptureDefinition(definition)};
  const before=JSON.stringify(old);
  let current: FishCard=old;
  const view=render(panel(current));
  for (const [label,value] of [['突破阈值','80'],['权重5下限','62.5'],['VR下限','0.81']]) {
    fireEvent.change(screen.getByLabelText('收益D '+label),{target:{value}});
    current=JSON.parse(JSON.stringify(change.mock.calls.at(-1)![0]));
    view.rerender(panel(current));
    expect(screen.getByLabelText('收益D '+label)).toHaveValue(value);
  }
  expect(current.frozen!.definition.formula).toContain('SCORE > 80 and prev(SCORE, 1) <= 80 and Y >= 62.5 and VR >= 0.81');
  expect(current.pref).toEqual(old.pref);
  expect(current.frozen!.fingerprint).not.toBe(old.frozen.fingerprint);
  expect(JSON.stringify(old)).toBe(before);
  view.rerender(<FishAlgorithmCard card={old} defs={[]} locked index={1} onChange={change} onDelete={vi.fn()}/>);
  expect(screen.getByLabelText('收益D 突破阈值')).toHaveValue('81');
  expect(screen.getByLabelText('收益D 突破阈值')).toBeDisabled();
  view.unmount();
});

it('saves and reloads independent thresholds in FishPanel and starts the edited formula',async()=>{
  localStorage.clear();
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'compass-adx'}}));
  sessionStorage.setItem('veil.fish.open', JSON.stringify({settings:true}));
  const frozen=freezeCaptureDefinition(definition);
  const profile={version:1,cards:[{id:'first',featureId:definition.id,enabled:true,frozen,pref:{statistic:'SIGNAL',direction:'>',threshold:'0.5',constraints:[]}}],
    combination:'or',lookbackHours:1,downwardWick:{enabled:true,hours:48,atrMultiple:3},selection:{exchanges:['binance'],includeDuplicates:false}};
  localStorage.setItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY,JSON.stringify(profile));
  const queue=vi.spyOn(sync,'queueSimStatePush').mockImplementation(()=>{});
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  const start=vi.fn();
  const panel=<FishPanel defaultAlgorithms={FISH_DEFAULT_ALGORITHMS} signals={[]} progress={null} inputs={{time:'',threshold:''}} onInputsChange={()=>{}} selection={{exchanges:['binance'],includeDuplicates:false}} onSelectionChange={()=>{}} onStart={start} onCancel={()=>{}} onJump={()=>{}} onDelete={()=>{}} onRate={()=>{}} jumpingSignalId={null} tradedDayIndex={new Set()} campaignDayIndex={new Set()}/>;
  const change=(field:string|RegExp,value:string)=>fireEvent.change(screen.getByLabelText(field),{target:{value}});
  try {
    const view=render(panel);
    change('收益D 突破阈值','79');
    change('收益D 权重5下限','65');
    change('收益D VR下限','0.85');
    const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
    click('捕捞模板');
    click('保存当前设置为模板');
    change('模板名称','收益D核验');
    click('保存模板');
    await waitFor(()=>expect(screen.getByRole('button',{name:'载入模板 收益D核验'})).toBeEnabled());
    const key=getUserPrefix()+FISH_CAPTURE_TEMPLATES_KEY;
    const raw=localStorage.getItem(key)!;
    const card=JSON.parse(raw)[0].settings.cards[0];
    expect(card.frozen.definition.formula).toContain('SCORE > 79 and prev(SCORE, 1) <= 79 and Y >= 65 and VR >= 0.85');
    view.unmount();
    render(panel);
    click('捕捞模板');
    click('载入模板 收益D核验');
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'捕捞模板'})).toBeNull());
    expect(screen.getByLabelText('收益D VR下限')).toHaveValue('0.85');
    startCapture();
    await waitFor(()=>expect(start).toHaveBeenCalled());
    expect(start.mock.calls[0][0].algorithms[0].feature.formula).toBe(card.frozen.definition.formula);
  } finally {push.mockRestore();queue.mockRestore();localStorage.clear();sessionStorage.clear();}
},30000);

it('switches D trigger modes explicitly and keeps every configured threshold on reload',()=>{
  const old={...card,frozen:freezeCaptureDefinition(definition)};
  const view=render(panel(old));
  fireEvent.click(screen.getByRole('button',{name:'逐根复查'}));
  const read=():FishCard=>JSON.parse(JSON.stringify(change.mock.calls.at(-1)![0]));
  const next=read();
  view.rerender(panel(next));
  expect(screen.getByRole('button',{name:'逐根复查'})).toHaveAttribute('aria-pressed','true');
  expect(next.frozen!.definition.formula).toContain('SCORE > 81 and Y >= 63 and VR >= 0.78');
  expect(next.frozen!.definition.formula).not.toContain('prev(SCORE');
  fireEvent.change(screen.getByLabelText('收益D 逐根阈值'),{target:{value:'82'}});
  view.rerender(panel(read()));
  fireEvent.click(screen.getByRole('button',{name:'仅新突破'}));
  expect(read().frozen!.definition.formula).toContain('SCORE > 82 and prev(SCORE, 1) <= 82 and Y >= 63 and VR >= 0.78');
  expect(old.frozen.definition.formula).toContain('prev(SCORE, 1) <= 81');
  view.unmount();
});
