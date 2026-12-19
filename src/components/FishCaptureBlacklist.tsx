import { FishCheck } from './FishAlgorithmCard';
import { FishSettingsHelp } from './FishSettingsHelp';
import { memo, useLayoutEffect, useImperativeHandle, type Ref, useCallback, useState, useSyncExternalStore } from 'react';
import { readAccountCaptureBlacklist, persistFishAccountPreference } from '@/hooks/useFishAccountSettings';
import { captureBlacklistMode, setCaptureBlacklistEnabled, subscribeCaptureBlacklistMode, FISH_CAPTURE_BLACKLIST_MODE_KEY, decodeCaptureBlacklist, FISH_CAPTURE_BLACKLIST_KEY, importBlacklistFile, parseBlacklistText } from '@/lib/fish/captureBlacklist';
import { notifyPersistedStateHydrated, readPersistedStateRaw, subscribePersistedStateHydration, writePersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserId, getUserPrefix } from '@/lib/userStoragePrefix';
import { FishCaptureSettingsSection } from './FishCaptureSettingsSection';

export type BlacklistDraft = { text: string; original: string[] };

export interface BlacklistEditor {
  prepareSave(): (() => Promise<void>) | undefined;
}

export const FishCaptureBlacklist = memo(function FishCaptureBlacklist({ userId, locked, editorRef, draftRef }: { draftRef?: { current: BlacklistDraft | null }; userId: string | null; locked: boolean; editorRef?: Ref<BlacklistEditor> }) {
  const prefix = getUserPrefix(userId);
  const subscribeMode = useCallback((update: () => void) => subscribeCaptureBlacklistMode(update, prefix), [prefix]);
  const mode = useSyncExternalStore(subscribeMode, () => captureBlacklistMode(prefix));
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
  const [draft, setDraft] = useState<BlacklistDraft | null>(() => draftRef?.current ?? null);
  useLayoutEffect(() => {
    if (draftRef) draftRef.current = draft;
  }, [draft, draftRef]);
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
  useImperativeHandle(editorRef, () => ({prepareSave() {
    if (busy) throw new Error('正在导入黑名单，请稍后保存');
    if (!draft) return;
    const edited = new Set(parseBlacklistText(draft.text));
    return async () => {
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
      if (draftRef?.current === draft) draftRef.current = null;
      setDraft(current => current === draft ? null : current);
      setStatus('已保存 ' + next.length + ' 个币种。');
    };
  }}));
  const enabled = pendingEnabled ?? (mode !== 'off');
  const hint = invalid ? '读取失败' : pendingEnabled !== null ? '保存中' : mode === 'loading' ? '读取中'
    : `${enabled ? '已开启' : '已关闭'} · ${draft ? '未保存' : saved.length + ' 个'}`;
  return <FishCaptureSettingsSection title="币种黑名单" hint={hint}>
    <div className="mt-2 flex items-center gap-1">
      <label className="flex items-center gap-2 text-muted-foreground">
        <FishCheck checked={enabled} disabled={pendingEnabled !== null || mode === 'loading'} onChange={async event => {
          const checked = event.currentTarget.checked;
          setPendingEnabled(checked);
          try {
            if (userId) {
              const mode = checked ? crypto.randomUUID() : 'off';
              if (getUserId() !== userId) throw Error('账号已切换，请重新打开设置');
              const backup = setCaptureBlacklistEnabled(prefix, checked, mode).catch(() => undefined);
              await persistFishAccountPreference(userId, FISH_CAPTURE_BLACKLIST_MODE_KEY, mode);
              await backup;
            } else await setCaptureBlacklistEnabled(prefix, checked);
            setError('');
          } catch (cause) { setError(cause instanceof Error ? cause.message : '黑名单开关保存失败，请重试'); }
          finally { setPendingEnabled(null); }
        }}/>启用黑名单过滤
      </label>
      <FishSettingsHelp label="币种黑名单说明"><p>开关单独生效，名单编辑后需保存捕捞设置。</p><p>捕捞、持续挖掘和消化吸收接收新信号时，按币种跨交易所排除。可粘贴币名或 USDT 交易对，也可导入 TXT、CSV。多列 CSV 需含币种列。</p></FishSettingsHelp>
    </div>
    <fieldset disabled={locked || busy} className="mt-2 space-y-2">
      <label className="block">黑名单币种
        <textarea rows={3} value={text} onChange={event => edit(event.target.value)} placeholder={'BTCUSDT\n龙虾USDT'}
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

      </div>
    </fieldset>
    {(error || invalid) && <p role="alert" className="mt-1 text-destructive">{error || '已保存的名单无法读取，请重新导入。'}</p>}
    {status && <p role="status" className="mt-1 text-muted-foreground">{status}</p>}
  </FishCaptureSettingsSection>;
});
