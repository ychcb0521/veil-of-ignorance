import {useState} from 'react';
import {BtcPhaseContext} from '../BtcSignalPhase';
import {MiningPhaseContext,type MiningPhase} from '../MiningPhaseFilter';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {FishLocalResultFiles,MiningSnapshotDirectory,useOpenLocalResult} from '../FishLocalResultFiles';
const mock=vi.hoisted(()=>({folder:vi.fn(),index:vi.fn(),page:vi.fn(),cloud:vi.fn()}));
vi.mock('@/lib/fish/localMonitorFiles',()=>({monitorFolder:mock.folder,readBlock:vi.fn()}));
vi.mock('@/lib/fish/localResultFiles',()=>({localScopeName:{filter:'过滤库',mining:'捕捞库'},resultIndex:mock.index,resultPage:mock.page}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{from:()=>{const chain={select:()=>chain,eq:()=>chain,abortSignal:()=>chain,maybeSingle:mock.cloud};return chain;}}}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.clearAllMocks();});

function Load({revision,onFallback}:{revision:string;onFallback:()=>void}){
  const open=useOpenLocalResult();
  return <button onClick={()=>{if(!open('round',{filter:revision},1))onFallback();}}>载入所选目录</button>;
}

it('本机捕捞归档可按周期搜索后续页，并切换回全部',async()=>{
 vi.stubGlobal('showDirectoryPicker',vi.fn());
 mock.cloud.mockRejectedValue(Error('offline'));
 const file=new File([],'fixture');
 mock.folder.mockResolvedValue({queryPermission:async()=>'granted',requestPermission:async()=>'granted',getFileHandle:async()=>({getFile:async()=>file})});
 mock.index.mockResolvedValue({owner:'one',scope:'mining',savedAt:1,revisions:{mining:'v1'},revision:'v1',
   groups:[{id:'round',title:'BSS',count:33,data:'body',pages:[[],[]]}]});
 mock.page.mockImplementation(async (_file,_group,p)=>Array.from({length:p?1:32},(_,i)=>{
   const time=p*32+i;return {time,symbol:'COIN'+time,summary:'',record:{id:String(time)}};
 }));
 function Preview(){
   const open=useOpenLocalResult();
   return <button onClick={()=>open('round',{mining:'v1'},33)}>查看目录</button>;
 }
 function Library(){
   const [phase,setPhase]=useState<MiningPhase>('进场期');
   return <MiningPhaseContext.Provider value={{phase,setPhase}}><FishLocalResultFiles owner="one" scope="mining" active>
     {toolbar=><>{toolbar}<Preview/></>}
   </FishLocalResultFiles></MiningPhaseContext.Provider>;
 }
 render(<BtcPhaseContext.Provider value={time=>time===32?'进场期':'退场期'}><Library/></BtcPhaseContext.Provider>);
 await screen.findByText(/BSS/);
 fireEvent.click(screen.getByText('查看目录'));
 await screen.findByText('COIN32');
 expect(screen.queryByText('COIN0')).toBeNull();
 fireEvent.change(screen.getByRole('combobox',{name:'场外周期'}),{target:{value:'—'}});
 await screen.findByText('所选目录没有符合该场外周期的记录');
 fireEvent.change(screen.getByRole('combobox',{name:'场外周期'}),{target:{value:''}});
 await screen.findByText('COIN0');
});

it('restores the shared folder while offline and only substitutes a verified matching revision for the normal directory',async()=>{
  vi.stubGlobal('showDirectoryPicker',vi.fn());
  mock.cloud.mockRejectedValue(Error('offline'));
  const file=new File([],'snapshot');
  const handle={queryPermission:async()=>'granted',requestPermission:async()=>'granted',getFileHandle:vi.fn(async()=>({getFile:async()=>file}))};
  mock.folder.mockResolvedValue(handle);
  mock.index.mockResolvedValue({owner:'one',scope:'filter',savedAt:1,revisions:{filter:'f1'},revision:'f1',
    groups:[{id:'round',title:'本机轮次',count:1,data:'body',pages:[[0,1,'digest']]}]});
  mock.page.mockResolvedValue([{time:1,symbol:'TEST',summary:'满足',record:{id:'signal-one'}}]);
  const fallback=vi.fn();
  const view=(revision:string)=><FishLocalResultFiles owner="one" scope="filter" active>{toolbar=><>{toolbar}<Load revision={revision} onFallback={fallback}/></>}</FishLocalResultFiles>;
  const ui=render(view('older'));
  await screen.findByText(/本机轮次/);
  expect(mock.folder).toHaveBeenCalledWith('one');
  fireEvent.click(screen.getByText('载入所选目录'));
  expect(fallback).toHaveBeenCalledOnce();
  expect(handle.getFileHandle).not.toHaveBeenCalled();
  ui.rerender(view('f1'));
  fireEvent.click(screen.getByText('载入所选目录'));
  await waitFor(()=>expect(screen.getByRole('dialog')).toBeInTheDocument());
  fireEvent.click(await screen.findByText('TEST'));
  expect(screen.getByText(/signal-one/)).toBeInTheDocument();
  expect(handle.getFileHandle).toHaveBeenCalledOnce();
});

it('lists the mining index before folder permission and reads the clicked archive only',async()=>{
  vi.stubGlobal('showDirectoryPicker',vi.fn());
  const group={id:'custom',title:'ADX-自制',count:1,data:'signed.vlib',pages:[[]]};
  const index={owner:'one',scope:'mining',savedAt:1,revision:'local-v1',groups:[group]};
  const handle={queryPermission:async()=>'prompt',requestPermission:vi.fn(async()=>'granted'),
    getFileHandle:vi.fn(async()=>({getFile:async()=>new File([],'signed.vlib')}))};
  mock.cloud.mockResolvedValue({data:{value:index}});
  mock.folder.mockResolvedValue(handle);
  mock.index.mockResolvedValue(index);
  mock.page.mockResolvedValue([{time:1,symbol:'SIGNED',summary:'命中',record:{id:'s1'}}]);
  render(<FishLocalResultFiles owner="one" scope="mining" active>{toolbar=><>{toolbar}
    <MiningSnapshotDirectory query="ADX"><p>原始库</p></MiningSnapshotDirectory></>}</FishLocalResultFiles>);
  const row=await screen.findByRole('button',{name:/ADX-自制/});
  expect(screen.queryByText('原始库')).toBeNull();
  expect(mock.page).not.toHaveBeenCalled();
  fireEvent.click(row);
  await screen.findByText('SIGNED');
  expect(handle.requestPermission).toHaveBeenCalledOnce();
  expect(handle.getFileHandle).toHaveBeenCalledWith('signed.vlib');
});
