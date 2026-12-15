import { FishFileTransfer } from './FishFileTransfer';
import { downloadCabinFile, parseCabinFile } from '@/lib/fish/cabinTransfer';
import type { TradeSignal } from '@/lib/signalLibrary';

const action = 'inline-flex h-7 items-center gap-1 rounded px-2 text-[10.5px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40';

export function FishCabinTransfer({ records, onExport, onImport }: {
  records: readonly TradeSignal[];
  onExport: () => void;
  onImport?: (records: readonly TradeSignal[]) => Promise<{ added: number; skipped: number; durable: boolean }>;
}) {
  return <FishFileTransfer name="鱼舱" action={action} canExport={!!records.length} onExport={onExport}
    downloadDisabled={!records.length} download={() => downloadCabinFile(records)}
    parse={parseCabinFile} count={rows => rows.length}
    save={onImport && (async rows => {
      const result = await onImport(rows);
      return `已导入 ${result.added} 条，跳过重复记录 ${result.skipped} 条${result.durable ? '。' : '。本机存储尚未确认，请保留页面和原文件。'}`;
    })}/>;
}
