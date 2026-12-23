import {strengthAccess} from '@/lib/fish/adapters';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { FishDataAdapter } from './adapters';

const STEP = 300_000;
type Window = { start:number; end:number; packed:ArrayBuffer };

/** Page-local public 5m scan history. Compression keeps a whole market universe in a bounded cache.
 * Only complete normalized Binance windows enter it. Trade monitoring retains its own request path. */
export class CaptureBarCache {
  private windows = new Map<string, Window>();
  private bytes = 0;
  constructor(private limit = 96 * 1024 * 1024) {}

  wrap(adapter:FishDataAdapter):FishDataAdapter {
    const candles:FishDataAdapter['candles'] = async (market,cut,signal,q) => {
      if (q?.interval !== '5m' || q.count < 100 || q.marketEvidence || market.market === 'us_stock' ||
          typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined' || typeof Blob.prototype.stream !== 'function')
        return adapter.candles(market,cut,signal,q);
      const start = cut - q.count * STEP, key = market.instrument;
      const cached = this.windows.get(key);
      let bars:ResearchBar[] | undefined;
      if (cached && cached.start <= start && cached.end > start && cached.end <= cut) {
        try {
          const stream = new Blob([cached.packed]).stream().pipeThrough(new DecompressionStream('gzip'));
          bars = (await new Response(stream).json() as ResearchBar[]).slice((start-cached.start)/STEP);
        } catch { /* Fetch the original window on a cache miss. */ }
        if (signal.aborted) throw new DOMException('取消捕捞','AbortError');
        if (bars && cached.end < cut) {
          const tail = await adapter.candles(market,cut,signal,{...q,count:(cut-cached.end)/STEP});
          bars = bars.concat(tail);
        }
      }
      bars ??= await adapter.candles(market,cut,signal,q);
      if (!q.allowPartial && (bars.length !== q.count || bars.some((b,i)=>b.openTime!==start+i*STEP))) {
        return adapter.candles(market,cut,signal,q);
      }
      if (cached?.end !== cut || start < cached.start) {
        if (bars.length === q.count && bars.every((b,i)=>b.openTime === start+i*STEP)) {
          try {
            const stream = new Blob([JSON.stringify(bars)]).stream().pipeThrough(new CompressionStream('gzip'));
            const packed = await new Response(stream).arrayBuffer();
            if (signal.aborted) throw new DOMException('取消捕捞','AbortError');
            if (packed.byteLength <= this.limit) {
              this.remove(key);
              while (this.bytes + packed.byteLength > this.limit) this.remove(this.windows.keys().next().value!);
              this.windows.set(key,{start,end:cut,packed});
              this.bytes += packed.byteLength;
            }
          } catch { if (signal.aborted) throw new DOMException('取消捕捞','AbortError'); }
        }
      }
      return bars;
    };
    return {...strengthAccess(adapter),exchange:adapter.exchange,list:s=>adapter.list(s),btc:()=>adapter.btc(),taker:(...args)=>adapter.taker(...args),candles};
  }

  private remove(key:string) {
    const entry = this.windows.get(key);
    if (entry) { this.bytes -= entry.packed.byteLength; this.windows.delete(key); }
  }
}
