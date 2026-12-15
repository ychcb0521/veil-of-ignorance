import type { ResearchBar } from '@/lib/deepRsa/window';

interface Kernel {
  memory: WebAssembly.Memory;
  buffer(): number;
  scan(n: number, old: number, offset: number, multiple: number): number;
}
const capacity = 879 * 5;
let kernel: Kernel | undefined;
// Only public OHLC snapshots. At most 21.5 MiB per realm, no account or order state.
const history = new Map<string, { first: number; rows: Float64Array }>();
export function installWickKernel(instance: WebAssembly.Instance) {
  kernel = instance.exports as unknown as Kernel;
  history.clear();
}
let attempted = false;
export function accelerateWick(sample: readonly ResearchBar[], key: string, multiple: number, step: number) {
  if (!kernel) {
    if (!attempted && typeof WebAssembly !== 'undefined' && typeof fetch === 'function') {
      attempted = true;
      void fetch(new URL('./wick.wasm', import.meta.url)).then(r => r.arrayBuffer())
        .then(b => WebAssembly.instantiate(b)).then(r => installWickKernel(r.instance)).catch(() => {});
    }
    return;
  }
  try {
    const n = sample.length, first = sample[0].openTime;
    if (n * 5 > capacity || !Number.isSafeInteger(first)) return;
    const rows = new Float64Array(kernel.memory.buffer, kernel.buffer(), capacity * 2);
    for (let i = 0; i < n; i++) {
      const {open, high, low, close} = sample[i];
      if (typeof open !== 'number' || typeof high !== 'number' || typeof low !== 'number' || typeof close !== 'number') return;
      const j = 5*i;
      rows[j] = open; rows[j+1] = high; rows[j+2] = low; rows[j+3] = close;
    }
    const old = history.get(key), offset = old ? (first-old.first)/step : 0;
    const reuse = old && Number.isInteger(offset) && Math.abs(offset) < n ? old.rows : undefined;
    if (reuse) rows.set(reuse, capacity);
    const index = kernel.scan(n, reuse ? reuse.length/5 : 0, reuse ? offset : 0, multiple);
    if (index < 0) return; // Original JS validation supplies the exact failure classification.
    if (!old && history.size >= 640) history.delete(history.keys().next().value!);
    const copy = old?.rows.length === n*5 ? old.rows : new Float64Array(n*5);
    copy.set(rows.subarray(0,n*5));
    history.set(key, { first, rows: copy });
    return index ? { index, atr: rows[index*5+4] } : null;
  } catch { kernel = undefined; history.clear(); }
}
