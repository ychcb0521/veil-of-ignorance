import { shortFishHash } from '@/lib/fish/algorithm';
import { stableEntryJson } from '@/lib/fish/preEntryThreeStage';
import type { InstantMonitorSettings } from '@/lib/fish/instantMonitorSettings';
import type { QualityGroup } from '@/lib/fish/quality';
import type { LocalRouterFields, MonitorDraft } from './FishMonitorDraft';
import type { LocalSellFields } from './FishQualitySellPlansEditor';

// 保存尚未通过校验的表单原值。仅在用户明确恢复后送回编辑器，不能作为持仓配置读取。
export interface InstantDraftFields {
  sell?: LocalSellFields;
  monitor?: MonitorDraft;
  router?: LocalRouterFields;
  recovery?: boolean;
  paperGap?:import('@/lib/fish/paperGap').PaperGap|null;
}
interface SavedDraft {
  raw:string;
  fields:InstantDraftFields;
}
export function instantDraftStorage(owner:string, applied:InstantMonitorSettings|undefined, id:string, plan:QualityGroup) {
  // 同一模板 ID 的不同原方案独立保留。短哈希只做索引，恢复前逐项比对完整原文。
  const base = stableEntryJson({owner,applied,id,plan:plan===applied?.plan ? undefined : plan});
  const key = 'veil:instant-draft:v1:'+encodeURIComponent(owner)+':'+shortFishHash(base);
  function read():SavedDraft|undefined {
    const raw = localStorage.getItem(key);
    if (raw===null) return;
    const saved=JSON.parse(raw);
    if (saved.base!==base || typeof saved.payload!=='string' || saved.check!==shortFishHash(saved.payload)) {
      throw Error('本机草稿与当前原方案不符或内容已损坏。');
    }
    const fields=JSON.parse(saved.payload) as InstantDraftFields;
    if (!fields || (fields.sell && fields.sell.id!==plan.id) || (plan.router ? !fields.router?.monitors : !fields.monitor?.mirror)) {
      throw Error('本机草稿不完整。');
    }
    return {raw,fields};
  }
  function write(fields:InstantDraftFields, previous?:SavedDraft):SavedDraft {
    if (localStorage.getItem(key)!==(previous?.raw ?? null)) throw Error('本机草稿已变更，请重新打开核对。');
    const payload=JSON.stringify(fields);
    const raw=JSON.stringify({base,payload,check:shortFishHash(payload)});
    localStorage.setItem(key,raw);
    const saved=read();
    if (!saved || saved.raw!==raw) throw Error('写入后未能确认本机草稿。');
    return saved;
  }
  function remove(saved:SavedDraft) {
    // 正式保存期间若其他窗口又保存了草稿，不得一并删除。
    if (localStorage.getItem(key)===saved.raw) localStorage.removeItem(key);
  }
  return {read,write,remove};
}
