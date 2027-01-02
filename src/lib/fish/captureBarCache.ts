import {intervalMs} from '@/lib/deepRsa/marketData';
import {validateFishBars} from './shared';
import {strengthAccess} from '@/lib/fish/adapters';
import type { ResearchBar } from '@/lib/deepRsa/window';
import type { FishDataAdapter } from './adapters';

const STEP = 300_000;
type Window = { start:number; end:number; packed:ArrayBuffer };

async function unpack(window:Window):Promise<ResearchBar[]> {
  const stream=new Blob([window.packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}

/** Page-local public 5m scan history. Compression keeps a whole market universe in a bounded cache.
 * Only complete normalized Binance windows enter it. Trade monitoring retains its own request path. */
export class CaptureBarCache {
  private windows = new Map<string, Window>();
  private bytes = 0;
  constructor(private limit = 96 * 1024 * 1024) {}

  wrap(adapter:FishDataAdapter, paper=false):FishDataAdapter {
    const candles:FishDataAdapter['candles'] = async (market,cut,signal,q) => {
      if (paper && adapter.exchange==='binance' && q?.beforeCutoff && !q.marketEvidence && market.market!=='us_stock') {
        if(signal.aborted)throw signal.reason;
        const step=intervalMs(q.interval), from=cut-q.count*step;
        const window=q.interval==='5m' ? this.windows.get(market.instrument) : undefined;
        let middle:ResearchBar[]=[];
        if (window && window.start<cut && window.end>from && (cut-window.end)%step===0) {
          const left=Math.max(from,window.start), right=Math.min(window.end,cut);
          try {
            const rows=(await unpack(window)).slice((left-window.start)/step,(right-window.start)/step);
            validateFishBars(rows,right,(right-left)/step,step);
            middle=rows;
          } catch { /* A corrupt or unavailable capture is a cache miss. */ }
        }
        if(signal.aborted)throw signal.reason;
        if (!middle.length && (q.count<=1000 || !['1m','5m','15m'].includes(q.interval)))
          return adapter.candles(market,cut,signal,q);
        const left=middle[0]?.openTime ?? Math.min(cut,from+1000*step);
        const right=middle.length ? middle[middle.length-1].openTime+step : left;
        const load=async(a:number,b:number):Promise<ResearchBar[]>=>a===b ? [] :
          adapter.candles(market,b,signal,{...q,count:(b-a)/step,allowPartial:true});
        // Complete both reads before releasing the paper priority token, including on failure.
        const [head,tail]=await Promise.allSettled([load(from,left),load(right,cut)]);
        if(signal.aborted)throw signal.reason;
        if(head.status==='rejected')throw head.reason;
        if(tail.status==='rejected')throw tail.reason;
        const bars=head.value.concat(middle,tail.value);
        if(!q.allowPartial)validateFishBars(bars,cut,q.count,step);
        return bars;
      }
      if (paper || q?.interval !== '5m' || q.count < 100 || q.marketEvidence || market.market === 'us_stock' ||
          typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined' || typeof Blob.prototype.stream !== 'function')
        return adapter.candles(market,cut,signal,q);
      const start = cut - q.count * STEP, key = market.instrument;
      const cached = this.windows.get(key);
      let bars:ResearchBar[] | undefined;
      if (cached && cached.start <= start && cached.end > start && cached.end <= cut) {
        try {
          bars = (await unpack(cached)).slice((start-cached.start)/STEP);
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
