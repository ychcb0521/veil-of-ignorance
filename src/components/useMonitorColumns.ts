import {useLayoutEffect,useMemo,useRef} from 'react';
import type { QualityGroup } from '@/lib/fish/quality';

function readOrder(key:string){
  try{
    const ids:unknown=JSON.parse(localStorage.getItem(key)??'[]');
    if(Array.isArray(ids))return ids.filter((id):id is string=>typeof id==='string');
  }catch{ /* Storage may be disabled. Keep the mounted table stable. */ }
  return [];
}

/** Keep the presentation order independent of the execution queue and row sorting. */
export function useMonitorColumns(key:string, populated:QualityGroup[]){
  const initial=useMemo(()=>readOrder(key),[key]);
  const last=useRef({key,ids:initial});
  const prior=last.current.key===key?last.current.ids:initial;
  const order=new Set(prior);
  const byId=new Map(populated.map(p=>[p.id,p]));
  for(const p of populated)order.add(p.id);
  const ids=order.size===prior.length?prior:[...order];
  useLayoutEffect(()=>{
    last.current={key,ids};
    if(ids===prior)return;
    try{localStorage.setItem(key,JSON.stringify(ids));}catch{ /* Session only. */ }
  },[key,ids,prior]);
  return ids.flatMap(id=>byId.has(id)?[byId.get(id)!]:[]);
}
