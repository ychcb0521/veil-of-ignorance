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
 change('镜像平衡减仓触发方式',EVENT_MIRROR_MODE);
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
 change('镜像平衡减仓触发方式','');
 expect(screen.getByLabelText('镜像平衡减仓卖出百分比')).toHaveValue(50);
});
