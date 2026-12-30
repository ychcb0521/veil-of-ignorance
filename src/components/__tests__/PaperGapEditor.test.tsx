import {expect,it} from 'vitest';
import {useState} from 'react';
import {fireEvent,render,screen} from '@testing-library/react';
import {PaperGapEditor} from '../PaperGapEditor';
import type {PaperGap} from '@/lib/fish/paperGap';
it('enables A5, changes a bound and toggles timers independently',()=>{
 function Form(){
  const [v,set]=useState<PaperGap>();
  return <PaperGapEditor value={v} set={set}/>;
 }
 render(<Form/>);
 fireEvent.click(screen.getByLabelText(/启用模拟首仓规则/));
 const size=screen.getByLabelText('模拟首仓');
 expect(size).toHaveValue('5');
 fireEvent.change(size,{target:{value:'default'}});
 expect(size).toHaveValue('default');
 expect(screen.getByLabelText('区间1起点')).toHaveValue(48);
 expect(screen.getByLabelText('区间1终点')).toHaveValue(72);
 expect(screen.getByLabelText('区间2起点')).toHaveValue(240);
 fireEvent.change(screen.getByLabelText('区间1起点'),{target:{value:'24'}});
 fireEvent.click(screen.getByLabelText('跳过区间 2'));
 expect(screen.getByLabelText('区间1起点')).toHaveValue(24);
 expect(screen.getByLabelText('跳过区间 1')).toBeChecked();
 expect(screen.getByLabelText('跳过区间 2')).not.toBeChecked();
});
