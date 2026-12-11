import { createStopObservations } from './usdt-stop-observations.ts';
import type { UsdtRequest } from './usdt-exchange.ts';
import type { openUsdtFollowStore } from './usdt-follow-store.ts';

type Store = Pick<ReturnType<typeof openUsdtFollowStore>, 'local' | 'setLocal'>;
type Receipt = {symbol:string; algoId:string; clientAlgoId:string; status:string; updateTime?:number; conflictingClient?:string};
const terminal = new Set(['CANCELED','EXPIRED','REJECTED','FINISHED','TRIGGERED','TRIGGERING']);
const validId = (id:unknown) => (typeof id==='string' || typeof id==='number' && Number.isSafeInteger(id)) && /^[1-9]\d{0,24}$/.test(String(id));
const conflicting = () => Error('币安止损单终态与当前回报冲突，等待重新核验，暂停加仓');
const books = new WeakMap<Store,ReturnType<typeof createBook>>();
const single = '/fapi/v1/algoOrder';

function createBook(store: Store) {
  // The live store is bound to one verified Binance account and owner. IDs are scoped by contract.
  const local = new Map<string,Receipt>();
  const key = (symbol:string,id:unknown) => 'stop-receipt-v1:'+symbol+':'+String(id);
  const read = (symbol:string,id:unknown) => store.local ? store.local<Receipt>(key(symbol,id)) : local.get(key(symbol,id));
  const save = (r:Receipt) => {
    if (store.setLocal) store.setLocal(key(r.symbol,r.algoId),r);
    else local.set(key(r.symbol,r.algoId),r);
  };
  const remember = (r:Receipt) => {
    const existing = read(r.symbol,r.algoId);
    if (existing) {
      if (existing.clientAlgoId!==r.clientAlgoId) {
        if (existing.status==='NEW' && terminal.has(r.status)) save({...existing,status:'CONFLICT',conflictingClient:r.clientAlgoId});
        throw conflicting();
      }
      if (existing.status!=='NEW' || r.status==='NEW') return;
    }
    save(r);
  };
  const assertCurrent = (orders:readonly Record<string,any>[]) => {
    for (const o of orders) {
      if (o.algoStatus!=='NEW') continue;
      const verified=read(o.symbol,o.algoId);
      if (verified && (verified.status!=='NEW' || verified.clientAlgoId!==o.clientAlgoId)) throw conflicting();
    }
  };
  const observations=createStopObservations();
  const wrappers = new WeakSet<UsdtRequest>();
  // DELETE replies can omit the symbol. Resolve them only against an observed exchange order.
  const pendingIds = new Map<string,{symbol:string;clientAlgoId:string}>();
  const observe = (transport:UsdtRequest):UsdtRequest => {
    if (wrappers.has(transport)) return transport;
    const request:UsdtRequest = async (...args) => {
      const [method,path,params={}] = args;
      const finish = method==='GET' ? observations.start(path,params.symbol) : undefined;
      let reply;
      try { reply=await transport(...args); }
      catch (error) { finish?.(undefined); throw error; }
      const latest=finish?.(reply);
      const deliver=()=>{
        if (latest===false) throw Error('币安较早的持仓或止损清单已过时，等待重新核验');
        return reply;
      };
      const history = path==='/fapi/v1/allAlgoOrders' || path==='/fapi/v1/openAlgoOrders';
      if (!(path===single || history) || !reply) return deliver();
      if (path===single && method==='DELETE' && String(reply.code)==='200' && validId(reply.algoId)) {
        const id=String(reply.algoId), known=pendingIds.get(id);
        if (known) {
          if ((params.algoId && params.algoId!==id) || (reply.clientAlgoId && reply.clientAlgoId!==known.clientAlgoId) ||
              (params.clientAlgoId && params.clientAlgoId!==known.clientAlgoId) || (reply.symbol && reply.symbol!==known.symbol))
            throw Error('币安止损撤销回报身份不符，暂停加仓');
          remember({...known,algoId:id,status:'CANCELED'});
          pendingIds.delete(id);
        }
      }
      const rows = history ? Array.isArray(reply) ? reply : [] : [reply];
      for (const r of rows) {
        if (!r || !validId(r.algoId) || !r.symbol || !r.clientAlgoId) continue;
        if (params.symbol && params.symbol!==r.symbol || !history &&
            (params.algoId && params.algoId!==String(r.algoId) || params.clientAlgoId && params.clientAlgoId!==r.clientAlgoId))
          throw Error('币安条件委托回报身份不符，等待重新核验');
        if (!['STOP_MARKET','STOP'].includes(r.orderType ?? r.type)) continue;
        // A linked child can arrive before the parent status switches away from NEW.
        const status=path===single && r.algoStatus==='NEW' && validId(r.actualOrderId) ? 'TRIGGERING' : r.algoStatus;
        if (terminal.has(status)) {
          remember({symbol:r.symbol,algoId:String(r.algoId),clientAlgoId:r.clientAlgoId,status,updateTime:r.updateTime});
          pendingIds.delete(String(r.algoId));
        } else if (r.algoStatus==='NEW' && path!=='/fapi/v1/allAlgoOrders') {
          if (!history) {
            assertCurrent([r]);
            remember({symbol:r.symbol,algoId:String(r.algoId),clientAlgoId:r.clientAlgoId,status:'NEW',updateTime:r.updateTime});
          }
          pendingIds.set(String(r.algoId),{symbol:r.symbol,clientAlgoId:r.clientAlgoId});
        }
      }
      return deliver();
    };
    wrappers.add(request);
    return request;
  };
  return {observe,assertCurrent,remember,observations};
}

export function usdtStopReceipts(store:Store) {
  let book=books.get(store);
  if (!book) {book=createBook(store);books.set(store,book);}
  return book;
}
