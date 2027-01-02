import {useState} from 'react';
import {fireEvent,render,screen,within} from '@testing-library/react';
import {expect,it,vi} from 'vitest';
import {FishTrendEvidence} from '../FishTrendEvidence';
import {CBI2_DEF} from '@/lib/deepDig/features';
import {STAR_RISE_ID, STAR_VOLUME_ID} from '@/lib/fish/starEvidence';
import {FISH_MAX_ALGORITHMS} from '@/lib/fish/shared';
import type {FishSniffRole} from '@/lib/fish/sniffRoles';

const oldCard=(i:number)=>({id:'old'+i,enabled:true,featureId:CBI2_DEF.id,
  pref:{threshold:'0.'+i,direction:'>' as const,constraints:[]}});
const empty:FishSniffRole={id:'b',name:'乙',combination:'and'};
const original:FishSniffRole={id:'a',name:'甲',combination:'ordered',windowHours:12,razorId:'legacy',
  evidence:{mode:'at-least',minimum:3,cards:[1,2,3,4].map(oldCard)}};
const defs=[CBI2_DEF];

it('趋势辅助不再固定列出量比和涨幅，已有角色组合、门槛与 N 保持原样',()=>{
  const update=vi.fn();
  const before=JSON.stringify(original);
  function Example(){
    const [role,set]=useState(original);
    return <FishTrendEvidence defs={defs} locked={false} roles={[role,empty]} onChange={v=>{set(v);update(v);}}/>;
  }
  render(<Example/>);
  const a=within(screen.getByRole('group',{name:'甲 趋势证据'}));
  expect(a.getByText('4 / 4 个启用')).toBeVisible();
  expect(a.getByLabelText('甲 证据最少满足项数')).toHaveValue('3');
  expect(screen.queryAllByLabelText(/启用.*最近(1小时量比|6小时涨幅)/)).toHaveLength(0);
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(a.getByLabelText('为甲增加证据'));
  expect(update.mock.calls[0][0]).toEqual({...original,evidence:{...original.evidence,cards:[...original.evidence!.cards,expect.objectContaining({featureId:CBI2_DEF.id})]}});
  expect(JSON.stringify(original)).toBe(before);
});

it('已保存的量比和涨幅仍按原门槛与启用状态恢复，不增添快捷行',()=>{
  const update=vi.fn();
  const saved:FishSniffRole={...empty,evidence:{mode:'or',cards:[STAR_RISE_ID,STAR_VOLUME_ID].map((featureId,i)=>({
    id:'saved'+i,featureId,enabled:i===1,pref:{threshold:i?'1':'2.5',direction:'>',constraints:[]},
  }))}};
  render(<FishTrendEvidence defs={[]} locked={false} roles={[saved]} onChange={update}/>);
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  expect(screen.getByLabelText('乙 证据 1 阈值')).toHaveValue(2.5);
  expect(screen.getByLabelText('启用乙 证据 1')).not.toBeChecked();
  expect(screen.getByLabelText('启用乙 证据 2')).toBeChecked();
  expect(update).not.toHaveBeenCalled();
});

it('锁定或配额用尽时不显示两个快捷入口且不能增加证据',()=>{
  const update=vi.fn();
  const view=render(<FishTrendEvidence defs={defs} locked roles={[empty]} onChange={update}/>);
  const check=()=>{
    expect(screen.queryAllByLabelText(/启用乙 最近/)).toHaveLength(0);
    expect(screen.getByLabelText('为乙增加证据')).toBeDisabled();
    expect(update).not.toHaveBeenCalled();
  };
  check();
  const full={...original,evidence:{...original.evidence!,cards:Array.from({length:FISH_MAX_ALGORITHMS},(_,i)=>oldCard(i))}};
  view.rerender(<FishTrendEvidence defs={defs} locked={false} roles={[full,empty]} onChange={update}/>);
  check();
});
