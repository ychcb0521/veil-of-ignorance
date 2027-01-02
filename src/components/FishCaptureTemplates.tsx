import {BEST_CAPTURE,BEST_NAME,BEST_55_NAME,bestCapture,bestCapture55} from '@/lib/fish/best2026';
import { FishTemplateImport } from './FishTemplateImport';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bookmark, BookmarkPlus, Download, Trash2 } from 'lucide-react';
import { downloadTextFile, safeExportFileName } from '@/lib/downloadTextFile';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { persistFishAccountPreference } from '@/hooks/useFishAccountSettings';
import { hydrateSimState } from '@/lib/simStateSync';
import { subscribePersistedStateHydration } from '@/lib/persistedStateStorage';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { FISH_CAPTURE_TEMPLATES_KEY } from '@/lib/fish/accountSettings';
import { captureTemplateVersion, validateFishCaptureTemplate, readFishCaptureTemplates, type FishCaptureTemplateSettings } from '@/lib/fish/captureTemplates';

const action = 'inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 hover:bg-muted disabled:opacity-40';

interface Props {
  owner: string | null;
  children: ReactNode;
  actions: ReactNode;
  status: ReactNode;
  locked: boolean;
  snapshot(): FishCaptureTemplateSettings;
  apply(settings: FishCaptureTemplateSettings, standard?:boolean): Promise<void>;
}

const bar = 'sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 bg-popover px-4 py-2.5 text-[11px]';
export function FishCaptureTemplates(props:Props) {
  if(!props.owner) return <>{props.children}<div className={bar} data-settings-image-skip="">
    {props.status}{props.actions}
  </div></>;
  return <AccountTemplates {...props} owner={props.owner}/>;
}

function AccountTemplates({ owner, locked, snapshot, apply, children, actions, status }: Props & {owner:string}) {
  const [copyName,setCopyName]=useState<string|null>(null);
  const [copyId,setCopyId]=useState('');
  const [open, setOpen] = useState(false);
  const dialogSession = useRef(0);
  const [draft, setDraft] = useState<{ id: string; settings: FishCaptureTemplateSettings }>();
  const [name, setName] = useState('');
  const [catalog, setCatalog] = useState(() => readFishCaptureTemplates(owner));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const key = getUserPrefix(owner) + FISH_CAPTURE_TEMPLATES_KEY;
  useEffect(() => {
    const refresh = () => setCatalog(readFishCaptureTemplates(owner));
    const onStorage = (event: StorageEvent) => { if (event.key === key) refresh(); };
    window.addEventListener('storage', onStorage);
    const unsubscribe = subscribePersistedStateHydration(key, refresh);
    refresh();
    return () => { unsubscribe(); window.removeEventListener('storage', onStorage); };
  }, [key, owner]);

  useEffect(() => {
    if (getUserId() !== owner) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    void hydrateSimState(owner, [FISH_CAPTURE_TEMPLATES_KEY], controller.signal).finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [owner]);

  async function perform(task: () => Promise<void>) {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (getUserId() !== owner) throw Error('登录账号已切换，请重新打开捕捞设置');
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  const reset = (next: boolean) => {
    dialogSession.current++;
    setNotice('');
    setOpen(next);
    if (!next && !busy) {
      setDraft(undefined);
      setName('');
      setError('');
    }
  };
  const entries = catalog.flatMap(row => 'settings' in row && !row.deleted ? [row] : []).sort((a, b) => b.updatedAt - a.updatedAt);
  const reference=entries.find(row=>row.id===BEST_CAPTURE);
  const persistCopy=async(id:string,title:string,settings:FishCaptureTemplateSettings)=>{
    await persistFishAccountPreference(owner,FISH_CAPTURE_TEMPLATES_KEY,[
      ...readFishCaptureTemplates(owner).filter(row=>row.id!==id),
      {id,version:captureTemplateVersion(settings),name:title,updatedAt:Date.now(),settings}
    ]);
    setCatalog(readFishCaptureTemplates(owner));
    setNotice('模板已同步到账号');
  };
  const load=async(row:typeof entries[number],standard:boolean|'plus55'=false)=>{
    if(row.version!==captureTemplateVersion(row.settings)) throw Error('当前版本无法核验此模板');
    const session=dialogSession.current;
    if(standard){
      const verified=standard==='plus55'?await bestCapture55(row):await bestCapture(row);
      if(getUserId()!==owner||dialogSession.current!==session)return;
      await apply(verified,true);
    } else await apply(row.settings);
    if(session===dialogSession.current){setOpen(false);}
  };
  const saveCopy=()=>void perform(async()=>{
    const title=copyName?.trim();
    if(!title) throw Error('请填写模板名称');
    await persistCopy(copyId,title,snapshot());
    setCopyName(null);
  });
  return <>
    <div className="cook-template pb-2">
      <label className="fish-template-picker">
        <span className="font-medium">捕捞模板</span>
        <select className="min-w-0 rounded-md border bg-background px-2 py-1.5" disabled={busy||locked||copyName!==null}
          value="" onChange={event=>{
            const row=entries.find(entry=>entry.id===event.target.value);
            if(row && window.confirm(`载入「${row.name}」将替换并保存整套捕捞设置，继续吗？`)) void perform(()=>load(row));
          }}>
          <option disabled value="">选择要载入的模板</option>
          {entries.map(row=><option key={row.id} value={row.id}>{row.id!==BEST_CAPTURE&&row.name===BEST_NAME&&reference?'2026最优 · 同名副本':row.name}</option>)}
        </select>
      </label>
      {reference&&<button type="button" className={action} disabled={busy||locked||copyName!==null} onClick={()=>{
        if(window.confirm('载入并保存 2026最优捕捞设置？周期 114 秒，回看 2 分钟。'))void perform(()=>load(reference,true));
      }}>载入 2026最优</button>}
      {reference&&<button type="button" className={action} disabled={busy||locked||copyName!==null}
        title="趋势辅助 · 原五项全部通过，且同币普通净累积正峰回撤严格小于 55%。初捕、重捕均检查。"
        onClick={()=>{
          if(window.confirm('载入并保存 '+BEST_55_NAME+' 捕捞设置？原五项全部通过，另加趋势辅助：5m 普通净累积 12h，滚动 12h 正峰回撤 < 55%。初捕和重捕均生效。周期 114 秒，回看 2 分钟。保留原模板。'))
            void perform(()=>load(reference,'plus55'));
        }}>载入 {BEST_55_NAME}</button>}
      <div data-settings-image-skip=""><button type="button" className={action} aria-label="捕捞模板" disabled={copyName!==null} onClick={() => reset(true)}><Bookmark aria-hidden className="h-3 w-3"/>捕捞模板库<span>{entries.length}</span></button></div>
    </div>
    {children}
    <div className={bar} data-settings-image-skip="">
      {status}
      {!open && error && <span role="alert" className="mr-auto text-destructive">{error}</span>}
      {!open && notice && <span role="status" className="mr-auto text-emerald-600">{notice}</span>}
      {copyName!==null ? <>
        <label className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="shrink-0">模板名称</span>
          <input autoFocus className="min-w-0 w-full" maxLength={80} value={copyName} disabled={busy}
            onChange={e=>{setCopyName(e.target.value);setError('');}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();saveCopy();}}}/>
        </label>
        <button type="button" className="px-2 py-1" disabled={busy} onClick={()=>{setCopyName(null);setError('');}}>取消</button>
        <button type="button" className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-40"
          disabled={busy||!copyName.trim()} onClick={saveCopy}>{busy?'保存中…':'保存模板'}</button>
      </> : <>
        <button type="button" className={action} disabled={busy} onClick={()=>{setError('');setNotice('');setCopyId(crypto.randomUUID());setCopyName('');}}>另存为模板</button>
        {actions}
      </>}
    </div>
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto p-4 text-xs sm:p-5"
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            reset(false);
          }
        }}>
        <DialogHeader className="pr-7 text-left">
          <DialogTitle>捕捞模板</DialogTitle>
          <DialogDescription>保存当前捕捞条件，载入后用于下一轮。</DialogDescription>
        </DialogHeader>
        <FishTemplateImport key={owner} disabled={busy || !!draft} save={async text => {
          const row = JSON.parse(text);
          if (!row?.settings || row.version !== captureTemplateVersion(row.settings) || row.deleted || typeof row.name !== 'string' || !row.name.trim())
            throw Error('请选择从捕捞模板库导出的完整模板 JSON。');
          validateFishCaptureTemplate(row.settings);
          if (getUserId() !== owner) throw Error('账号已切换，请重新打开捕捞模板库。');
          const current = readFishCaptureTemplates(owner);
          await persistFishAccountPreference(owner, FISH_CAPTURE_TEMPLATES_KEY, [...current, {
            id: crypto.randomUUID(), version: row.version, name: row.name, updatedAt: Date.now(), settings: row.settings,
          }]);
          return row.name;
        }}/>
        {draft ? <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            const title = name.trim();
            if (!title) throw Error('请填写模板名称');
            await persistCopy(draft.id,title,draft.settings);
            setDraft(undefined);
            setName('');
          });
        }}>
          <label className="min-w-0 flex-1 space-y-1">
            <span className="text-muted-foreground">模板名称</span>
            <input className="block h-8 w-full rounded-md border bg-background px-2" autoFocus maxLength={80} value={name}
              disabled={busy} onChange={event => setName(event.target.value)}/>
          </label>
          <button type="submit" className={action + ' text-primary'} disabled={busy || !name.trim()}>保存模板</button>
        </form> : <button type="button" className={action + ' justify-self-start'} disabled={busy} onClick={() => {
          setError('');
          setNotice('');
          try { setDraft({ id: crypto.randomUUID(), settings: snapshot() }); }
          catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存当前设置'); }
        }}><BookmarkPlus aria-hidden className="h-3.5 w-3.5"/>保存当前设置为模板</button>}
        {busy && <p role="status" className="text-muted-foreground">正在等待账号同步，可关闭窗口或导出模板。</p>}
        {notice && !busy && !error && <p role="status" className="text-muted-foreground">{notice}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {locked && <p className="text-muted-foreground">当前任务结束后可载入模板。</p>}
        {entries.length ? <ul className="divide-y rounded-md border">
          {entries.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5">
            <span className="min-w-0 flex-1 break-all">{row.name}</span>
            <button type="button" className={action} aria-label={`载入模板 ${row.name}`} disabled={locked || busy || !!draft}
              onClick={() => void perform(()=>load(row))}>载入</button>
            <button type="button" className={action} aria-label={`导出模板 ${row.name}`} title="下载完整捕捞模板 JSON"
              onClick={() => {
                try {
                  if (getUserId() !== owner) throw Error('登录账号已切换，请重新打开捕捞设置');
                  const filename = safeExportFileName(row.name) || '捕捞模板';
                  downloadTextFile(filename + '.json', JSON.stringify(row, null, 2), 'application/json', false);
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : '模板导出失败，请重试');
                }
              }}><Download aria-hidden className="h-3 w-3"/>导出</button>
            <button type="button" className={action + ' text-muted-foreground hover:text-destructive'} disabled={busy || !!draft} aria-label={`删除模板 ${row.name}`}
              onClick={() => {
                if (!window.confirm(`删除捕捞模板「${row.name}」？`)) return;
                void perform(() => persistFishAccountPreference(owner, FISH_CAPTURE_TEMPLATES_KEY, readFishCaptureTemplates(owner).map(entry =>
                  entry.id === row.id ? { id: row.id, deleted: true, updatedAt: Math.max(Date.now(), entry.updatedAt + 1) } : entry)));
              }}><Trash2 aria-hidden className="h-3.5 w-3.5"/></button>
          </li>)}
        </ul> : <p className="text-muted-foreground">还没有捕捞模板。</p>}
      </DialogContent>
    </Dialog>
  </>;
}
