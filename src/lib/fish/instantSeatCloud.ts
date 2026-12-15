import {updateFishPreference} from './fishPreferencesDb';
import { supabase } from '@/integrations/supabase/client';
import type { TradeSignal } from '../signalLibrary';
import {attemptKey,seatSymbol, type SeatBook} from './instantSeat';

export const SEAT_EVENT = 'veil-instant-full-v1';
export type SeatNotice = { owner:string; source:TradeSignal; book:SeatBook };
type Seed = {id:string;symbol:string;at:number};
export async function seatRequest(owner:string,id:string,symbol:string,at:number,action:'reserve'|'release'|'live-full'|'seed',seed:Seed[]=[],source?:TradeSignal) {
  const agent=action==='reserve' ? await updateFishPreference<string>('idb:instant-seat-holder/'+owner,old=>old ?? crypto.randomUUID()) : null;
  const {data,error} = await supabase.rpc('instant_paper_seat' as never, {
    p_owner:owner,p_campaign:id,p_symbol:seatSymbol(symbol),p_at:at,p_action:action,p_seed:seed,p_agent:agent,p_source:source ?? null,p_key:source ? attemptKey(source) : null,
  } as never).abortSignal(AbortSignal.timeout(12000));
  if (error) throw Error('消化吸收名额未核实：'+error.message);
  return String(data);
}
export function notifyFull(owner:string,source:TradeSignal,book:SeatBook) {
  const notice:SeatNotice={owner,source,book};
  window.dispatchEvent(new CustomEvent<SeatNotice>(SEAT_EVENT,{detail:notice}));
  try {const channel=new BroadcastChannel(SEAT_EVENT);channel.postMessage(notice);channel.close();}catch { /* durable cloud receipt */ }
}
export async function readFullReceipts(owner:string,after:number,signal:AbortSignal,book:SeatBook) {
  const {data,error}=await supabase.from('instant_auto_seats' as never).select('seq,source').eq('owner',owner)
    .eq('book',book).eq('outcome','full').gt('seq',after).order('seq').limit(200).abortSignal(AbortSignal.any([signal,AbortSignal.timeout(10000)]));
  if(error) throw Error(error.message);
  return (data ?? []) as unknown as {seq:number;source:TradeSignal}[];
}
