import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it} from 'vitest';
import {useState} from 'react';
import {NewWithdrawalRows} from '../NewWithdrawalRows';
import {qualityFilterMenuChoices,parseHoldingVetoDraft,holdingVetoDraft,type HoldingVetoDraft} from '@/lib/fish/qualityFilters';

afterEach(cleanup);
it('offers the compass on the actual cooking indicator menu and reopens every mode',()=>{
  const choice=qualityFilterMenuChoices().find(x=>x.label.includes('两因素ADX-自制') && x.label.includes('avg_2'))!;
  let rows:HoldingVetoDraft[]=[{choice:choice.key,enabled:true,direction:'>=',threshold:'5'}];
  function Editor(){
    const [value,set]=useState(rows);
    return <NewWithdrawalRows compact scope="general" rows={value} labelPrefix="" update={v=>{rows=v;set(v)}}/>;
  }
  const field=(name:string)=>screen.getByLabelText('持仓否决 1 '+name);
  const change=(name:string,value:string)=>fireEvent.change(field(name),{target:{value}});
  let view=render(<Editor/>);
  const reopen=()=>{
    const saved=parseHoldingVetoDraft(rows);
    rows=holdingVetoDraft(JSON.parse(JSON.stringify(saved)));
    expect(parseHoldingVetoDraft(rows)).toEqual(saved);
    view.unmount();view=render(<Editor/>);
  };
  expect(within(field('方向')).getByText('单点下穿')).toBeTruthy();
  for(const mode of ['point-down','point-up','cross-down','cross-up','origin-down','origin-up','range','<=','>=','>','<']){
    change('方向',mode);
    if(mode.startsWith('origin')||mode.startsWith('cross')){
      change('起点',mode.endsWith('up')?'0':'8');change('终点','5');
    }else if(mode==='range'){change('下限','2');change('上限','6')}
    else change('阈值','5');
    reopen();
    expect(field('方向')).toHaveValue(mode);
  }
});

it('keeps different modes and different start values independent after editing the same end',()=>{
 const choice=qualityFilterMenuChoices().find(x=>x.label.includes('两因素ADX-自制') && x.label.includes('avg_2'))!;
 const d:HoldingVetoDraft={choice:choice.key,direction:'<',threshold:'5',enabled:true};
 const saved=parseHoldingVetoDraft([d,{...d,point:true},...['10','15'].map(start=>({...d,crossing:{version:'fish-crossing-v1' as const,start,hours:'2'}}))]);
 expect(saved).toHaveLength(4);
 const again=parseHoldingVetoDraft(holdingVetoDraft(saved).map(row=>({...row,threshold:'4'})));
 expect(again).toHaveLength(4);
 expect(again.map(v=>v.compass?.mode)).toEqual([undefined,'point','cross','cross']);
 expect(()=>parseHoldingVetoDraft([{...d,crossing:{version:'fish-crossing-v1',start:'4',hours:'2'}}])).toThrow('起点');
});

it('持续时间在烹小鲜两因素 ADX 的阈值和时长独立保存，切换后清除计时',()=>{
 const choice=qualityFilterMenuChoices().find(x=>x.label.includes('两因素ADX')&&x.label.includes('avg_2'))!;
 let rows:HoldingVetoDraft[]=[{choice:choice.key,enabled:true,direction:'>=',threshold:'0'}];
 function Editor(){
   const [value,set]=useState(rows);
   return <NewWithdrawalRows compact scope="general" rows={value} labelPrefix="" update={v=>{rows=v;set(v)}}/>;
 }
 const field=(name:string)=>screen.getByLabelText('持仓否决 1 '+name);
 const change=(name:string,value:string)=>fireEvent.change(field(name),{target:{value}});
 const view=render(<Editor/>);
 change('方向','duration-down');
 expect(field('持续时间')).toHaveValue(1);
 const saved=parseHoldingVetoDraft(rows);
 expect(saved[0]).toMatchObject({threshold:0,direction:'<',compass:{version:'holding-compass-v2',mode:'duration',hours:1}});
 rows=holdingVetoDraft(JSON.parse(JSON.stringify(saved)));
 view.unmount();render(<Editor/>);
 expect(field('方向')).toHaveValue('duration-down');
 expect(parseHoldingVetoDraft(rows)).toEqual(saved);
 change('持续时间','0.5');
 const both=parseHoldingVetoDraft([...holdingVetoDraft(saved),...rows]);
 expect(both).toHaveLength(2);
 expect(both[0].id).not.toBe(both[1].id);
 change('方向','duration-up');
 expect(field('持续时间')).toHaveValue(.5);
 change('方向','<');
 expect(parseHoldingVetoDraft(rows)[0].compass).toBeUndefined();
});
