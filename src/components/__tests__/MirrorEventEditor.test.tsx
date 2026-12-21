import {useState} from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {FishQualityMirrorEditor,mirrorDraft,parseMirrorDraft,type MirrorDraft} from '../FishQualityMirrorEditor';
import {NewMirrorTrigger} from '../NewMirrorTrigger';
import {DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF} from '@/lib/deepDig/features';
import {EVENT_MIRROR_MODE,validateQualityMirror} from '@/lib/fish/qualityMirror';
import {TooltipProvider} from '../ui/tooltip';
import {qualityFilterMenuChoices} from '@/lib/fish/qualityFilters';

vi.mock('@/hooks/useFeatureDefinitions',()=>({useFeatureDefinitions:()=>[DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF]}));
afterEach(cleanup);
it.each([NewMirrorTrigger,FishQualityMirrorEditor])('镜像事件可编辑、恢复，固定卖出比例隐藏',Editor=>{
 let current:MirrorDraft;
 function Test(){
   const [draft,setDraft]=useState<MirrorDraft>({enabled:true,gainPct:'5',sellPct:'50'});
   current=draft;
   return <TooltipProvider><Editor draft={draft} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/></TooltipProvider>;
 }
 render(<Test/>);
 const change=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
 fireEvent.click(screen.getByRole('radio',{name:'算法 / 指标事件'}));
 expect(screen.queryByLabelText('镜像平衡减仓卖出百分比')).toBeNull();
 fireEvent.click(screen.getByText('＋ 添加镜像指标'));
 fireEvent.click(screen.getByText('DBL-5 防守线断裂'));
 change('镜像定量参考线','higher');
 const defs=[DIRECTIONAL_TWO_ADX_DEF,TWO_ADX_RETURN_DEF];
 const avg=qualityFilterMenuChoices(defs).find(c=>c.metric==='avg_DIRECTIONAL_TWO_ADX_2')!;
 expect(avg).toBeDefined();
 change('镜像读数 1',avg.key);
 change('镜像判断 1','range');change('镜像起点 1','60');change('镜像门槛 1','35');
 const saved=parseMirrorDraft(current!,defs);
 expect(saved.event).toMatchObject({stop:'higher',indicators:[{rule:{metric:avg.metric,threshold:35,downCross:{mode:'range',start:60}}}]});
 expect(()=>validateQualityMirror(saved)).not.toThrow();
 expect(parseMirrorDraft(mirrorDraft(saved),[])).toEqual(saved);
 fireEvent.click(screen.getByRole('radio',{name:'固定涨幅'}));
 expect(screen.getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(50);
});

it.each([NewMirrorTrigger,FishQualityMirrorEditor])('未勾选也展示全部触发方式，预选事件须显式勾选才启用',Editor=>{
 let current:MirrorDraft;
 function Test(){
   const [draft,setDraft]=useState<MirrorDraft>({enabled:false,gainPct:'7',sellPct:'35'});
   current=draft;
   return <TooltipProvider><Editor draft={draft} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/></TooltipProvider>;
 }
 render(<Test/>);
 const enable=screen.getByLabelText('启用镜像平衡减仓策略');
 for(const name of ['固定涨幅','DBL-5 反推触发价','算法 / 指标事件'])expect(screen.getByRole('radio',{name})).toBeVisible();
 fireEvent.click(screen.getByRole('radio',{name:'算法 / 指标事件'}));
 expect(screen.getByRole('radio',{name:'算法 / 指标事件'})).toBeChecked();
 expect(enable).not.toBeChecked();
 expect(screen.queryByLabelText('镜像定量参考线')).toBeNull();
 expect(parseMirrorDraft(current!)).toEqual({enabled:false,gainPct:7,sellPct:35});
 fireEvent.click(enable);
 expect(screen.getByLabelText('镜像定量参考线')).toBeEnabled();
 expect(parseMirrorDraft(current!)).toMatchObject({enabled:true,mode:EVENT_MIRROR_MODE});
 fireEvent.click(screen.getByRole('radio',{name:'固定涨幅'}));
 expect(screen.getByLabelText('镜像平衡减仓涨幅')).toHaveValue(7);
 expect(screen.getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(35);
});
it.each([NewMirrorTrigger,FishQualityMirrorEditor])('只读副本能看见事件选项，不能切换或启用',Editor=>{
 const setDraft=vi.fn();
 render(<TooltipProvider><fieldset disabled><Editor draft={{enabled:false,gainPct:'5',sellPct:'50'}} setDraft={setDraft} additionEnabled={false} holdingLedger={false}/></fieldset></TooltipProvider>);
 const event=screen.getByRole('radio',{name:'算法 / 指标事件'});
 expect(event).toBeVisible();expect(event).toBeDisabled();
 expect(screen.getByLabelText('启用镜像平衡减仓策略')).toBeDisabled();
 expect(setDraft).not.toHaveBeenCalled();
});
