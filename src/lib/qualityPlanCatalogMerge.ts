/** Small independent account catalog: keep newer edits/deletion tombstones per template. */
export function mergeQualityPlanCatalogValues(local:unknown,remote:unknown):unknown[]{
 const map=new Map<string,{id:string;updatedAt:number;deleted?:boolean}>();
 for(const value of [local,remote])for(const t of Array.isArray(value)?value:[]){
  if(!t||typeof t.id!=='string'||!Number.isFinite(t.updatedAt))continue;
  const old=map.get(t.id);if(!old||t.updatedAt>old.updatedAt||t.updatedAt===old.updatedAt&&(!old.deleted||t.deleted))map.set(t.id,t);
 }
 return [...map.values()];
}

// 旧快照不写入来源字段。只读取账号核实过的模板 ID，不参与方案合并、补传。
export const NEW_HOLDING_TEMPLATE_IDS_KEY = 'quality_new_holding_template_ids_v1';
export const monitorCatalogKeys = ['quality_sell_plans_v1', 'quality_plan_templates_v1'] as const;
