import {withSixBlockFeatures} from '@/lib/featureSource';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { FishAlgorithmCard, type FishCard } from '@/components/FishAlgorithmCard';
afterEach(cleanup);
import { BTC_FREE_FEATURES, CBI2_DEF, ADX_DEF, SIGNED_ADX_ATR_DEF, SIGNED_ADX_DEF, DIRECTIONAL_TWO_ADX_DEF, PRICE_VADX_DEF, DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF, DIRECTIONAL_ADX_ATR_VD_DEF, DIRECTIONAL_ADX_ATR_DEF, DIRECTIONAL_ADX_DEF } from '@/lib/deepDig/features';

it('changes the visible indicator tag with the selected subtype and resolves the result alias', () => {
  const def={...CBI2_DEF,formula:'CBI2=C\navg_CBI2=avg(CBI2,24)\navg_CBI2_2=avg(CBI2,12)\navg_CBI2_3=avg(CBI2,6)'};
  function Harness() {
    const [card,setCard]=useState<FishCard>({id:'first',featureId:def.id,enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}});
    return <FishAlgorithmCard card={card} defs={[def]} locked={false} index={1} onChange={setCard} onDelete={vi.fn()}/>;
  }
  render(<Harness/>);
  const name=()=> (screen.getByLabelText('捕捞算法') as HTMLSelectElement).selectedOptions[0].label;
  expect(name()).toBe('CBI-2·avg₃');
  const algorithm = screen.getByLabelText('捕捞算法');
  const avg = screen.getByRole('option',{name:/^CBI-2·avg · /}) as HTMLOptionElement;
  const avg2 = screen.getByRole('option',{name:/^CBI-2·avg₂ · /}) as HTMLOptionElement;
  expect(avg).toBeEnabled(); expect(avg2).toBeEnabled();
  fireEvent.change(algorithm,{target:{value:avg.value}});
  expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_CBI2');
  expect(screen.getByLabelText('捕捞阈值')).toHaveValue(null);
  fireEvent.change(algorithm,{target:{value:avg2.value}});
  expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_CBI2_2');
  for(const [metric,label] of [['CBI2','CBI-2 原值'],['avg_CBI2','CBI-2·avg'],['avg_CBI2_2','CBI-2·avg₂']]) {
    fireEvent.change(screen.getByLabelText('捕捞统计量'),{target:{value:metric}});
    expect(name()).toBe(label);
  }
});

it('offers only the three primary series while retaining a saved result alias and its threshold',()=>{
 const def={...CBI2_DEF,formula:'helper=C-O\nCBI2=helper/O\navg_CBI2=avg(CBI2,24)\navg_CBI2_2=avg(CBI2,12)\navg_CBI2_3=avg(CBI2,6)'},onChange=vi.fn();
 const card:FishCard={id:'first',featureId:def.id,enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}};
 render(<FishAlgorithmCard card={card} defs={[def]} locked={false} index={1} onChange={onChange} onDelete={vi.fn()}/>);
 const select=screen.getByLabelText('捕捞统计量') as HTMLSelectElement;
 expect(Array.from(select.options).filter(o=>!o.hidden).map(o=>o.textContent)).toEqual(['原值','avg','avg_2']);
 expect(select.value).toBe('结果');expect(onChange).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('捕捞阈值'),{target:{value:'0.05'}});
 expect(onChange).toHaveBeenCalledWith({...card,pref:{...card.pref,threshold:'0.05',lastSuggestion:undefined}});
});

it('六段曲线单独选择，统计量为结果，不显示辅助量或重复均值',()=>{
  const defs=withSixBlockFeatures([ADX_DEF]);
  function Harness(){
    const [card,setCard]=useState<FishCard>({id:'first',featureId:ADX_DEF.id,enabled:true,pref:{direction:'>',threshold:'1',constraints:[]}});
    return <FishAlgorithmCard card={card} defs={defs} locked={false} index={1} onChange={setCard} onDelete={vi.fn()}/>;
  }
  render(<Harness/>);
  const selector=screen.getByLabelText('捕捞算法') as HTMLSelectElement;
  fireEvent.change(selector,{target:{value:defs[1].id}});
  expect(selector.selectedOptions[0].label).toContain('24小时六段等权');
  const metrics=screen.getByLabelText('捕捞统计量') as HTMLSelectElement;
  expect(Array.from(metrics.options,o=>[o.value,o.label])).toEqual([['结果','六段等权']]);
});
it('hides no-BTC choices but keeps the exact selection and threshold on a saved card', () => {
  const noBtc = BTC_FREE_FEATURES.find(def => def.btcFreeSourceId === CBI2_DEF.id)!;
  const ordinary = {...CBI2_DEF, formula:'CBI2 = C\navg_CBI2 = avg(CBI2, 24)'};
  const onChange = vi.fn();
  const card: FishCard = {
    id:'saved', featureId:noBtc.id, enabled:true,
    pref:{statistic:'CBI2',direction:'>',threshold:'0.135792468',constraints:[]},
  };
  render(<FishAlgorithmCard card={card} defs={[ordinary,noBtc,{...noBtc,id:'named-copy',btcFreeSourceId:undefined}]} locked={false} index={1} onChange={onChange} onDelete={vi.fn()}/>);
  const select = screen.getByLabelText('捕捞算法') as HTMLSelectElement;
  expect(select).toHaveValue(noBtc.id);
  expect(select.selectedOptions[0].hidden).toBe(true);
  expect(Array.from(select.options).filter(option=>!option.hidden).map(option=>option.label)).toEqual(['CBI-2','CBI-2·avg']);
  expect(screen.getByLabelText('捕捞阈值')).toHaveValue(.135792468);
  expect(onChange).not.toHaveBeenCalled();
  const avg = Array.from(select.options).find(option=>option.label==='CBI-2·avg')!;
  fireEvent.change(select,{target:{value:avg.value}});
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({featureId:ordinary.id,pref:expect.objectContaining({statistic:'avg_CBI2'})}));
});

it('selects signed ADX with its own period, weight and average in the fishing dropdown', () => {
  function Harness() {
    const [card,setCard]=useState<FishCard>({id:'first',featureId:ADX_DEF.id,enabled:true,pref:{statistic:'ADX',direction:'>',threshold:'0',constraints:[]}});
    return <FishAlgorithmCard card={card} defs={[ADX_DEF, SIGNED_ADX_ATR_DEF, SIGNED_ADX_DEF, DIRECTIONAL_TWO_ADX_DEF, PRICE_VADX_DEF, DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF, DIRECTIONAL_ADX_ATR_VD_DEF, DIRECTIONAL_ADX_ATR_DEF, DIRECTIONAL_ADX_DEF]} locked={false} index={1} onChange={setCard} onDelete={vi.fn()}/>;
  }
  render(<Harness/>);
  const select = screen.getByLabelText('捕捞算法') as HTMLSelectElement;
  const options = Array.from(select.options).filter(o => o.dataset.featureId===SIGNED_ADX_DEF.id);
  expect(options.map(o=>o.label)).toEqual(['ADX-自制','ADX-自制·avg','ADX-自制·avg₂']);
  for (const option of options) expect(option).toBeEnabled();
  fireEvent.change(select,{target:{value:options[2].value}});
  expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_ADX_SIGNED_RETURN_2');
  expect(screen.getByLabelText(/ADX-自制 周期（根）/)).toHaveAttribute('placeholder','14');
  expect(screen.getByLabelText(/涨跌幅权重/)).toHaveAttribute('placeholder','10');
  const weighted=Array.from(select.options).filter(o=>o.dataset.featureId===SIGNED_ADX_ATR_DEF.id);
  expect(weighted.map(o=>o.label)).toEqual(['ADX-自制（ATR版）','ADX-自制（ATR版）·avg','ADX-自制（ATR版）·avg₂']);
  fireEvent.change(select,{target:{value:weighted[2].value}});
  expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_ADX_SIGNED_RETURN_ATR_2');
  expect(screen.getByLabelText(/ADX-自制（ATR版） 周期（根）/)).toHaveAttribute('placeholder','14');
  expect(screen.getByLabelText(/涨跌幅权重/)).toHaveAttribute('placeholder','10');
  const directional = Array.from(select.options).filter(o=>o.dataset.featureId===DIRECTIONAL_ADX_DEF.id);
  expect(directional.map(o=>o.label)).toEqual(['带方向的 ADX','带方向的 ADX·avg','带方向的 ADX·avg₂']);
  fireEvent.change(select,{target:{value:directional[2].value}});
  expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_DIRECTIONAL_ADX_2');
  expect(screen.getByLabelText(/带方向的 ADX 周期/)).toHaveAttribute('placeholder','14');
  const atr = Array.from(select.options).filter(o=>o.dataset.featureId===DIRECTIONAL_ADX_ATR_DEF.id);
  expect(atr.map(o=>o.label)).toEqual(['带方向的 ADX（ATR版）','带方向的 ADX（ATR版）·avg','带方向的 ADX（ATR版）·avg₂']);
  fireEvent.change(select,{target:{value:atr[2].value}});
  expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_DIRECTIONAL_ADX_ATR_2');
  expect(screen.getByLabelText(/带方向的 ADX（ATR版） 周期/)).toHaveAttribute('placeholder','14');
  for(const def of [DIRECTIONAL_TWO_ADX_DEF, PRICE_VADX_DEF, DIRECTIONAL_ADX_ATR_VD_A_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_SMOOTH_DEF, DIRECTIONAL_ADX_ATR_VD_A_DEF,DIRECTIONAL_ADX_ATR_VD_DEF]){
    const opts=Array.from(select.options).filter(o=>o.dataset.featureId===def.id);
    expect(opts.map(o=>o.label)).toEqual([def.short,def.short+'·avg',def.short+'·avg₂']);
    fireEvent.change(select,{target:{value:opts[2].value}});
    expect(screen.getByLabelText('捕捞统计量')).toHaveValue('avg_'+def.chartCore+'_2');
    expect(screen.getByLabelText(new RegExp(def.short+' 周期'))).toHaveAttribute('placeholder','14');
    if(def===PRICE_VADX_DEF||def===DIRECTIONAL_TWO_ADX_DEF){
      const input=screen.getByLabelText(/平滑根数/);
      expect(input).toHaveAttribute('placeholder','3');
      fireEvent.change(screen.getByLabelText(new RegExp(def.short+' 周期')),{target:{value:'9'}});
      expect(input).toHaveAttribute('placeholder','3');
      fireEvent.change(input,{target:{value:'1'}});
      expect(input).toHaveValue(1);
    }
    if(def.id.includes('smooth')){
      const input=screen.getByLabelText(/平滑根数/);
      fireEvent.change(input,{target:{value:'14'}});
      expect(input).toHaveValue(14);
      fireEvent.change(screen.getByLabelText(new RegExp(def.short+' 周期')),{target:{value:'7'}});
      expect(input).toHaveValue(14);
      fireEvent.change(input,{target:{value:''}});
      expect(input).toHaveAttribute('placeholder','7');
    }
  }
  expect(screen.queryByLabelText(/涨跌幅权重/)).toBeNull();
});
