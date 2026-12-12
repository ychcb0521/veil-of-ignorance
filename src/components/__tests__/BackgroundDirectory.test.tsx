import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { DeepDigDirectory } from '@/pages/JournalDeepDigPage';
import { IndicatorMenu } from '../IndicatorMenu';
import { BACKGROUND_INDICATORS } from '@/lib/fish/backgroundIndicators';

afterEach(cleanup);

it('指标菜单四项打开独立安检详情，深挖目录按查询参数选择对应图表',async()=>{
  const change=vi.fn();
  const view=render(<IndicatorMenu open indicators={[]} onClose={()=>{}} onIndicatorsChange={change}/>);
  const links=within(screen.getByRole('region',{name:'安检背景调查指标'})).getAllByRole('link');
  expect(links).toHaveLength(4);
  BACKGROUND_INDICATORS.forEach((item,i)=>{
    expect(links[i]).toHaveTextContent(item.name);
    expect(links[i]).toHaveAttribute('href','/journal/deep-dig?background='+item.id);
    expect(links[i]).toHaveAttribute('target','_blank');
  });
  expect(change).not.toHaveBeenCalled();
  const id=new URL((links[2] as HTMLAnchorElement).href).searchParams.get('background')!;
  view.unmount();
  render(<DeepDigDirectory defs={[]} results={{}} notes={{}} onOpen={vi.fn()} onAdd={vi.fn()} initialIndicator={id}/>);
  expect(screen.getByText(/已选指标 · 历史类比/)).toBeVisible();
  expect(await screen.findByLabelText('调查名称',{}, {timeout:10000})).toBeVisible();
  expect(within(screen.getByRole('table',{name:'背景调查特征值'})).getAllByRole('row')).toHaveLength(19);
});
