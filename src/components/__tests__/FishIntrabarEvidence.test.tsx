import {it,expect,vi} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {TWO_ADX_RETURN_DEF} from '@/lib/deepDig/features';
import {FishTrendEvidence} from '../FishTrendEvidence';
import type {FishCard} from '../FishAlgorithmCard';

it('只在15分钟自制ADX证据上提供盘中读数，切回5分钟删除标记，锁定时不可改',()=>{
  const onChange=vi.fn();
  const card:FishCard={id:'x',enabled:true,featureId:TWO_ADX_RETURN_DEF.id,pref:{
    time:{interval:'15m',window:'12'},statistic:'avg_TWO_ADX_RETURN_2',direction:'>',threshold:'25',constraints:[]}};
  const view=(c:FishCard,locked=false)=><FishTrendEvidence defs={[TWO_ADX_RETURN_DEF]} locked={locked} onChange={onChange}
    roles={[{id:'a',name:'角色',combination:'and',evidence:{mode:'and',cards:[c]}}]}/>;
  const ui=render(view(card));
  const toggle=()=>screen.getByLabelText('角色 证据 1 盘中读数') as HTMLInputElement;
  expect(toggle().checked).toBe(false);
  fireEvent.click(toggle());
  const next=onChange.mock.calls[0][0].evidence.cards[0];
  expect(next.intrabar).toBe('adx-signal-v1');
  ui.rerender(view(next,true));
  expect(toggle().disabled).toBe(true);
  expect(toggle().checked).toBe(true);
  ui.rerender(view(next));
  fireEvent.change(screen.getByLabelText('角色 证据 1 K 线周期'),{target:{value:'5m'}});
  const changed=onChange.mock.calls[1][0].evidence.cards[0];
  expect(changed).not.toHaveProperty('intrabar');
  ui.rerender(view(changed));
  expect(screen.queryByLabelText('角色 证据 1 盘中读数')).toBeNull();
});
