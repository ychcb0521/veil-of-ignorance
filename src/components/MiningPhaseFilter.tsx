import { createContext, useContext, useMemo } from 'react';
import type { BtcPhase } from '@/lib/entryPeriodSignals';
import { BtcPhaseContext } from './BtcSignalPhase';

export type MiningPhase = '' | BtcPhase;
export const MiningPhaseContext = createContext<{ phase: MiningPhase; setPhase: (value: MiningPhase) => void } | null>(null);

export function useMiningPhaseMatch(phase: MiningPhase) {
  const lookup = useContext(BtcPhaseContext);
  return useMemo(() => phase ? (timeMs: number) => lookup(timeMs) === phase : undefined, [lookup, phase]);
}

export function MiningPhaseSelect() {
  const filter = useContext(MiningPhaseContext);
  if (!filter) return null;
  return <label className="inline-flex items-center gap-2 text-xs">场外周期
    <select aria-label="场外周期" value={filter.phase} onChange={e => filter.setPhase(e.target.value as MiningPhase)}
      className="h-7 rounded border border-border bg-background px-2 text-xs">
      <option value="">全部周期</option>
      <option>进场期</option>
      <option>退场期</option>
      <option value="—">—（无 BTC 周期依据）</option>
    </select>
  </label>;
}
