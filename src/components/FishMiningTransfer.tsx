import { useRef } from 'react';
import { FishFileTransfer } from './FishFileTransfer';
import { libraryDirectoryAction } from './FishLibraryTimeDirectory';
import { LIBRARY_FILE_LIMIT, makeLibraryPackage, parseLibraryFile, stringifyLibraryFile } from '@/lib/fish/libraryTransfer';
import { importMiningLibraries, loadMiningLibraryForTransfer } from '@/lib/fish/miningLibraryStore';
import type { FishMiningLibrary } from '@/lib/fish/miningLibrary';
import { formatUTC8 } from '@/lib/timeFormat';

export function FishMiningTransfer({ account, onExport, canExport }: {
  account?: string;
  onExport: () => void;
  canExport: boolean;
}) {
  const owner = useRef(account);
  owner.current = account;
  async function download() {
    const library = await loadMiningLibraryForTransfer(account);
    if (owner.current !== account) return;
    const pack = await makeLibraryPackage(account ?? 'anonymous', account ? '捕捞库' : '本地捕捞库', { mining: library }, 'mining');
    const file = new Blob([stringifyLibraryFile(pack)], { type: 'application/json;charset=utf-8' });
    if (file.size > LIBRARY_FILE_LIMIT) throw Error('捕捞库数据包超过 128 MB');
    if (owner.current !== account) return;
    const url = URL.createObjectURL(file), link = document.createElement('a');
    link.href = url;
    link.download = '捕捞库-完整数据-' + formatUTC8(Date.now()).replace(/\D/g, '') + '.json';
    try { link.click(); }
    finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  return <FishFileTransfer<FishMiningLibrary> key={account} name="捕捞库" action={libraryDirectoryAction}
    canExport={canExport} onExport={onExport} download={download}
    parse={async text => (await parseLibraryFile(text)).flatMap(pack => pack.libraries.mining?.records.length ? [pack.libraries.mining] : [])}
    count={rows => rows.reduce((sum, library) => sum + library.records.length, 0)}
    save={async rows => await importMiningLibraries(account, rows)
      ? '捕捞记录已导入。' : '捕捞记录已在本机导入，云端尚未确认同步。'}/>;
}
