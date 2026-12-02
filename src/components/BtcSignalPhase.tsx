import { createContext, useContext } from 'react';
import type { BtcPhase } from '@/lib/entryPeriodSignals';

export const BtcPhaseContext = createContext<(timeMs: number) => BtcPhase>(() => '—');

export function BtcSignalPhase({ timeMs }: { timeMs: number }) {
  const lookup = useContext(BtcPhaseContext);
  return <span className="whitespace-nowrap">{lookup(timeMs)}</span>;
}
