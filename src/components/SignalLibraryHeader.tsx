import type { SignalSortKey } from '@/lib/signalLibrary';

export const SIGNAL_LIBRARY_GRID = 'grid grid-cols-[minmax(0,148px)_minmax(0,128px)_minmax(0,160px)_36px_74px_minmax(0,1fr)_20px_20px_20px] items-center gap-2';

export const ENTRY_PERIOD_SIGNAL_GRID = 'grid grid-cols-[minmax(0,148px)_128px_136px_72px_36px_74px_minmax(0,1fr)_20px_20px_20px] items-center gap-2';

export const SIGNAL_LIBRARY_MATCH_GRID = 'grid grid-cols-[minmax(0,148px)_minmax(0,128px)_minmax(0,160px)_36px_74px_minmax(200px,1fr)_20px_20px_20px] items-center gap-2';

/** Fish tables size the algorithm column from every row, including virtualized rows. */
export const SIGNAL_LIBRARY_FISH_GRID = 'grid grid-cols-[148px_128px_128px_52px_var(--fish-algorithm-width,160px)_36px_74px_minmax(96px,1fr)_20px_20px_20px] items-center gap-2';

export const SIGNAL_LIBRARY_SCREENED_GRID = 'grid grid-cols-[148px_128px_128px_176px_52px_var(--fish-algorithm-width,160px)_36px_74px_minmax(96px,1fr)_20px_20px_20px] items-center gap-2';

/** Shared column widths and sort controls for the main library and 鱼. */
export function SignalLibraryHeader({ sortKey, sortDir, onSort, showMatch = false, showBtcPhase = false, showProcess = false, showScreeningTime = false, showCda = false, showEntryPeriod = false, algorithmSort, algorithmCountSort, caughtAtSort, selection }: {
  selection?:{checked:boolean;toggle:()=>void};
  /** 「渔」的鱼：兜底区换成可排序的「算法类型」。 */
  algorithmSort?: { active: boolean; onClick: () => void };
  algorithmCountSort?: { active: boolean; onClick: () => void };
  caughtAtSort?: { active: boolean; onClick: () => void };
  showMatch?: boolean;
  showBtcPhase?: boolean;
  showScreeningTime?: boolean;
  showCda?: boolean;
  showEntryPeriod?: boolean;
  /** 「渔」的鱼：这一列标「捕捞过程」。 */
  showProcess?: boolean;
  sortKey: SignalSortKey | undefined; sortDir: 'asc' | 'desc'; onSort: (key: SignalSortKey) => void;
}) {
  return <div data-testid="signal-library-header" className={`${showBtcPhase ? 'grid-flow-col auto-cols-[60px] overflow-hidden [scrollbar-gutter:stable]' : ''} ${showCda ? SIGNAL_LIBRARY_SCREENED_GRID : algorithmSort ? SIGNAL_LIBRARY_FISH_GRID : showEntryPeriod ? ENTRY_PERIOD_SIGNAL_GRID : showMatch ? SIGNAL_LIBRARY_MATCH_GRID : SIGNAL_LIBRARY_GRID} border-b border-border/60 bg-muted/40 px-2 py-1 text-[9px] leading-3 font-medium text-muted-foreground`}>
    <span className={`relative grid grid-cols-[12px_minmax(0,1fr)] items-center gap-1 ${selection?'pl-4':''}`}>
      {selection&&<input type="checkbox" className="absolute left-0 h-3 w-3" aria-label="全选当前筛选的鱼" checked={selection.checked} onChange={selection.toggle}/>}
      <span aria-hidden/>
      <SortHeader label="标的" active={sortKey === 'symbol'} dir={sortDir} onClick={() => onSort('symbol')} />
    </span>
    <SortHeader label={showEntryPeriod ? '进场期开始时间' : '信号时间'} active={sortKey === 'time'} dir={sortDir} onClick={() => onSort('time')} />
    {showEntryPeriod && <SortHeader label="进场期结束时间" active={sortKey === 'entryEnd'} dir={sortDir} onClick={() => onSort('entryEnd')} />}
    {algorithmSort && (caughtAtSort
      ? <SortHeader label="捕捞时间" active={caughtAtSort.active} dir={sortDir} onClick={caughtAtSort.onClick} />
      : <span title={showScreeningTime ? "动态筛选首次满足的时间（北京时间）" : "实际捕获这条鱼的时间（北京时间）"}>{showScreeningTime ? "首次满足时间" : "捕捞时间"}</span>)}
    {showCda && <span title="CDA、DBL-5 或手动卖出的实际确认时间（北京时间）">卖出时间</span>}
    {algorithmSort && (algorithmCountSort
      ? <SortHeader label="算法数量" active={algorithmCountSort.active} dir={sortDir} onClick={algorithmCountSort.onClick} />
      : <span title="实际命中的不同算法类型数量">算法数量</span>)}
    {algorithmSort
      ? <SortHeader label="算法类型" active={algorithmSort.active} dir={sortDir} onClick={algorithmSort.onClick} />
      : showEntryPeriod
        ? <SortHeader label="持续天数" active={sortKey === 'entryDuration'} dir={sortDir} onClick={() => onSort('entryDuration')} />
        : <span>兜底区</span>}
    {showEntryPeriod
      ? <SortHeader label="市场" active={sortKey === 'entryMarket'} dir={sortDir} onClick={() => onSort('entryMarket')} />
      : <span>市场</span>}
    <SortHeader label="评分" active={sortKey === 'quality'} dir={sortDir} onClick={() => onSort('quality')} />
    {showMatch ? <span>匹配</span> : showProcess ? <span>捕捞过程</span> : <span aria-hidden />}<span aria-hidden /><span aria-hidden /><span aria-hidden />
    {showBtcPhase && <span>{showEntryPeriod ? '进场周期' : '场外周期'}</span>}
  </div>;
}

/**
 * 可点排序的表头。箭头只在当前排序列上出现——每列都挂一个箭头会让人以为
 * 三列各自独立排序，而这里同一时刻只有一个排序键。
 */
function SortHeader({
  label, active, dir, onClick,
}: { label: string; active: boolean; dir: 'asc' | 'desc'; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={`signal-sort-${label}`}
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      title={`按${label}排序${active ? '（再点一次反向）' : ''}`}
      className={`flex cursor-pointer items-center gap-0.5 text-left transition-colors hover:text-foreground ${
        active ? 'text-foreground' : ''
      }`}
    >
      <span>{label}</span>
      <span className="w-2 shrink-0 leading-none" aria-hidden>{active ? (dir === 'asc' ? '↑' : '↓') : ''}</span>
    </button>
  );
}
