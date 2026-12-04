import { MiningPhaseContext, MiningPhaseSelect, useMiningPhaseMatch } from './MiningPhaseFilter';
import { BtcSignalPhase } from './BtcSignalPhase';
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {monitorFolder,readBlock,type MonitorFolder} from '@/lib/fish/localMonitorFiles';
import {localScopeName,resultIndex,resultPage,type DiskResultRow,type LocalResultIndex,type ResultDirectory} from '@/lib/fish/localResultFiles';
import type {BrowseScope} from '@/lib/fish/libraryBrowse';
import {formatUTC8} from '@/lib/timeFormat';
import {supabase} from '@/integrations/supabase/client';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from './ui/dialog';

const link='text-xs text-primary underline';
const message=(e:unknown)=>e instanceof Error?e.message:'读取本机归档失败';
type Selection={group:ResultDirectory;file:File};
type Header=Pick<LocalResultIndex,'owner'|'scope'|'savedAt'|'revision'|'source'> & {groups:Pick<ResultDirectory,'id'|'title'|'count'|'parent'|'data'>[]};

type SnapshotBrowser = {
  catalog?: Header;
  pending: boolean;
  failed: boolean;
  retry: () => void;
  hidden?: (id: string) => boolean;
  openGroup: (group: Header['groups'][number]) => void;
};
const SnapshotContext = createContext<SnapshotBrowser | undefined>(undefined);

export function MiningSnapshotDirectory({query,children}:{query:string;children:ReactNode}){
  const snapshot = useContext(SnapshotContext);
  const [original,setOriginal] = useState(false);
  if (!snapshot) return <>{children}</>;
  const {catalog,pending,failed,retry,hidden,openGroup} = snapshot;
  if (original) return <><button className={link} onClick={()=>setOriginal(false)}>返回本机明细目录</button>{children}</>;
  if (!catalog && !pending && !failed) return <>{children}</>;
  const needle=query.trim().toLowerCase();
  const groups=catalog?.groups.filter(g=>!hidden?.(g.id)&&(!g.parent||!hidden?.(g.parent))&&g.title.toLowerCase().includes(needle));
  return <section className="space-y-2">
    {catalog ? <>
      <p className="text-xs text-muted-foreground">归档目录 · {formatUTC8(catalog.savedAt)} · {groups?.length} 项</p>
      {!groups?.length&&<p>没有匹配的归档目录</p>}
      {groups?.map(g=><button type="button" key={g.id} onClick={()=>openGroup(g)}
        className="flex w-full justify-between rounded border p-2 text-left text-xs hover:bg-muted">
        <span>{g.title}</span><span>{g.count} 条</span>
      </button>)}
    </> : <p role="status" className="text-xs">{pending?'正在读取账号归档目录…':'账号归档目录暂时无法读取。'} 可授权本机目录直接查看。</p>}
    {failed&&<button className={link} onClick={retry}>重读账号归档目录</button>}
    <button className={link+' block'} onClick={()=>setOriginal(true)}>查看原始库目录及导入操作</button>
  </section>;
}

function ResultPages({group,file,mining}:Selection & {mining:boolean}){
  const control=useContext(MiningPhaseContext);
  const phase=mining ? control?.phase??'' : '';
  const match=useMiningPhaseMatch(phase);
  return <>
    {mining&&<MiningPhaseSelect/>}
    <ResultPageList key={phase} group={group} file={file} mining={mining} match={match}/>
  </>;
}

type PhaseMatch = (time: number) => boolean;

function ResultPageList({group,file,mining,match}:Selection & {mining:boolean;match?:PhaseMatch}){
  const grid = mining ? 'grid-cols-[1fr_2fr_2fr_60px]' : 'grid-cols-[1fr_2fr_2fr]';
  const rowHeight = 36;
  const pageSize = 32;
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState<{page:number; match?:PhaseMatch; rows:DiskResultRow[]; count:number}>();
  const [detail,setDetail]=useState<unknown>(),[issue,setIssue]=useState('');
  const cursor=useRef<{match?:PhaseMatch; next:number; positions:number[]}>({next:0,positions:[]});
  const count=match ? (loaded?.match===match ? loaded.count : 0) : group.count;
  useEffect(()=>{
    let active=true;
    setIssue('');
    async function load(){
      if(!match){
        const pages=[page,page+1].filter(i=>i<group.pages.length);
        const batches=await Promise.all(pages.map(i=>resultPage(file,group,i)));
        if(active)setLoaded({page,rows:batches.flat(),count:group.count});
        return;
      }
      if(cursor.current.match!==match)cursor.current={match,next:0,positions:[]};
      const index=cursor.current;
      const start=page*pageSize, end=start+2*pageSize;
      // Keep only the offsets of matches. Read ahead just far enough to fill the window.
      while(index.positions.length<end && index.next<group.pages.length){
        const sourcePage=index.next;
        const batch=await resultPage(file,group,sourcePage);
        if(!active)return;
        batch.forEach((row,i)=>{if(match(row.time))index.positions.push(sourcePage*pageSize+i);});
        index.next++;
      }
      const visible=index.positions.slice(start,end);
      const pages=[...new Set(visible.map(i=>Math.floor(i/pageSize)))];
      const batches=await Promise.all(pages.map(i=>resultPage(file,group,i)));
      if(!active)return;
      const byPage=new Map(pages.map((number,i)=>[number,batches[i]]));
      setLoaded({page,match,count:index.positions.length,rows:visible.map(i=>byPage.get(Math.floor(i/pageSize))![i%pageSize])});
    }
    void load().catch(e=>{if(active)setIssue(message(e));});
    return ()=>{active=false;};
  },[file,group,page,match]);
  return <>
    <button type="button" className={link+' self-start'} onClick={()=>void readBlock(file,group.settings).then(setDetail,e=>setIssue(message(e)))}>查看归档设置</button>
    {issue&&<p role="alert">{issue}</p>}
    <div className={`grid ${grid} px-2 text-xs`}><span>标的</span><span>信号时间（北京时间）</span><span>记录</span>{mining&&<span>场外周期</span>}</div>
    <div className="relative h-72 shrink-0 overflow-y-auto border-y" onScroll={e=>setPage(Math.floor(e.currentTarget.scrollTop/(rowHeight*pageSize)))}>
      <div className="relative" style={{height:rowHeight*count}}>
        {loaded?.page===page&&loaded.match===match&&loaded.rows.map((r,i)=><button key={page*pageSize+i} type="button"
          className={`absolute grid w-full ${grid} items-center border-b px-2 text-left text-xs hover:bg-muted`}
          style={{height:rowHeight,top:(page*pageSize+i)*rowHeight}} onClick={()=>setDetail(r.record)}>
          <span>{r.symbol}</span><span>{formatUTC8(r.time)}</span><span className="truncate" title={r.summary}>{r.summary}</span>
          {mining&&<BtcSignalPhase timeMs={r.time}/>}
        </button>)}
      </div>
    </div>
    {match&&!issue&&loaded?.match!==match&&<p role="status">正在按信号时间筛选本机目录…</p>}
    {match&&loaded?.match===match&&!count&&<p>所选目录没有符合该场外周期的记录</p>}
    {detail!=null&&<div className="min-h-0 overflow-auto"><button className={link} onClick={()=>setDetail(undefined)}>收起详情</button><pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(detail,null,2)}</pre></div>}
  </>;
}

// All four libraries share the account-scoped directory handle originally used by the monitor.
const DiskAction=createContext<{action:(id:string)=>ReactNode;open:(id:string,revisions?:Record<string,string>,count?:number)=>boolean}>({action:()=>null,open:()=>false});
export function LocalResultAction({id}:{id:string}){return <>{useContext(DiskAction).action(id)}</>;}
export function useOpenLocalResult(){return useContext(DiskAction).open;}
export function FishLocalResultFiles({owner,scope,active,hidden,children}:{owner:string;scope:BrowseScope;active:boolean;
  hidden?:(id:string)=>boolean;children:(toolbar:ReactNode)=>ReactNode}){
  const [disk,setDisk]=useState<LocalResultIndex>(),[cloud,setCloud]=useState<Header>();
  const [folder,setFolder]=useState<MonitorFolder>(),[locked,setLocked]=useState(false);
  const [selected,setSelected]=useState<Selection>(),[issue,setIssue]=useState('');
  const epoch=useRef(0);
  const [attempt,setAttempt]=useState(0);
  const [headerState,setHeaderState]=useState<'loading'|'ready'|'failed'>('loading');
  const picker=(window as Window & {showDirectoryPicker?:(o:{mode:'read'})=>Promise<MonitorFolder>}).showDirectoryPicker;
  useEffect(()=>{
    const id=++epoch.current;
    setSelected(undefined);setDisk(undefined);setFolder(undefined);setLocked(false);setIssue('');
    if(!active||!picker)return;
    void (async()=>{
      const handle=await monitorFolder(owner);
      if(!handle||id!==epoch.current)return;
      setFolder(handle);
      const allowed=await handle.queryPermission({mode:'read'})==='granted';
      if(id!==epoch.current)return;
      setLocked(!allowed);
      if(allowed){const index=await resultIndex(handle,owner,scope);if(id===epoch.current)setDisk(index);}
    })().catch(e=>{if(id===epoch.current)setIssue(message(e));});
    return ()=>{epoch.current++;};
  },[owner,scope,picker,active]);
  useEffect(()=>{
    if(!active)return;
    const ctrl=new AbortController();
    setHeaderState('loading');
    const timer=setTimeout(()=>{ctrl.abort();setHeaderState('failed');},15000);
    void (async()=>{
      const {data,error}=await supabase.from('user_sim_state').select('value').eq('user_id',owner)
        .eq('key','idb:fish-local-result-directory-v1/'+scope).abortSignal(ctrl.signal).maybeSingle();
      if(ctrl.signal.aborted)return;
      if(error)throw error;
      setHeaderState('ready');
      const h=data?.value as unknown as Header;
      if(h?.owner===owner && h.scope===scope && Number.isSafeInteger(h.savedAt) && Array.isArray(h.groups) &&
          h.groups.every(g=>g && typeof g.id==="string" && typeof g.title==="string" && Number.isSafeInteger(g.count) && typeof g.data==="string"))setCloud(h);
    })().catch(()=>{if(!ctrl.signal.aborted)setHeaderState('failed');}).finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);ctrl.abort();};
  },[owner,scope,active,attempt]);
  async function bind(reuse:boolean){
    const generation=++epoch.current;
    setIssue('');
    try{
      const handle=reuse&&folder?folder:await picker!.call(window,{mode:'read'});
      if(reuse&&await handle.requestPermission({mode:'read'})!=='granted')throw Error('请允许查看本机归档文件夹。');
      const index=await resultIndex(handle,owner,scope);
      if(!index)throw Error('所选目录没有当前账号的'+localScopeName[scope]+'索引。');
      if(generation!==epoch.current)return;
      await monitorFolder(owner,handle);
      if(generation===epoch.current){setFolder(handle);setDisk(index);setLocked(false);return {handle,index};}
    }catch(e){if(generation===epoch.current&&(e as Error).name!=='AbortError')setIssue(message(e));}
  }
  async function show(group:ResultDirectory){
    const generation=++epoch.current;
    try{
      if(!folder||await folder.requestPermission({mode:'read'})!=='granted')throw Error('请先授权查看本机归档文件夹。');
      const file=await (await folder.getFileHandle(group.data)).getFile();
      if(generation===epoch.current){setSelected({group,file});setIssue('');}
    }catch(e){if(generation===epoch.current)setIssue(message(e));}
  }
  const find=(id:string,fromSnapshot:boolean)=>{
    const group=disk?.groups.find(g=>g.id===id);
    const matching=!cloud||cloud.groups.some(g=>g.id===id&&g.data===group?.data);
    return active&&!locked&&(fromSnapshot||matching)?group:undefined;
  };
  const action=(id:string,fromSnapshot=false)=>{
    const group=find(id,fromSnapshot);
    return group?<button className={link+' shrink-0 px-2'} onClick={()=>void show(group)}>{fromSnapshot?'打开本机明细':'打开本机快照'}</button>:null;
  };
  const catalog=cloud??disk;
  async function openGroup(entry:Header['groups'][number]){
    setIssue('');
    let handle=folder, index=disk;
    if(!handle||!index||locked){
      if(!picker){setIssue('请在支持本机文件夹授权的浏览器中打开明细。');return;}
      const access=await bind(!!folder);
      if(!access)return;
      handle=access.handle;index=access.index;
    }
    const group=index.groups.find(g=>g.id===entry.id&&g.data===entry.data&&g.count===entry.count);
    if(!group){setIssue('本机文件夹与所选目录版本不符，请更换文件夹或重读本机目录。');return;}
    const generation=++epoch.current;
    try{
      const file=await (await handle.getFileHandle(group.data)).getFile();
      if(generation===epoch.current)setSelected({group,file});
    }catch(e){if(generation===epoch.current)setIssue(message(e));}
  }
  const toolbar=active&&(picker||catalog)&&<div className="max-h-44 shrink-0 space-y-1 overflow-auto text-xs">{picker&&<button className={link} onClick={()=>void bind(!!folder)}>
      {folder?(locked?'授权本机目录':'重读本机目录'):'绑定本机'+localScopeName[scope]}</button>}
      {folder&&<button className={link+' ml-3'} onClick={()=>void bind(false)}>更换文件夹</button>}
      {issue&&<p role="alert">{issue}</p>}
      {catalog&&<details><summary className="cursor-pointer">本机归档{scope==='screen'&&catalog.source==='v5'?' · v5 历史筛选':''} · {formatUTC8(catalog.savedAt)}</summary>
        {catalog.groups.filter(g=>!hidden?.(g.id)&&(!g.parent||!hidden?.(g.parent))).map(g=><div className={g.parent?'pl-4':''} key={g.id}>{g.title} · {g.count} 条 {action(g.id,!cloud)}</div>)}
        {(!disk||locked)&&<p>{picker?'请绑定或授权保存明细的文件夹。':'请在支持本机目录授权的浏览器中打开明细。'}</p>}
        {disk&&cloud&&disk.revision!==cloud.revision&&<details><summary>查看本机其他版本 · {formatUTC8(disk.savedAt)}</summary>
          {disk.groups.filter(g=>!hidden?.(g.id)&&(!g.parent||!hidden?.(g.parent))).map(g=><div key={g.id}>{g.title} · {g.count} 条 {action(g.id,true)}</div>)}</details>}</details>}
    </div>;
  return <DiskAction.Provider value={{action,open:(id,revisions,count)=>{const group=find(id,false);const archived=group?.revisions??disk?.revisions;if(!group||!archived||!revisions||group.count!==count||
      !Object.keys(revisions).length||!Object.entries(revisions).every(([k,v])=>archived[k]===v))return false;void show(group);return true;}}}>
    <SnapshotContext.Provider value={scope==='mining'?{catalog,pending:headerState==='loading',failed:headerState==='failed',retry:()=>setAttempt(n=>n+1),hidden,openGroup}:undefined}>
      {children(toolbar)}
    </SnapshotContext.Provider>
    {selected&&<Dialog open onOpenChange={open=>{if(!open)setSelected(undefined);}}><DialogContent className="flex max-h-[85dvh] max-w-3xl flex-col">
      <DialogHeader><DialogTitle>{selected.group.title}</DialogTitle><DialogDescription>{selected.group.count} 条本机记录 · {disk&&formatUTC8(disk.savedAt)} 归档</DialogDescription></DialogHeader>
      <ResultPages key={selected.group.data} mining={scope==='mining'} {...selected}/></DialogContent></Dialog>}
  </DiskAction.Provider>;
}
