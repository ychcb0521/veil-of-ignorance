// 【用户要求】2026-10-21「渔这里增设一个定时自动（&手动）捕捉的功能……只要电脑联着网，就进行自动捕捉。手动捕捉模式下，与现在的保持一致。」
import {act,renderHook,render,screen,fireEvent,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {BSS_DEF,CBA_DEF,CBI2_DEF,DRIFT_SPEED_Z_DEF,STATE_DEF} from '@/lib/deepDig/features';
import {fishFeatureDefinitions} from '@/lib/fish/features';
const DEFS=fishFeatureDefinitions([CBI2_DEF,STATE_DEF,CBA_DEF,DRIFT_SPEED_Z_DEF,BSS_DEF]);
vi.mock('@/hooks/useFishFeatures',()=>({useFishFeatures:()=>DEFS}));
import {useFishAutoScan} from '@/hooks/useFishAutoScan';
import {readFishAuto,saveFishAuto,saveFishAutoSchedule,FISH_AUTO_INTERVALS,fishAutoKey,fishAutoAccountSchedule} from '@/lib/fish/autoScan';
import {writePersistedStateRaw,notifyPersistedStateHydrated} from '@/lib/persistedStateStorage';
import {FISH_ACCOUNT_CONTINUITY_KEY,FISH_ACCOUNT_EVIDENCE_KEY,FISH_ACCOUNT_SETTINGS_KEY} from '@/lib/fish/accountSettings';
import {buildFishScanSettings} from '@/lib/fish/scanPlan';
import {captureTemplateVersion,freezeFishCaptureTemplate,validateFishCaptureTemplate} from '@/lib/fish/captureTemplates';
import {makeRazors} from '@/lib/fish/captureRazors';
import {readFishCards} from '@/lib/fish/cards';
import {getUserPrefix} from '@/lib/userStoragePrefix';
import {FISH_CAPTURE_TURNOVER_KEY,readCaptureTurnoverSettings} from '@/lib/fish/turnoverSettings';
import {saveFishDownwardWick} from '@/lib/fish/downwardWick';
import {FishPanel,FISH_DEFAULT_ALGORITHMS} from '@/components/FishPanel';
import {openCaptureDialog,startCapture} from '@/components/__tests__/captureDialog';
import {fishDelay} from '@/lib/fish/shared';
import {initialFishProgress, type FishScanSettings} from '@/lib/fishScanner';
import {noteBinanceRateLimit} from '@/lib/binanceRateLimit';
const HOUR=3_600_000,selection={exchanges:['binance' as const],includeDuplicates:false};
let online=true;
beforeEach(()=>{localStorage.clear();sessionStorage.clear();online=true;vi.spyOn(navigator,'onLine','get').mockImplementation(()=>online);vi.useFakeTimers({shouldAdvanceTime:false});vi.setSystemTime(Date.UTC(2026,9,21,0,0));});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
const hook=(start=vi.fn(async(_s:unknown)=>{}),busy=()=>false)=>({start,view:renderHook(()=>useFishAutoScan({account:'a',selection,start,busy}))});
const flush=async(ms=0)=>{await act(async()=>{await vi.advanceTimersByTimeAsync(ms);});};
it('默认自动、每 1 小时：立即捕第一次，未到下一次时间不重复',async()=>{
 expect([...FISH_AUTO_INTERVALS]).toEqual([5/60,15/60,0.5,1,2,4,8,16,32,64]);
 const {start,view}=hook();await flush();
 expect(view.result.current.mode).toBe('auto');expect(view.result.current.hours).toBe(1);expect(start).toHaveBeenCalledTimes(1);
 await flush(HOUR-60_000);expect(start).toHaveBeenCalledTimes(1);
 await flush(90_000);expect(start).toHaveBeenCalledTimes(2);
});
it('每次打开恢复自动 1h，保留上次扫描时间；本次手动修改持续生效',async()=>{
 const lastRunAt=Date.now();saveFishAuto({mode:'manual',hours:64,lastRunAt});
 const {start,view}=hook();await flush();
 expect(view.result.current).toMatchObject({mode:'auto',hours:1,lastRunAt});expect(start).not.toHaveBeenCalled();
 act(()=>{view.result.current.setHours(2);view.result.current.setMode('manual');});
 await flush(3*HOUR);expect(view.result.current.mode).toBe('manual');expect(start).not.toHaveBeenCalled();
 view.unmount();const reopened=hook();await flush();
 expect(reopened.view.result.current).toMatchObject({mode:'auto',hours:1});expect(reopened.start).toHaveBeenCalledTimes(1);
 await flush(HOUR);expect(reopened.start).toHaveBeenCalledTimes(2);
});
it('重新打开渔恢复每小时，实际扫描沿用临时间隔直到重新打开',async()=>{
 const {view,start}=hook();await flush();
 act(()=>view.result.current.setHours(2));await flush(HOUR);expect(start).toHaveBeenCalledTimes(1);
 await flush(HOUR);expect(start).toHaveBeenCalledTimes(2);
 act(()=>view.result.current.resetDefaults());expect(view.result.current.hours).toBe(1);
 await flush(HOUR);expect(start).toHaveBeenCalledTimes(3);
});
it('菜单保存的频率在重新打开后继续生效，手动模式保持暂停调度', async () => {
 const { view, start } = hook();
 await flush();
 act(() => view.result.current.setSchedule({ mode: 'manual', hours: 4 }));
 view.unmount();
 const reopened = hook();
 await flush(5 * HOUR);
 expect(start).toHaveBeenCalledTimes(1);
 expect(reopened.start).not.toHaveBeenCalled();
 expect(reopened.view.result.current).toMatchObject({ mode: 'manual', hours: 4 });
 act(() => reopened.view.result.current.setSchedule({ mode: 'auto', hours: 2 }));
 await flush();
 expect(reopened.start).toHaveBeenCalledTimes(1);
 await flush(HOUR);
 expect(reopened.start).toHaveBeenCalledTimes(1);
 await flush(HOUR);
 expect(reopened.start).toHaveBeenCalledTimes(2);
});
it('切到自动立刻捕第一次（时间 = 现在，四条默认规则），之后每隔所选时长一次，没到点不捕',async()=>{
 saveFishAuto({mode:'manual',hours:1,lastRunAt:null});
 const {start,view}=hook();await flush();start.mockClear();
 act(()=>view.result.current.setMode('manual'));
 act(()=>{view.result.current.setHours(2);});act(()=>{view.result.current.setMode('auto');});await flush();
 expect(start).toHaveBeenCalledTimes(1);
 const s=start.mock.calls[0][0] as any;expect(s.anchorMs).toBeUndefined();expect(s.algorithms.map((a:any)=>a.feature.id)).toEqual(['cbi2','cba','cbi2','cba']);expect(s.turnoverFloors).toHaveLength(3);expect(s.downwardWick).toEqual({enabled:true,hours:48,atrMultiple:3});
 expect(readFishAuto()).toMatchObject({mode:'auto',hours:2,lastRunAt:Date.now()});
 await flush(2*HOUR-60_000);expect(start).toHaveBeenCalledTimes(1);
 await flush(90_000);expect(start).toHaveBeenCalledTimes(2);
 expect(view.result.current.nextAt).toBe(readFishAuto().lastRunAt!+2*HOUR);
});
it('电脑睡眠 / 关着错过好几次：打开后只补一次；断网时等着，联网后马上捕；取数器忙时等它结束',async()=>{
 saveFishAuto({mode:'auto',hours:1,lastRunAt:Date.now()-5*HOUR});online=false;
 let busy=true;const {start,view}=hook(undefined,()=>busy);await flush(60_000);
 expect(start).not.toHaveBeenCalled();expect(view.result.current.online).toBe(false);
 online=true;await act(async()=>{window.dispatchEvent(new Event('online'));});await flush();
 expect(start).not.toHaveBeenCalled();expect(view.result.current.waiting).toBe(true);
 busy=false;await flush(1000);expect(start).toHaveBeenCalledTimes(1);
 await flush(30*60_000);expect(start).toHaveBeenCalledTimes(1);
});
it('同一台电脑开了两个标签页只有一个去捕；自动模式下手动点开始，下次从手动那次往后数',async()=>{
 saveFishAuto({mode:'auto',hours:1,lastRunAt:null});
 let release!:()=>void;const slow=vi.fn(()=>new Promise<void>(r=>{release=r;}));
 const a=hook(slow),b=hook(slow);await flush();
 expect(slow).toHaveBeenCalledTimes(1);
 await act(async()=>{release();});await flush();
 act(()=>{vi.setSystemTime(Date.now()+30*60_000);a.view.result.current.noteManualRun();});
 await flush(45*60_000);expect(slow).toHaveBeenCalledTimes(1);
 await flush(20*60_000);expect(slow).toHaveBeenCalledTimes(2);
});
it('设置拼不出来时不捕，写明原因，5 分钟后再试',async()=>{
 saveFishAuto({mode:'auto',hours:1,lastRunAt:null});
 const start=vi.fn(async()=>{});const view=renderHook(()=>useFishAutoScan({account:'a',selection:{exchanges:[],includeDuplicates:false},start,busy:()=>false}));await flush();
 expect(start).not.toHaveBeenCalled();expect(view.result.current.error).toContain('请至少选择一家交易所');
});
it('自动捕捞与「开始捕捞」按钮拼出的设置逐项相同',async()=>{
 vi.useRealTimers();
 const onStart=vi.fn();
 render(<FishPanel defaultAlgorithms={FISH_DEFAULT_ALGORITHMS} onRecombine={()=>true} signals={[]} progress={null} inputs={{time:'',threshold:''}} onInputsChange={()=>{}} selection={selection} onSelectionChange={()=>{}} onStart={onStart} onCancel={()=>{}} onJump={()=>{}} onDelete={()=>{}} onRate={()=>{}} jumpingSignalId={null} tradedDayIndex={new Set()} campaignDayIndex={new Set()}/>);
 openCaptureDialog();
 fireEvent.click(screen.getByLabelText('启用算法 3',{selector:'input'}));
 startCapture();await waitFor(()=>expect(onStart).toHaveBeenCalled());
 const built=buildFishScanSettings({cards:readFishCards(),defs:DEFS,combination:'and',selection,time:''});
 expect(built.settings).toEqual(onStart.mock.calls[0][0]);
});
it('后台标签页里逐币让出不走计时器（不受浏览器节流），前台照旧',async()=>{
 const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(true);
 let done=false;void fishDelay(0,new AbortController().signal).then(()=>{done=true;});
 await vi.waitFor(()=>expect(done).toBe(true));
 hidden.mockReturnValue(false);done=false;void fishDelay(0,new AbortController().signal).then(()=>{done=true;});
 await Promise.resolve();expect(done).toBe(false);await flush(1);expect(done).toBe(true);
});

it('a legacy custom coverage stays independent from the automatic interval and is read on each run',async()=>{
 const {saveFishLookback}=await import('@/lib/fish/lookback');const {start,view}=hook();await flush();
 expect((start.mock.calls[0][0] as any).lookbackHours).toBe(1);
 saveFishLookback(2);await flush(HOUR+1000);
 expect((start.mock.calls.at(-1)![0] as any).lookbackHours).toBe(2);expect(view.result.current.hours).toBe(1);
});

it('a coverage-only account update preserves the current manual mode and automatic interval',async()=>{
 const saved={version:1,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}}],
  combination:'and',lookbackHours:24,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection,auto:{mode:'auto',hours:1}};
 const key='sim_anon_'+FISH_ACCOUNT_SETTINGS_KEY;
 writePersistedStateRaw(key,JSON.stringify(saved));
 const {view}=hook();await flush();
 act(()=>{view.result.current.setMode('manual');view.result.current.setHours(2);});
 act(()=>{writePersistedStateRaw(key,JSON.stringify({...saved,lookbackHours:1}));notifyPersistedStateHydrated(key);});
 await flush();
 expect(view.result.current).toMatchObject({mode:'manual',hours:2});
});

it('reads the confirmed entry filters on the next automatic run, including disabling them again',async()=>{
  const {initialCaptureFlow}=await import('@/lib/fish/captureFlowSettings');
  const flow={...initialCaptureFlow,ctba:true,coins:7,minutes:120,crowd:true};
  const profile={version:1,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}}],
    combination:'and',lookbackHours:24,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection};
  const key=getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY;
  const {start}=hook();
  await flush();
  expect(start.mock.calls[0][0]).not.toHaveProperty('flow');
  writePersistedStateRaw(key,JSON.stringify({...profile,flow}));
  await flush(HOUR);
  expect(start.mock.calls[1][0]).toMatchObject({flow});
  writePersistedStateRaw(key,JSON.stringify(profile));
  await flush(HOUR);
  expect(start.mock.calls[2][0]).not.toHaveProperty('flow');
});

it('同币连续间隔在未设置时，自动扫描采用新默认 12 小时',async()=>{
 const {start}=hook();
 await flush();
 expect(start.mock.calls[0][0]).toMatchObject({continuityGapHours:12});
});

it('同币连续间隔随定时捕捞每轮重新读取，零值有效',async()=>{
 const profile={version:1,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}}],
   combination:'and',lookbackHours:1,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection};
 const key=getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY;
 writePersistedStateRaw(key,JSON.stringify({...profile,continuityGapHours:168}));
 const {start}=hook();
 await flush();
 expect(start.mock.calls[0][0]).toMatchObject({continuityGapHours:168});
 writePersistedStateRaw(key,JSON.stringify({...profile,continuityGapHours:0}));
 await flush(HOUR);
 expect(start.mock.calls[1][0]).toMatchObject({continuityGapHours:0});
});

it('定时捕捞读取角色间交集，只计启用角色，旧配置恢复并集',async()=>{
 const roles=['a','b','c'].map(id=>({id,name:id,combination:'or'}));
 const cards=roles.map(({id})=>({id,role:id,featureId:'cbi2',enabled:id!=='c',pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}}));
 const profile={version:1,cards,roles,combination:'and',lookbackHours:1,lookbackFollowsInterval:true,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection,auto:{mode:'auto',hours:1}};
 const key=getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY;
 writePersistedStateRaw(key,JSON.stringify({...profile,roleJoin:'and'}));
 const {start}=hook();
 await flush();
 const groups=[{name:'a',members:[0],mode:'or'},{name:'b',members:[1],mode:'or'}];
 expect((start.mock.calls[0][0] as FishScanSettings).combination).toEqual({roleJoin:'and',roles:groups});
 act(()=>{writePersistedStateRaw(key,JSON.stringify(profile));notifyPersistedStateHydrated(key);});
 await flush(HOUR);
 expect((start.mock.calls[1][0] as FishScanSettings).combination).toEqual({roles:groups});
});

it('reads the latest saved wick and turnover settings on the next automatic scan', async () => {
 const {start}=hook();
 await flush();
 expect(start).toHaveBeenCalledTimes(1);
 const rule={enabled:true,hours:.2,atrMultiple:4.2};
 const turnover=readCaptureTurnoverSettings();
 turnover.floors[0].min=2_000_000;
 act(()=>{
   saveFishDownwardWick(rule);
   writePersistedStateRaw(getUserPrefix()+FISH_CAPTURE_TURNOVER_KEY,JSON.stringify(turnover));
 });
 await flush(HOUR);
 expect(start).toHaveBeenCalledTimes(2);
 expect(start.mock.calls[1][0]).toMatchObject({downwardWick:rule,lookbackHours:1,turnoverFloors:turnover.floors});
});

it('retains an explicitly saved five-minute interval after a late account restore', async () => {
  const {view}=hook();
  await flush();
  act(()=>view.result.current.setSchedule({mode:'auto',hours:5/60}));
  const profile={version:1,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}}],
    combination:'and',lookbackHours:1,lookbackFollowsInterval:true,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection,auto:{mode:'auto',hours:1}};
  const key=getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY;
  act(()=>{writePersistedStateRaw(key,JSON.stringify(profile),{source:'remote'});notifyPersistedStateHydrated(key);});
  await flush();
  expect(view.result.current.hours).toBe(5/60);
  view.unmount();
  const reopened=hook();
  await flush(5*60_000);
  expect(reopened.start.mock.calls[0][0]).toMatchObject({lookbackHours:5/60});
});

it('两次五分钟收盘之间不重复全扫，忙过三个收盘也只补一次',async()=>{
  const interval=300000, boundary=Date.now()+interval;
  vi.setSystemTime(boundary-90000);
  saveFishAutoSchedule({mode:'auto',hours:0.5/60});
  let busy=false;
  const start=vi.fn(async()=>({...initialFishProgress(),status:'complete' as const,total:3,done:3,anchorMs:Date.now()}));
  const h=renderHook(()=>useFishAutoScan({account:'a',selection,start,busy:()=>busy}));
  await flush();expect(start).toHaveBeenCalledTimes(1);
  expect(h.result.current.nextAt).toBe(boundary+1000);
  await flush(90000);expect(start).toHaveBeenCalledTimes(1);
  busy=true;await flush(2*interval+2000);expect(start).toHaveBeenCalledTimes(1);
  busy=false;await flush(1000);expect(start).toHaveBeenCalledTimes(2);
  expect(h.result.current.nextAt).toBe(boundary+3*interval+1000);
});

it.each([0.5,1,2,3,5,15,7.5] as const)('uses the chosen %s minute interval after reopening and keeps a legacy hours fallback', async minutes => {
  const schedule = {mode:'auto' as const,hours:minutes/60};
  expect(fishAutoAccountSchedule(schedule,{mode:'auto',hours:1})).toEqual({mode:'auto',hours:1,intervalMinutes:minutes});
  const {view}=hook();
  await flush();
  act(()=>view.result.current.setSchedule(schedule));
  view.unmount();
  const reopened=hook();
  await flush(minutes*60_000-1);
  expect(reopened.start).not.toHaveBeenCalled();
  await flush(1);
  expect(reopened.start).toHaveBeenCalledOnce();
  expect(reopened.view.result.current.hours).toBe(minutes/60);
  expect(reopened.start.mock.calls[0][0]).toMatchObject({lookbackHours:minutes/60});
});

it('waits through a real capture cooldown, preserves the missed window across mounts and then resumes the normal cadence', async () => {
 const anchor = Date.now();
 const start = vi.fn(async (_settings: FishScanSettings) => {
  if (start.mock.calls.length === 1) {
   noteBinanceRateLimit(new Response('{}', {status: 429, headers: {'Retry-After': '93'}}));
   return {...initialFishProgress(), status: 'aborted' as const, error: '币安 HTTP 429'};
  }
  return {...initialFishProgress(), status: 'complete' as const};
 });
 const a = renderHook(() => useFishAutoScan({account: 'a', selection, start, busy: () => false}));
 await flush();
 expect(start).toHaveBeenCalledTimes(1);
 expect(a.result.current.cooldownUntil).toBe(anchor + 93_000);
 expect(readFishAuto().retry).toEqual({anchorMs: anchor, until: anchor + 93_000});
 a.unmount();
 const b = renderHook(() => useFishAutoScan({account: 'a', selection, start, busy: () => false}));
 await flush(92_999);
 expect(start).toHaveBeenCalledTimes(1);
 await flush(1);
 expect(start).toHaveBeenCalledTimes(2);
 expect(start.mock.calls[1][0]).toMatchObject({anchorMs: anchor});
 expect(readFishAuto().retry).toBeUndefined();
 expect(b.result.current.nextAt).toBe(anchor + 93_000 + HOUR);
});

it('remembers an in-flight cooldown across reopening and ignores the old page cancelling its scan', async () => {
  const anchor = Date.now(), until = anchor + 63_000;
  let finish!: () => void;
  const view = renderHook(() => useFishAutoScan({account:'a', selection, busy:() => false,
    start: async (_settings, report) => {
      report?.({...initialFishProgress(), anchorMs:anchor, cooldownUntil:until});
      await new Promise<void>(resolve => { finish = resolve; });
      return {...initialFishProgress(), status:'cancelled'};
    },
  }));
  await flush();
  expect(readFishAuto().retry).toEqual({anchorMs:anchor, until});
  view.unmount();
  finish();
  await flush();
  const reopened = hook();
  await flush(62_999);
  expect(reopened.start).not.toHaveBeenCalled();
  await flush(1);
  expect(reopened.start.mock.calls[0][0]).toMatchObject({anchorMs:anchor});
  expect(readFishAuto().retry).toBeUndefined();
});
it('连续捕捞间隔 3 小时，跟随频率在 10:00、10:02、10:04 扫描，重开后忽略旧的 5 分钟收盘闹钟',async()=>{
  const ten=Date.UTC(2026,9,21,2), hours=2/60;
  vi.setSystemTime(ten);
  const profile={version:1,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}}],
    combination:'or',continuityGapHours:3,lookbackHours:1,lookbackFollowsInterval:true,
    downwardWick:{enabled:false,hours:12,atrMultiple:2},selection,auto:{mode:'auto',hours:1,intervalMinutes:2}};
  writePersistedStateRaw(getUserPrefix()+FISH_ACCOUNT_CONTINUITY_KEY,JSON.stringify(profile));
  const scans:number[]=[];
  const start=vi.fn(async (_settings:FishScanSettings)=>{
    scans.push(Date.now());
    return {...initialFishProgress(),status:'complete' as const,total:3,done:3,anchorMs:Date.now()};
  });
  const mount=()=>renderHook(()=>useFishAutoScan({account:'a',selection,start,busy:()=>false}));
  const first=mount();
  await flush();
  expect(start.mock.calls[0][0]).toMatchObject({lookbackHours:hours,continuityGapHours:3});
  expect(first.result.current.nextAt).toBe(ten+120000);
  await flush(120000);
  expect(scans).toEqual([ten,ten+120000]);
  first.unmount();
  saveFishAuto({...readFishAuto(),nextCandle:{at:ten+301000,intervalHours:hours}});
  const reopened=mount();
  await flush(119999);
  expect(reopened.result.current.nextAt).toBe(ten+240000);
  expect(scans).toHaveLength(2);
  await flush(1);
  expect(scans).toEqual([ten,ten+120000,ten+240000]);
  expect(readFishAuto().nextCandle).toBeUndefined();
});

it('固定两分钟窗口每114秒扫描，忽略旧收盘闹钟，阻塞后只补当前轮且记录时间',async()=>{
 const profile={version:1,cards:[{id:'first',featureId:'cbi2',enabled:true,pref:{statistic:'结果',direction:'>',threshold:'0.04',constraints:[]}}],
  combination:'or',lookbackHours:2/60,lookbackFollowsInterval:false,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection,auto:{mode:'auto',hours:1,intervalMinutes:1.9}};
 writePersistedStateRaw(getUserPrefix()+FISH_ACCOUNT_SETTINGS_KEY,JSON.stringify(profile));
 const now=Date.now();
 saveFishAuto({mode:'auto',hours:1.9/60,lastRunAt:now-114000,nextCandle:{at:now+300000,intervalHours:1.9/60}});
 let busy=false;
 const start=vi.fn(async(_settings:FishScanSettings)=>({...initialFishProgress(),status:'complete' as const,total:515,done:515,anchorMs:Date.now()}));
 const h=renderHook(()=>useFishAutoScan({account:'a',selection,start,busy:()=>busy}));
 await flush();expect(start).toHaveBeenCalledOnce();
 for(let i=1;i<=4;i++){
  await flush(113999);expect(start).toHaveBeenCalledTimes(i);
  await flush(1);expect(start).toHaveBeenCalledTimes(i+1);
 }
 busy=true;await flush(410000);expect(h.result.current.waitReason).toContain('取数器');
 busy=false;await flush(1000);
 expect(start).toHaveBeenCalledTimes(6);
 expect(start.mock.calls.at(-1)?.[0]).toMatchObject({lookbackHours:2/60});
 expect(start.mock.calls.at(-1)?.[0].anchorMs).toBeUndefined();
 const log=JSON.parse(localStorage.getItem(fishAutoKey()+'.audit')!);
 expect(log[0]).toMatchObject({done:515,interval:114000,status:'complete'});
 expect(log[0].started-log[0].planned).toBeGreaterThan(120000);
});

it('定时捕捞把趋势证据绑定给本角色，不计入主算法数，每轮按保存的设置重新编译',async()=>{
 const pref={statistic:'结果',direction:'>',threshold:'0.04',constraints:[]};
 const cards=[{id:'first',role:'a',featureId:'cbi2',enabled:true,pref}];
 const profile=(minimum:number)=>({version:1,cards,roles:[{name:'A',id:'a',combination:'and',evidence:{mode:'at-least',minimum,
   cards:['0.3','0.5'].map((threshold,i)=>({id:'ev'+i,enabled:true,featureId:'cbi2',pref:{...pref,threshold}}))}}],
   combination:'and',lookbackHours:1,lookbackFollowsInterval:true,downwardWick:{enabled:false,hours:12,atrMultiple:2},selection,auto:{mode:'auto',hours:1}});
 const key=getUserPrefix()+FISH_ACCOUNT_EVIDENCE_KEY;
 writePersistedStateRaw(key,JSON.stringify(profile(2)));
 const {start}=hook();
 await flush();
 const planned=()=>start.mock.calls.at(-1)![0] as FishScanSettings;
 expect(planned().algorithms).toHaveLength(1);
 expect(planned().combination).toMatchObject({roles:[{members:[0],requiresEvidence:true}]});
 expect(planned().algorithm?.trendEvidence).toMatchObject({required:2,algorithms:[{algorithm:{threshold:0.3}},{algorithm:{threshold:0.5}}]});
 const keys=planned().displayAlgorithmKeys;
 act(()=>{writePersistedStateRaw(key,JSON.stringify(profile(1)));notifyPersistedStateHydrated(key);});
 await flush(HOUR);
 expect(planned().algorithm?.trendEvidence?.required).toBe(1);
 expect(planned().displayAlgorithmKeys).not.toEqual(keys);
});

it('旧账号未显式保存间隔，有正在连续的命中时仍按两分钟重验',async()=>{
  const {CAPTURE_CHAIN_LIVE_LOGICAL_KEY,nextCaptureChainStore,saveCaptureChainStore}=await import('@/lib/fish/captureContinuity');
  const key='binance|crypto|AAAUSDT',now=Date.now(),hours=2/60;
  saveFishAutoSchedule({mode:'auto',hours});
  saveCaptureChainStore(getUserPrefix()+CAPTURE_CHAIN_LIVE_LOGICAL_KEY,nextCaptureChainStore(undefined,[],[key],now,[],12,{[key]:now}));
  const start=vi.fn(async()=>({...initialFishProgress(),status:'complete' as const,total:3,done:3,anchorMs:Date.now()}));
  const h=renderHook(()=>useFishAutoScan({account:'a',selection,start,busy:()=>false}));
  await flush();
  expect(h.result.current.nextAt).toBe(now+120000);
  await flush(120000);
  expect(start).toHaveBeenCalledTimes(2);
});

it('星标配置损坏时，定时捕捞不得回退到默认算法',async()=>{
 writePersistedStateRaw(getUserPrefix()+'fish-account-settings.v12','{}');
 const {start,view}=hook();
 await flush();
 expect(start).not.toHaveBeenCalled();
 expect(view.result.current.error).toContain('自动捕捞没开始');
});

it('星标模板 v18 从主算法目录另存、导入，再以账号 v12 定时执行保留同一组证据和剃刀',async()=>{
 const pref={statistic:'结果',direction:'>' as const,threshold:'0.04',constraints:[]};
 const evidence={mode:'and' as const,cards:[
  {id:'s',enabled:true,featureId:'state',pref:{...pref,statistic:'state',threshold:'0.60'}},
  {id:'v',enabled:true,featureId:'star-volume-1h-1m-v1',pref:{...pref,threshold:'1'}},
  {id:'r',enabled:false,featureId:'star-rise-6h-1m-v1',pref:{...pref,threshold:'0'}},
 ]};
 const frozen=freezeFishCaptureTemplate({
  cards:[{id:'first',role:'a',featureId:'cbi2',enabled:true,pref}],
  roles:[{name:'A',id:'a',combination:'and',evidence,razorId:'rs'}],
  razors:makeRazors([{id:'rs',name:'R',rules:[],gates:[
   {kind:'day-mdd-1m-v1',enabled:true,limit:{mode:'>',lower:12}},
   {kind:'day-gap-1m-v1',enabled:true,limit:{mode:'>',lower:5}},
  ]}],{}),
  selection,combination:'and',lookback:{hours:1,followsInterval:true},wick:{enabled:false,hours:12,atrMultiple:2},turnover:readCaptureTurnoverSettings(),
 },DEFS);
 const restored=JSON.parse(JSON.stringify(frozen));
 expect(captureTemplateVersion(restored)).toBe(18);
 validateFishCaptureTemplate(restored);
 expect(freezeFishCaptureTemplate(restored,[])).toEqual(frozen);
 const {cards,roles,razors,wick}=restored;
 const manual=buildFishScanSettings({cards,roles,razors,defs:[],combination:'and',selection,time:'',lookbackHours:1});
 expect(manual.error).toBeUndefined();
 writePersistedStateRaw(getUserPrefix()+'fish-account-settings.v12',JSON.stringify({
   version:1,cards,roles,razors,combination:'and',lookbackHours:1,lookbackFollowsInterval:true,downwardWick:wick,selection,auto:{mode:'auto',hours:1}
 }));
 const {start}=hook();await flush();
 expect(start).toHaveBeenCalledOnce();
 const actual=start.mock.calls[0][0] as FishScanSettings;
 expect(actual.algorithm).toEqual(manual.settings!.algorithm);
 expect(actual.algorithm?.trendEvidence).toMatchObject({mode:'and',required:2,algorithms:[{algorithm:{threshold:.6}},{algorithm:{threshold:1}}]});
 expect(actual.algorithm?.razor?.gates).toEqual(razors.plans[0].gates);
 roles[0].evidence.cards[2].pref.threshold='4';
 expect(()=>validateFishCaptureTemplate(restored)).toThrow(/指纹/);
});
