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

it('旧角色直接展示量比和涨幅，未勾选不写入，勾选一项仅追加它并保留旧组合、门槛与 N',()=>{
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
  const ratio=a.getByLabelText('启用甲 最近1小时量比');
  expect(ratio).not.toBeChecked();
  expect(a.getByLabelText('启用甲 最近6小时涨幅')).not.toBeChecked();
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(ratio);
  const next:FishSniffRole=update.mock.calls[0][0];
  expect(next).toEqual({...original,evidence:{...original.evidence,cards:[...original.evidence!.cards,expect.objectContaining({
    id:expect.any(String),enabled:true,featureId:STAR_VOLUME_ID,pref:expect.objectContaining({threshold:'1',direction:'>'}),
    frozen:expect.objectContaining({definition:expect.objectContaining({id:STAR_VOLUME_ID})}),
  })]}});
  expect(JSON.stringify(original)).toBe(before);
  expect(a.queryByLabelText('启用甲 最近1小时量比')).toBeNull();
  expect(a.getByText('5 / 5 个启用')).toBeVisible();
  expect(a.getByLabelText('甲 证据最少满足项数')).toHaveValue('3');
  fireEvent.change(a.getByLabelText('甲 证据 5 阈值'),{target:{value:'1.8'}});
  fireEvent.click(a.getByLabelText('启用甲 证据 5'));
  expect(a.queryByLabelText('启用甲 最近1小时量比')).toBeNull();
  expect(a.getByLabelText('甲 证据 5 阈值')).toHaveValue(1.8);
  expect(a.getByText('4 / 5 个启用')).toBeVisible();
  expect(screen.getByLabelText('启用乙 最近1小时量比')).not.toBeChecked();
});

it('空角色可直接勾选涨幅，读取已保存的两项包括停用卡不再追加入口',()=>{
  const update=vi.fn();
  const view=render(<FishTrendEvidence defs={[]} locked={false} roles={[empty]} onChange={update}/>);
  expect(screen.getByText('0 / 0 个启用')).toBeVisible();
  fireEvent.click(screen.getByLabelText('启用乙 最近6小时涨幅'));
  const rise=update.mock.calls[0][0];
  expect(rise).toMatchObject({id:empty.id,evidence:{mode:'or',cards:[{
    featureId:STAR_RISE_ID,enabled:true,pref:{direction:'>',threshold:'0'},frozen:{definition:{id:STAR_RISE_ID}},
  }]}});
  const show=(role:FishSniffRole)=>view.rerender(<FishTrendEvidence defs={[]} locked={false} roles={[role]} onChange={update}/>);
  show(rise);
  fireEvent.click(screen.getByLabelText('启用乙 最近1小时量比'));
  const saved=update.mock.calls[1][0];
  saved.evidence.cards[0].enabled=false;
  saved.evidence.cards[0].pref.threshold='2.5';
  show(saved);
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  expect(screen.getByLabelText('乙 证据 1 阈值')).toHaveValue(2.5);
  expect(screen.getByLabelText('启用乙 证据 1')).not.toBeChecked();
  expect(screen.getByLabelText('启用乙 证据 2')).toBeChecked();
  expect(update).toHaveBeenCalledTimes(2);
});

it('运行中或其他角色占满配额时，空角色两项仍显示但不允许增加',()=>{
  const update=vi.fn();
  const view=render(<FishTrendEvidence defs={defs} locked roles={[empty]} onChange={update}/>);
  const check=()=>{
    for(const label of ['启用乙 最近1小时量比','启用乙 最近6小时涨幅']){
      const button=screen.getByLabelText(label);
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(update).not.toHaveBeenCalled();
  };
  check();
  const full={...original,evidence:{...original.evidence!,cards:Array.from({length:FISH_MAX_ALGORITHMS},(_,i)=>oldCard(i))}};
  view.rerender(<FishTrendEvidence defs={defs} locked={false} roles={[full,empty]} onChange={update}/>);
  check();
});
