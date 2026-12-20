// 【用户要求】2026-10-20「在捕捉到的信号后面加一列（捕捞过程），点开之后要能够看到凭什么击中到了信号、以及为什么能避开其他噪音」
import {beforeEach,it,expect} from 'vitest';
import {fireEvent,render,screen,within} from '@testing-library/react';
import {FishLibrary} from '@/components/FishLibrary';
import {FishProcessDetail} from '@/components/FishProcess';
import {saveFishRound,summarizeFishRound} from '@/lib/fish/roundSummary';
import {CBI2_DEF,definitionKey} from '@/lib/deepDig/features';
import type {TradeSignal} from '@/lib/signalLibrary';
const cut=Date.UTC(2026,3,9,15),step=300000,start=Date.UTC(2026,3,9,4,55);
const fish={average:0.081,cbi2:0.081,value:0.081,startAverage:0.0712,previousAverage:0.0695,cutoffMs:cut,threshold:0.07,thresholdRaw:0.07,scale:1,unit:'',direction:'>' as const,interval:'5m',featureShort:'CBI-2',statistic:'avg_CBI2',algorithmKey:'cbi2|avg_CBI2|=|>|0.07|x',startIndex:1000,cutoffIndex:1121,aboveBars:122,runExtreme:0.0705,crossings:1,trace:{t0:start-36*step,dt:3*step,values:Array.from({length:53},(_,i)=>0.06+i*0.0004)}};
const signal:TradeSignal={id:'fish-RAVEUSDT',symbol:'RAVEUSDT',timeMs:start,timeLabel:'2026-04-09 12:55:00',fallbackZone:'',fish,freshCatch:true};
beforeEach(()=>localStorage.clear());
it('S 的持续时间成熟才命中：不会把此前已高于 0.7 误写成未过当前门槛',()=>{
 render(<FishProcessDetail signal={{...signal,fish:{...fish,featureId:'state',featureShort:'S',statistic:'state',threshold:.7,previousAverage:.75,startAverage:.75,average:.75,stateHold:{threshold:.55,requiredHours:6,verifiedHours:6,fromMs:cut-6*3600000,minimum:.58},constraints:['S > 0.55 连续至少 6 小时']}}}/>);
 const d=screen.getByTestId('fish-process-detail');
 expect(d).toHaveTextContent('尚未同时满足当前门槛与持续时间条件');
 expect(d).toHaveTextContent('S 连续高于 0.55 已覆盖 6 小时');
 expect(d).toHaveTextContent('期间最低 0.58');
 expect(d).not.toHaveTextContent('还不到门槛');
});
it('详情：越线、保持、截止三步命中依据；本轮其余币卡在哪一步、本币排名与越线次数',()=>{
 const rows=[{symbol:'RAVEUSDT',reading:0.081,outcome:'hit'},{symbol:'X1USDT',reading:0.09,outcome:'unknown'},...Array.from({length:30},(_,i)=>({symbol:`B${i}USDT`,reading:0.001*i,outcome:'below'})),{symbol:'GUSDT',reading:NaN,outcome:'gap'}];
 saveFishRound(summarizeFishRound(rows,{algorithmKey:fish.algorithmKey,cutoffMs:cut,anchorMs:cut,direction:'>',threshold:0.07,scale:1,unit:'',partial:false}));
 render(<FishProcessDetail signal={signal}/>);const d=screen.getByTestId('fish-process-detail');
 expect(d).toHaveTextContent('凭什么击中');expect(d).toHaveTextContent('越线');expect(d).toHaveTextContent('0.0695');expect(d).toHaveTextContent('0.0712');
 expect(d).toHaveTextContent('连续 122 根');expect(d).toHaveTextContent('最低 0.0705');expect(d).toHaveTextContent('读数 0.081');
 expect(d).toHaveTextContent('为什么避开了其他噪音');expect(d).toHaveTextContent('共判定 33 个币，只有 1 个命中');
 expect(d).toHaveTextContent('截止时没达到门槛：30 个');expect(d).toHaveTextContent('找不到这一轮的起点（不入库）：1 个');expect(d).toHaveTextContent('K 线有缺口：1 个');
 expect(d).toHaveTextContent('排第 2');expect(d).toHaveTextContent('越线 1 次');expect(screen.getByRole('img',{name:'读数轨迹'})).toBeInTheDocument();
});
it('没有本轮记录 / 旧记录：说明清楚，不编数字',()=>{
 render(<FishProcessDetail signal={{...signal,fish:{...fish,trace:undefined,crossings:undefined,aboveBars:undefined}}}/>);
 const d=screen.getByTestId('fish-process-detail');expect(d).toHaveTextContent('没有找到这一轮的记录');expect(d).toHaveTextContent('当时没有记下过程数据');
});
it('鱼列表每行有「捕捞过程」，点开显示详情',()=>{
 render(<FishLibrary title="新鱼" testId="fish-new" signals={[signal]} defaultOpen tradedDayIndex={new Set()} campaignDayIndex={new Set()} jumpingSignalId={null} onJump={()=>{}} onDelete={()=>{}} onRate={()=>{}}/>);
 const panel=screen.getByTestId('fish-new-panel');expect(within(panel).getByText('捕捞过程',{selector:'span'})).toBeVisible();expect(within(panel).getByText('算法类型')).toBeVisible();expect(within(panel).getByTestId('fish-algorithm-type')).toHaveTextContent('CBI-2');expect(within(panel).queryByText('兜底区')).toBeNull();
 fireEvent.click(within(panel).getByTestId('fish-process-open'));const dialog=screen.getByRole('dialog');expect(dialog).toHaveTextContent('RAVEUSDT');expect(within(dialog).getByTestId('fish-process-detail')).toHaveTextContent('凭什么击中');
});

it('组合过程区分 S 原值与 S·avg₂，并显示新 3 小时路径的实际核验',()=>{
 const raw={...fish,featureId:'state',featureShort:'S',statistic:'state',stateHold:{threshold:.66,requiredHours:3,verifiedHours:3,fromMs:cut-3*3600000,minimum:.68}};
 const avg={...fish,featureId:'state',featureShort:'S',statistic:'avg_state_2'};
 render(<FishProcessDetail signal={{...signal,fish:{...raw,combination:'or',hitAlgorithms:[1,2],algorithms:[raw,avg]}}}/>);
 const d=screen.getByTestId('fish-process-detail');
 expect(d).toHaveTextContent('算法 1 · S 原值');
 expect(d).toHaveTextContent('算法 2 · S·avg₂ · avg_state_2');
 expect(d).toHaveTextContent('S 连续高于 0.66 已覆盖 3 小时');
});
it('入舱详情标明该轮入舱时间，并继续显示原来的读数快照',()=>{
 render(<FishProcessDetail signal={{...signal,fishArchive:{id:'round-1',at:cut}}}/>);
 const d=screen.getByTestId('fish-process-detail');expect(d).toHaveTextContent('入舱时间');expect(d).toHaveTextContent('保留该轮捕获快照');expect(d).toHaveTextContent('读数 0.081');
});

it('组合详情与筛选摘要显示各算法实际指标，结果展开为保存公式中的 avg_2，未命中算法也标明',()=>{
 const def={...CBI2_DEF,id:'cba',short:'CBA',formula:'CBA = C\navg_CBA = avg(CBA,24)\navg_CBA_2 = avg(avg_CBA,24)'};
 const base={...fish,featureId:'cba',featureShort:'CBA',definitionKey:definitionKey(def)};
 const members=[{...base,statistic:'CBA'},{...base,statistic:'avg_CBA'},{...base,statistic:'结果'},{...base,statistic:'avg_CBA_2',outcome:'below',threshold:8}];
 const stored={...signal,fish:{...base,combination:'or' as const,hitAlgorithms:[1,2,3],algorithms:members}};
 const before=JSON.stringify(stored);render(<FishProcessDetail signal={stored}/>);
 const d=screen.getByTestId('fish-process-detail');
 expect(d).toHaveTextContent('算法 1 · CBA 原值 · CBA（原始值）');
 expect(d).toHaveTextContent('算法 2 · CBA·avg · avg_CBA');
 expect(d).toHaveTextContent('算法 3 · CBA·avg₂ · avg_CBA_2');
 expect(d).toHaveTextContent('算法 4 · CBA·avg₂ · avg_CBA_2 > 8（这一算法没命中');
 expect(within(d).getByText('算法 3 · avg_CBA_2 本轮的筛选')).toBeInTheDocument();
 expect(JSON.stringify(stored)).toBe(before);
});
it('单算法的结果也展开为捕获时的指标；旧记录缺少公式时明确说明',()=>{
 const def={...CBI2_DEF,formula:'CBI2 = C\navg_CBI2_2 = avg(CBI2,24)'};
 const view=render(<FishProcessDetail signal={{...signal,fish:{...fish,statistic:'结果',definitionKey:definitionKey(def)}}}/>);
 expect(screen.getByTestId('fish-process-detail')).toHaveTextContent('的「avg_CBI2_2」');
 view.rerender(<FishProcessDetail signal={{...signal,fish:{...fish,statistic:'结果',definitionKey:undefined}}}/>);
 expect(screen.getByTestId('fish-process-detail')).toHaveTextContent('结果（指标未记录）');
});

it('趋势起源保留首次达标时间，目标以下回落不显示为始终高于目标',()=>{
 const m={...fish,originCrossing:{version:'fish-origin-crossing-v1' as const,start:0,minHours:undefined,maxHours:undefined,priorHours:undefined,priorExtreme:undefined,allowPullback:true,retain:true},originTrace:{originMs:start-6*step,reachedMs:start,elapsedHours:0.5,priorHours:2,priorExtreme:-3,priorTruncated:true},average:0.04};
 render(<FishProcessDetail signal={{...signal,timeMs:start+4*step,fish:{...fish,algorithms:[m],combination:'all'}}}/>);
 const d=screen.getByTestId('fish-process-detail');
 expect(d).toHaveTextContent('至少 120 分钟');
 expect(d).toHaveTextContent('积累 30 分钟');
 expect(d).toHaveTextContent('等待 20 分钟');
 expect(d).not.toHaveTextContent('没有回落到门槛另一侧');
});
it('趋势年龄按最终组合信号时间计算，首次达标用时单列',()=>{
 const m={...fish,originCrossing:{version:'fish-origin-crossing-v2' as const,start:0,minHours:undefined,maxHours:undefined,priorHours:undefined,priorExtreme:undefined,allowPullback:true,retain:true,ageEnabled:true,ageHours:3,requireTarget:true},originTrace:{originMs:start-6*step,reachedMs:start,elapsedHours:0.5,priorHours:2,priorExtreme:-3,priorTruncated:true,targetChanges:[]}};
 render(<FishProcessDetail signal={{...signal,timeMs:start+4*step,fish:{...fish,algorithms:[m],combination:'all'}}}/>);
 const d=screen.getByTestId('fish-process-detail');
 expect(d).toHaveTextContent('积累 30 分钟');
 expect(d).toHaveTextContent('趋势年龄 50 分钟');
 expect(d).not.toHaveTextContent('等待 20 分钟');
});
