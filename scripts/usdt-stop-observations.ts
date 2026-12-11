import type { UsdtMirrorPosition } from '../src/lib/fish/usdtPositionMirror.ts';

// A permit is scoped to one live leg. Requests are ordered when issued, not when their responses arrive.
type Kind = 'orders' | 'risk' | 'ordinary';
type Leg = {symbol:string; positionSide:string; direction:string};
type Checks = Record<'orders'|'risk',(rows:unknown)=>void> & {ordinary?:(rows:unknown)=>void; child?:(row:unknown)=>void; position:(row:UsdtMirrorPosition)=>void};
type Slot = {seq:number; pending:boolean};
type Check = {details:number; symbol:string; checks:Checks; invalid?:Error; slots:Record<Kind,Slot>};

export function createStopObservations() {
  const legs = new Map<string,Check>();
  let sequence = 0;
  const requests:Record<Kind,Map<string,number>>={orders:new Map(),risk:new Map(),ordinary:new Map()};
  const legKey=(leg:Leg)=>[leg.symbol,leg.positionSide,leg.direction].join(':');
  function invalidate(leg:Leg, error:Error) {
    const state=legs.get(legKey(leg));
    if (state && !state.invalid) state.invalid=error;
  }
  function position(row:UsdtMirrorPosition) {
    const state=legs.get(legKey(row));
    if (!state || state.invalid) return;
    try {state.checks.position(row);}
    catch (error) {invalidate(row,error instanceof Error ? error : Error('币安最新持仓待核，暂停加仓'));}
  }
  function begin(leg:Leg, checks:Checks) {
    const key=legKey(leg);
    const state:Check = {symbol:leg.symbol,details:0,checks,slots:{ordinary:{seq:0,pending:!!checks.ordinary},orders:{seq:0,pending:true},risk:{seq:0,pending:true}}};
    legs.set(key,state);
    return () => {
      const newest=legs.get(key);
      if (newest!==state) throw newest?.invalid ?? Error('已有较新的仓位保护核验，暂停加仓');
      if (state.invalid) throw state.invalid;
      if (state.details || Object.values(state.slots).some(slot=>slot.pending)) throw Error('币安最新止损或仓位回报待核，暂停加仓');
    };
  }
  function start(path:string, symbol?:string) {
    // Single-parent status is checked against the persistent receipt book. Both
    // parent and child lookups must finish before a previously checked exit can sign.
    if (path==='/fapi/v1/order' || path==='/fapi/v1/algoOrder') {
      const watching=[...legs.values()].filter(s=>(!symbol || s.symbol===symbol) && !s.invalid && s.checks.child);
      for (const state of watching) state.details++;
      return (row:unknown)=>{
        for (const state of watching) {
          state.details--;
          if (state.invalid) continue;
          try {
            if (!row) throw Error('币安母单或子单回报待核，暂停退出');
            if (path==='/fapi/v1/order') state.checks.child!(row);
          } catch (error) {state.invalid=error instanceof Error ? error : Error('币安退出回报待核');}
        }
        return true;
      };
    }
    const kind:Kind|undefined = path==='/fapi/v1/openAlgoOrders' ? 'orders' : path==='/fapi/v3/positionRisk' ? 'risk' : path==='/fapi/v1/openOrders' ? 'ordinary' : undefined;
    if (!kind) return;
    const seq=++sequence;
    const issued=requests[kind];
    issued.set(symbol ?? '*',seq);
    const affected = [...legs.values()].filter(s=>(!symbol || s.symbol===symbol) && !s.invalid && !!s.checks[kind]);
    for (const state of affected) state.slots[kind]={seq,pending:true};
    return (rows:unknown) => {
      for (const state of affected) {
        const slot=state.slots[kind];
        if (slot.seq!==seq || state.invalid) continue;
        slot.pending=false;
        try { state.checks[kind]!(rows); }
        catch (error) {
          state.invalid=error instanceof Error ? error : Error('币安止损覆盖待核，暂停加仓');
        }
      }
      // Reject out-of-order raw results at the caller too (for example a position details panel).
      return symbol ? issued.get(symbol)===seq && (issued.get('*') ?? 0)<=seq :
        ![...issued.values()].some(later=>later>seq);
    };
  }
  return {begin,start,position,invalidate};
}
