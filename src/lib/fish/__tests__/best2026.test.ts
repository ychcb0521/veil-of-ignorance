import {getUserPrefix} from '@/lib/userStoragePrefix';
import {FISH_INSTANT_POSITION_KEY,FISH_INSTANT_POSITION_V2_KEY} from '../instantPositionSettings';
import {expect,it} from 'vitest';
import {bestPositionIssue,BEST_CAPTURE,bestCapture,bestCapture55,bestMonitor,checkBestCapture} from '../best2026';
import {DIGEST_TEMPLATE} from '../liveDigest';
import type {FishCaptureTemplate,FishCaptureTemplateSettings} from '../captureTemplates';
import type {InstantMonitorPlanChoice} from '../instantMonitorSettings';
import type {FishAccountSettings} from '../accountSettings';

it('同名副本和版本错误的原件不能成为基准',async()=>{
  const copy={name:'2026最优',id:'other',settings:{cards:[]},version:1} as unknown as FishCaptureTemplate;
  await expect(bestCapture55(copy)).rejects.toThrow('原件不匹配');
  await expect(bestCapture(copy)).rejects.toThrow('原件不匹配');
  await expect(bestCapture({...copy,id:BEST_CAPTURE,version:39} as FishCaptureTemplate)).rejects.toThrow();
  const monitor={id:'other',name:'2026最优',plan:{}} as InstantMonitorPlanChoice;
  await expect(bestMonitor(monitor)).rejects.toThrow('版本不匹配');
  await expect(bestMonitor({...monitor,id:DIGEST_TEMPLATE,entryHours:4})).rejects.toThrow('版本不匹配');
  expect(monitor.plan).toEqual({});
});

it('114秒周期不覆盖2分钟回看，独立插针与卡片均须匹配',()=>{
  const ref={lookback:{hours:2/60,followsInterval:false},wick:{enabled:false},cards:[]} as unknown as FishCaptureTemplateSettings;
  const base={auto:{intervalMinutes:1.9},downwardWick:ref.wick,lookbackHours:2/60,lookbackFollowsInterval:false,cards:[]} as unknown as FishAccountSettings;
  for(const drift of [{auto:{intervalMinutes:2}},{lookbackHours:1.9/60},{lookbackFollowsInterval:true},
    {downwardWick:{enabled:true}},{cards:[{enabled:true}]}]){
    expect(()=>checkBestCapture({...base,...drift} as FishAccountSettings,ref)).toThrow('核验未通过');
  }
});

it('独立仓位须读回，按生效键检查比例与杠杆',()=>{
  const owner='best-position-test',key=getUserPrefix(owner);
  const base={version:1 as const,marginPct:3,leverage:20,availableUsdt:1000};
  try{
    expect(bestPositionIssue(owner,base)).toContain('未核实');
    localStorage.setItem(key+FISH_INSTANT_POSITION_KEY,JSON.stringify(base));
    expect(bestPositionIssue(owner,base)).toBe('');
    for(const x of [{...base,marginPct:7},{...base,leverage:10}]){
      localStorage.setItem(key+FISH_INSTANT_POSITION_V2_KEY,JSON.stringify(x));
      expect(bestPositionIssue(owner,x)).toContain('与基准不同');
      expect(bestPositionIssue(owner,base)).toContain('未核实');
    }
  }finally{
    localStorage.removeItem(key+FISH_INSTANT_POSITION_KEY);
    localStorage.removeItem(key+FISH_INSTANT_POSITION_V2_KEY);
  }
});
