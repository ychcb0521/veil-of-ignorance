import { startCapture } from './captureDialog';
import {expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {FishPanel, FISH_DEFAULT_ALGORITHMS} from '../FishPanel';
import * as sync from '@/lib/simStateSync';
import {getUserPrefix} from '@/lib/userStoragePrefix';
import {ADX_DEF, SIGNED_ADX_DEF, BSS_DEF} from '@/lib/deepDig/features';
import {FISH_ACCOUNT_SETTINGS_KEY, FISH_CAPTURE_TEMPLATES_KEY} from '@/lib/fish/accountSettings';
import {freezeCaptureDefinition} from '@/lib/fish/captureDefinition';
import {saveFishPreference} from '@/lib/fish/preferences';
import {compileFishProgram, evaluateFishProgram} from '@/lib/fish/algorithm';
import {signedAdx} from '@/lib/signedAdx';

it('selects signed ADX from a frozen compass with the account catalog and runs the reloaded template',async()=>{
  localStorage.clear();
  localStorage.setItem('sb-test-auth-token',JSON.stringify({user:{id:'compass-adx'}}));
  sessionStorage.setItem('veil.fish.open', JSON.stringify({settings:true}));
  const frozen=freezeCaptureDefinition(BSS_DEF);
  const profile={version:1,cards:[{id:'first',featureId:BSS_DEF.id,enabled:true,frozen,pref:{statistic:'结果',direction:'>',threshold:'0.75',constraints:[]}}],
    combination:'or',lookbackHours:1,downwardWick:{enabled:true,hours:48,atrMultiple:3},selection:{exchanges:['binance'],includeDuplicates:false}};
  localStorage.setItem(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY,JSON.stringify(profile));
  const id=SIGNED_ADX_DEF.id, core='ADX_SIGNED_RETURN';
  saveFishPreference(id,{statistic:'avg_'+core+'_2',direction:'>',threshold:'91',constraints:[],time:{window:'9',adxBars:'31'}});
  const queue=vi.spyOn(sync,'queueSimStatePush').mockImplementation(()=>{});
  const push=vi.spyOn(sync,'pushSimStateImmediately').mockResolvedValue(true);
  const start=vi.fn();
  const panel=<FishPanel defaultAlgorithms={FISH_DEFAULT_ALGORITHMS} signals={[]} progress={null} inputs={{time:'',threshold:''}} onInputsChange={()=>{}} selection={{exchanges:['binance'],includeDuplicates:false}} onSelectionChange={()=>{}} onStart={start} onCancel={()=>{}} onJump={()=>{}} onDelete={()=>{}} onRate={()=>{}} jumpingSignalId={null} tradedDayIndex={new Set()} campaignDayIndex={new Set()}/>;
  const change=(field:string|RegExp,value:string)=>fireEvent.change(screen.getByLabelText(field),{target:{value}});
  try {
    const view=render(panel);
    const select=screen.getByLabelText<HTMLSelectElement>('捕捞算法');
    expect(select.value).toBe('frozen');
    const group=select.querySelector('optgroup')!;
    expect(group.label).toBe('核心算法 · ADX');
    const options=Array.from(select.options).filter(o=>[ADX_DEF.id,id].includes(o.dataset.featureId!));
    expect(options.map(o=>o.label)).toEqual(['ADX','ADX·avg','ADX·avg₂','ADX-自制','ADX-自制·avg','ADX-自制·avg₂']);
    expect(options.every(o=>o.parentElement===group&&!o.disabled)).toBe(true);
    change('捕捞算法',id);
    expect(screen.getByLabelText('捕捞统计量')).toHaveValue(core);
    expect(screen.getByLabelText('捕捞阈值')).toHaveValue(null);
    expect(screen.getByLabelText(/ADX-自制 周期/)).toHaveAttribute('placeholder','14');
    expect(screen.getByLabelText(/涨跌幅权重/)).toHaveAttribute('placeholder','10');
    for(const [i,name] of [[4,'avg_'+core],[5,'avg_'+core+'_2'],[0,'ADX'],[3,core]] as const){
      change('捕捞阈值','3');
      change('捕捞算法',options[i].value);
      expect(screen.getByLabelText('捕捞统计量')).toHaveValue(name);
      expect(screen.getByLabelText('捕捞阈值')).toHaveValue(null);
    }
    change(/ADX-自制 周期/,'3');
    change(/涨跌幅权重/,'2.5');
    change('捕捞阈值','4.25');
    const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
    click('捕捞模板');
    click('保存当前设置为模板');
    change('模板名称','自制核验');
    click('保存模板');
    await waitFor(()=>expect(screen.getByRole('button',{name:'载入模板 自制核验'})).toBeEnabled());
    const key=getUserPrefix()+FISH_CAPTURE_TEMPLATES_KEY;
    const raw=localStorage.getItem(key)!;
    const card=JSON.parse(raw)[0].settings.cards[0];
    expect(card.frozen).toEqual(freezeCaptureDefinition(SIGNED_ADX_DEF));
    expect(card.pref).toMatchObject({statistic:core,time:{adxBars:'3',returnWeight:'2.5'}});
    view.unmount();
    render(panel);
    click('捕捞模板');
    click('载入模板 自制核验');
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'捕捞模板'})).toBeNull());
    expect(screen.getByLabelText('捕捞阈值')).toHaveValue(4.25);
    startCapture();
    await waitFor(()=>expect(start).toHaveBeenCalled());
    const {feature,algorithm}=start.mock.calls[0][0].algorithms[0];
    const plan=compileFishProgram(feature,algorithm);
    const bars=Array.from({length:100},(_,i)=>{
      const close=110+7*Math.cos(i/4);
      return {openTime:i*300000,open:close,high:close+1,low:close-1,close,volume:1,quoteVolume:close,takerBuyVolume:null,takerBuyQuoteVolume:null,refClose:null};
    });
    const expected=signedAdx(bars.map(b=>b.high),bars.map(b=>b.low),bars.map(b=>b.close),3,2.5);
    expect(Array.from(evaluateFishProgram(bars,plan).value)).toEqual(Array.from(expected));
    expect(localStorage.getItem(key)).toBe(raw);
  } finally {push.mockRestore();queue.mockRestore();}
},30000);
