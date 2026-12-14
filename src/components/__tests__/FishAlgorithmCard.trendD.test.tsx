import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
  expect(details()).toHaveTextContent('ADX-自制 · 14 根 · 权重 10 上一根 ≤ 81，本根 > 81');
  expect(details()).toHaveTextContent('ADX-自制 · 14 根 · 权重 5 本根 ≥ 63');
  expect(details()).toHaveTextContent('方差比 VR · 36 根 本根 ≥ 0.78');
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
