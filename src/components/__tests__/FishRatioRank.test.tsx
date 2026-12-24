import {expect,it,vi} from 'vitest';
import {fireEvent,render,screen} from '@testing-library/react';
import {FishTrendEvidence} from '../FishTrendEvidence';
import {FishRatioRank} from '../FishRatioRank';
import {compileEvidencePreference} from '@/lib/fish/scanPlan';
import {strengthDefinition} from '@/lib/fish/strengthDefinition';
import type {FishSniffRole} from '@/lib/fish/sniffRoles';
it('BSS 正负比排名快捷入口保留成交额与主动买卖数据依赖',()=>{
 const save=vi.fn();
 render(<FishRatioRank role={role} locked={false} full={false} onAdd={save}/>);
 fireEvent.click(screen.getByRole('button',{name:/BSS/}));
 const card=JSON.parse(JSON.stringify(save.mock.calls[0][0])).evidence.cards[0];
 const p=compileEvidencePreference(strengthDefinition,card.pref);
 expect(p.strength).toMatchObject({mode:'positiveRatio',hours:12,ranked:true,source:{def:{id:'bss'},settings:{statistic:'BSS'}}});
 expect(p.usesTaker).toBe(true);
 expect(p.settings.range).toEqual({min:90});
});
const role:FishSniffRole={id:'r',name:'角色',combination:'or',razorId:'0'};
it('原版和自制分别作为信号时的排名证据，保存重读后保留两项和原角色',()=>{
 const save=vi.fn();
 const view=(r:FishSniffRole)=><FishRatioRank role={r} locked={false} full={false} onAdd={save}/>;
 const ui=render(view(role));
 for(const [i,name] of ['原版','自制'].entries()){
   fireEvent.click(screen.getByRole('button',{name:new RegExp(name)}));
   const next:FishSniffRole=JSON.parse(JSON.stringify(save.mock.calls[i][0]));
   expect(next).toMatchObject({...role,evidence:{mode:'and'}});
   const cards=next.evidence!.cards;
   expect(cards).toHaveLength(i+1);
   const p=compileEvidencePreference(strengthDefinition,cards[i].pref);
   expect(p.settings.range).toEqual({min:90});
   expect(p.step).toBe(300000);
   expect(p.settings.triggerCount).toBeUndefined();
   expect(p.strength).toMatchObject({mode:'positiveRatio',hours:12,ranked:true,source:{settings:{statistic:i?'TWO_ADX_RETURN':'DIRECTIONAL_TWO_ADX'}}});
   ui.rerender(view(next));
 }
 const next=save.mock.calls[1][0];
 ui.rerender(view({...next,evidence:{...next.evidence,mode:'or'}}));
 expect(screen.getByRole('button',{name:/原版/})).toBeDisabled();
 ui.unmount();
 const edit=vi.fn();
 const editor=render(<FishTrendEvidence roles={[next]} defs={[strengthDefinition]} locked={false} onChange={edit}/>);
 const fields=screen.getAllByLabelText(/ 排名百分位$/).filter(e=>e.getAttribute('type')==='number');
 expect(fields).toHaveLength(2);
 fireEvent.change(fields[1],{target:{value:'92'}});
 const edited=edit.mock.calls[0][0].evidence.cards;
 expect(edited[0]).toEqual(next.evidence.cards[0]);
 expect(compileEvidencePreference(strengthDefinition,edited[1].pref).settings.range).toEqual({min:92});
 editor.unmount();
});
