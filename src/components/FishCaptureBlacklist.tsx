import { memo, useCallback, useState, useSyncExternalStore } from 'react';
import { readAccountCaptureBlacklist, persistFishAccountPreference } from '@/hooks/useFishAccountSettings';
import { captureBlacklistMode, setCaptureBlacklistEnabled, subscribeCaptureBlacklistMode, decodeCaptureBlacklist, FISH_CAPTURE_BLACKLIST_KEY, importBlacklistFile, parseBlacklistText } from '@/lib/fish/captureBlacklist';
import { notifyPersistedStateHydrated, readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';

type Draft = { text: string; original: string[] };

export const FishCaptureBlacklist = memo(function FishCaptureBlacklist({ userId, locked }: { userId: string | null; locked: boolean }) {
  const prefix = getUserPrefix(userId);
  const mode = useSyncExternalStore(subscribeCaptureBlacklistMode, () => captureBlacklistMode(prefix));
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const key = prefix + FISH_CAPTURE_BLACKLIST_KEY;
  const subscribe = useCallback((update: () => void) => {
    const unsubscribe = subscribePersistedStateHydration(key, update);
    const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) update(); };
    window.addEventListener('storage', storage);
    return () => { unsubscribe(); window.removeEventListener('storage', storage); };
  }, [key]);
  const raw = useSyncExternalStore(subscribe, () => readPersistedStateRaw(key));
  let saved: string[] = [];
  let invalid = false;
  try { saved = decodeCaptureBlacklist(raw); } catch { invalid = true; }
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const text = draft?.text ?? saved.join('\n');
  function edit(next: string) {
    setDraft({ text: next, original: draft?.original ?? saved });
    setStatus('');
    setError('');
  }
  async function importFile(file: File) {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const incoming = importBlacklistFile(await file.text(), file.name);
      const current = parseBlacklistText(text);
      const merged = [...new Set([...current, ...incoming])];
      edit(merged.join('\n'));
      setStatus('新增 ' + (merged.length - current.length) + ' 个，草稿共 ' + merged.length + ' 个币种。');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '读取文件失败'); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!draft) return;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const edited = new Set(parseBlacklistText(draft.text));
      if (userId) {
        await readAccountCaptureBlacklist(userId);
        if (userId !== getUserId()) throw new Error('账号已切换，请重新打开捕捞设置');
      }
      const latestRaw = readPersistedStateRaw(key);
      const latest = invalid && latestRaw === raw ? [] : decodeCaptureBlacklist(latestRaw);
      // Apply this edit to the latest known list, including other tabs' changes.
      const merged = new Set(latest);
      for (const base of draft.original) if (!edited.has(base)) merged.delete(base);
      const original = new Set(draft.original);
      for (const base of edited) if (!original.has(base)) merged.add(base);
      const next = [...merged];
      if (userId) await persistFishAccountPreference(userId, FISH_CAPTURE_BLACKLIST_KEY, next);
      else {
        const written = writePersistedStateRaw(key, JSON.stringify(next));
        notifyPersistedStateHydrated(key);
        if (!written) throw new Error('本机暂未确认保存，请保留页面并重试');
      }
      setDraft(null);
      setStatus('已保存 ' + next.length + ' 个币种。');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败，请重试'); }
    finally { setBusy(false); }
  }
  return <details className="rounded-md border border-border/60 p-3">
    <summary className="cursor-pointer font-medium">币种黑名单 <span className="text-muted-foreground">（{saved.length}）</span></summary>
    <label className="mt-2 flex w-fit items-center gap-2 text-muted-foreground">
      <input type="checkbox" checked={pendingEnabled ?? (mode !== 'off')} disabled={pendingEnabled !== null || mode === 'loading'} onChange={async event => {
        const checked = event.currentTarget.checked;
        setPendingEnabled(checked);
        try { await setCaptureBlacklistEnabled(prefix, checked); setError(''); }
        catch { setError('本机未能保存黑名单开关，请重试'); }
        finally { setPendingEnabled(null); }
      }}/>启用本机黑名单过滤
    </label>
    <fieldset disabled={locked || busy} className="mt-2 space-y-2">
      <p className="text-muted-foreground">捕捞、持续挖掘和即时交易接收新信号时，按币种跨交易所排除。可粘贴币名或 USDT 交易对，也可导入 TXT、CSV。多列 CSV 需含币种列。</p>
      <label className="block">黑名单币种
        <textarea rows={5} value={text} onChange={event => edit(event.target.value)} placeholder={'BTCUSDT\n龙虾USDT'}
          className="mt-1 block w-full rounded-md border border-border bg-background p-2 font-mono" />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="min-w-0">导入名单文件
          <input type="file" accept=".txt,.csv" className="mt-1 block max-w-full" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void importFile(file);
          }}/>
        </label>
        <button type="button" disabled={!draft} onClick={() => void save()}
          className="rounded-md bg-primary px-2.5 py-1.5 font-medium text-primary-foreground disabled:opacity-50">保存黑名单</button>
      </div>
    </fieldset>
    {(error || invalid) && <p role="alert" className="mt-1 text-destructive">{error || '已保存的名单无法读取，请重新导入。'}</p>}
    {status && <p role="status" className="mt-1 text-muted-foreground">{status}</p>}
  </details>;
});
