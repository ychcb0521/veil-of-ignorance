import { useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { DropdownMenuItem } from './ui/dropdown-menu';
import { FishLibraryDataMenu } from './FishLibraryDataMenu';
import { LIBRARY_FILE_LIMIT } from '@/lib/fish/libraryTransfer';

export function FishFileTransfer<T>({ name, action, canExport, onExport, download, parse, count, save, downloadDisabled }: {
  name: '鱼舱' | '捕捞库'; action: string; canExport: boolean; onExport: () => void;
  download: () => void | Promise<void>; downloadDisabled?: boolean;
  parse: (text: string) => T[] | Promise<T[]>; count: (rows: T[]) => number;
  save?: (rows: T[]) => Promise<string>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<T[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const cabin = name === '鱼舱';
  const noun = cabin ? '记录' : '捕捞记录';

  async function perform(task: () => void | Promise<void>, reading = false) {
    setBusy(true);
    setError('');
    try { await task(); }
    catch (cause) {
      setError(reading && cabin && cause instanceof SyntaxError ? '请选择有效的鱼舱 JSON 文件' : (cause as Error).message);
    } finally { setBusy(false); }
  }

  function read(file: File) {
    setMessage('');
    return perform(async () => {
      if (file.size > LIBRARY_FILE_LIMIT) throw Error(name + '数据包超过 128 MB');
      const rows = await parse(await file.text());
      if (!rows.length) throw Error('文件没有' + (cabin ? '鱼舱记录' : noun));
      setPending(rows);
    }, true);
  }

  function confirm() {
    if (pending && save) return perform(async () => {
      setMessage(await save(pending));
      setPending(undefined);
    });
  }

  return <div className="flex items-center justify-end gap-1">
    {message && <span role="status" className="text-xs">{message}</span>}
    {error && !pending && <span role="alert" className="text-xs text-destructive">{error}</span>}
    <FishLibraryDataMenu name={name} disabled={busy}>
      <DropdownMenuItem disabled={!canExport} onSelect={onExport}>
        <Download aria-hidden className="mr-2 h-3.5 w-3.5"/>导出 Excel
      </DropdownMenuItem>
      <DropdownMenuItem disabled={downloadDisabled} onSelect={() => void perform(download)}>
        <Download aria-hidden className="mr-2 h-3.5 w-3.5"/>{cabin ? '完整下载 JSON' : '完整下载捕捞库'}
      </DropdownMenuItem>
      {save && <DropdownMenuItem onSelect={() => input.current?.click()}>
        <Upload aria-hidden className="mr-2 h-3.5 w-3.5"/>导入{name}
      </DropdownMenuItem>}
    </FishLibraryDataMenu>
    <input ref={input} type="file" hidden aria-label={'上传' + name + ' JSON'} accept=".json,application/json" onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) void read(file);
    }}/>
    <Dialog open={!!pending} onOpenChange={open => { if (!open && !busy) setPending(undefined); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>导入{name}</DialogTitle>
          <DialogDescription>文件包含 {pending && count(pending)} 条{noun}。确认后并入当前{name}，跳过已有记录。</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={action} disabled={busy} onClick={() => setPending(undefined)}>取消</button>
          <button type="button" className={action + ' text-primary'} disabled={busy} onClick={() => void confirm()}>{busy ? '正在导入…' : '确认导入' + name}</button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}
