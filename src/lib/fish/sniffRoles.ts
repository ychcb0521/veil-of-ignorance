/**
 * 嗅探角色（sniff-roles-v1）的设置：趋势指南针的卡分成「嗅探 1 号、2 号……」，每个角色有自己的合并方式、
 * 先后补齐的补齐间隔与剃刀；角色之间默认并集取最早，可选交集取最晚，同一个币只算 1 条（见 intersection.roleFishResults）。
 * 【用户要求】2026-12-18：「给捕捞那里的趋势嗅探分角色」「同一个币被两个角色同时抓到，算1条，也遵循192小时内都算连续捕捞」
 * 「同时满足改叫先后补齐」「剃刀跟角色绑定」「哪个角色内部先满足，信号时间取最早满足的那个角色的时刻」
 * 「同一角色内部，在所有先后补齐之前，如果间隔超过6小时，那这个角色的记录就清零，捕捞到之后重新记录。这个时间间隔做成可以设置的」。
 *
 * 存储：账号设置新增 roles，卡片新增 role（角色 id）。旧页面不认识这两个字段，按顶层 combination 把所有勾选的卡当一个篮子；
 * 多个角色时顶层写交集供旧页面读取，旧页面无法执行角色分组和补齐间隔。
 */
import type { FishCard } from '@/components/FishAlgorithmCard';
import { isFishRoleSet, type FishCombination, type FishRoleMode, type FishSniffMode, type FishRoleSpec } from './intersection';

import { FISH_MAX_ALGORITHMS } from './shared';

export interface FishTrendEvidence {
  mode:'or'|'and'|'at-least';
  minimum?:number;
  cards:FishCard[];
}
export function evidenceRequired(mode:FishTrendEvidence['mode'], count:number, minimum?:number) {
  if (!count) return 0;
  if (mode==='and') return count;
  if (mode==='or') return 1;
  if (mode!=='at-least'||minimum===undefined||!Number.isInteger(minimum)||minimum<1||minimum>count)
    throw Error('趋势证据+ 的 N 须为 1 至 '+count+' 的整数');
  return minimum;
}
function validEvidence(e:FishTrendEvidence) {
  if(!e || !['or','and','at-least'].includes(e.mode) || !Array.isArray(e.cards) ||
     (e.minimum!==undefined && !Number.isInteger(e.minimum)))return false;
  const ids=new Set<string>();
  for(const c of e.cards){
    if(!c || typeof c.id!=='string'||!c.id||ids.has(c.id)||typeof c.enabled!=='boolean'||
      typeof c.featureId!=='string'||!c.featureId||!c.pref||typeof c.pref.threshold!=='string'||
      !['>','<'].includes(c.pref.direction)||!Array.isArray(c.pref.constraints))return false;
    if(c.intrabar!==undefined && !(c.intrabar==='price-addend-signal-v1' && c.featureId==='adx-price-addend-3m-v1' && c.pref.time?.interval==='3m') && (c.intrabar!=='adx-signal-v1'||c.featureId!=='two-adx-return-v1'||c.pref.time?.interval!=='15m'))return false;
    ids.add(c.id);
  }
  return true;
}

export interface FishSniffRole {
  evidence?: FishTrendEvidence;
  id: string;
  name: string;
  /** 缺省保留旧逐卡绑定，空串明确不绑定。 */
  razorId?: string;
  combination: FishSniffMode;
  /** 先后补齐的补齐间隔上限（小时），相邻两张卡补齐相隔超过它就清零重记；只在 all 或 ordered 时生效。 */
  windowHours?: number;
}
export const FISH_ROLE_DEFAULT_WINDOW_HOURS = 6;
export const FISH_ROLE_WINDOW_MAX_HOURS = 720;
export const FISH_MAX_SNIFF_ROLES = 9;
const NUMERALS = ['1','2','3','4','5','6','7','8','9'];
export const sniffRoleName = (i: number) => `嗅探 ${NUMERALS[i] ?? i + 1} 号`;
export const newSniffRole = (existing: readonly FishSniffRole[], combination: FishSniffMode = 'and'): FishSniffRole => {
  let i = existing.length; while (existing.some(r => r.name === sniffRoleName(i))) i++;
  return { id: `sniff-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name: sniffRoleName(i), combination,
    ...(combination === 'all' || combination === 'ordered' ? { windowHours: FISH_ROLE_DEFAULT_WINDOW_HOURS } : {}) };
};
export const validRoleWindow = (h: unknown): h is number => typeof h === 'number' && Number.isFinite(h) && h > 0 && h <= FISH_ROLE_WINDOW_MAX_HOURS;

/** 读进来的角色表：坏数据返回 undefined（当作没有角色，走迁移）。 */
export function normalizeSniffRoles(v: unknown): FishSniffRole[] | undefined {
  if (!Array.isArray(v) || !v.length || v.length > FISH_MAX_SNIFF_ROLES) return undefined;
  const ids = new Set<string>(), out: FishSniffRole[] = [];
  let evidenceCount=0;
  for (const r of v) {
    if (!r || typeof r.id !== 'string' || !r.id || ids.has(r.id) || typeof r.name !== 'string' || !['and','or','all','ordered'].includes(r.combination)) return undefined;
    if (r.windowHours !== undefined && !validRoleWindow(r.windowHours)) return undefined;
    if (r.razorId !== undefined && typeof r.razorId !== 'string') return undefined;
    if(r.evidence!==undefined){
      if(!validEvidence(r.evidence))return undefined;
      evidenceCount+=r.evidence.cards.length;
      if(evidenceCount>FISH_MAX_ALGORITHMS)return undefined;
    }
    ids.add(r.id);
    out.push({ ...(r.evidence!==undefined?{evidence:r.evidence}:{}), id: r.id, name: r.name.slice(0, 48), ...(r.razorId !== undefined ? {razorId:r.razorId} : {}), combination: r.combination, ...(r.windowHours !== undefined ? { windowHours: r.windowHours } : {}) });
  }
  return out;
}

/**
 * 没有角色表的旧设置（1197 及更早）：全部卡放进「嗅探 1 号」，合并方式沿用；原来是同时满足的，补齐间隔仍不受限制。
 * 卡片上不认识的角色 id 归第一个角色。
 */
export function withSniffRoles(cards: readonly FishCard[], roles: unknown, legacy: FishRoleMode): { cards: FishCard[]; roles: FishSniffRole[] } {
  const normalized=normalizeSniffRoles(roles);
  if(!normalized && Array.isArray(roles) && roles.some(r=>r?.evidence!==undefined)) throw Error('趋势证据+ 配置无效，请检查后重试');
  const list = normalized ?? [{ id: 'sniff-1', name: sniffRoleName(0), combination: legacy }];
  const ids = new Set(list.map(r => r.id));
  return { roles: list, cards: cards.map(c => c.role && ids.has(c.role) ? c : { ...c, role: list[0].id }) };
}

/** 卡片所属角色 id：没有或不认识的归第一个角色。 */
export const sniffRoleOf = (c: Pick<FishCard,'role'>, roles: readonly Pick<FishSniffRole,'id'>[]) => roles.some(r => r.id === c.role) ? c.role! : roles[0]?.id;
/**
 * 勾选的卡（按卡片顺序，与捕捞的 plans 一一对应）→ 捕捞用的合并方式。
 * 只有一个角色有勾选卡、且不是带补齐间隔的先后补齐时，直接用该角色的合并方式（与 1196 / 1197 的结果逐条一致）；否则用角色组。
 */
export function sniffRoleCombination(cards: readonly FishCard[], roles: readonly FishSniffRole[], roleJoin: 'and' | 'or' = 'or'): FishCombination {
  const enabled = cards.filter(c => c.enabled);
  const groups: FishRoleSpec[] = [];
  for (const role of roles) {
    const members = enabled.flatMap((c, i) => sniffRoleOf(c, roles) === role.id ? [i] : []);
    if (members.length) groups.push({ name: role.name, mode: role.combination, members,
      ...(role.evidence?.cards.some(c=>c.enabled)?{requiresEvidence:true as const}:{}),
      ...(role.combination === 'ordered' ? {windowHours: role.windowHours ?? FISH_ROLE_DEFAULT_WINDOW_HOURS}
        : role.combination === 'all' && validRoleWindow(role.windowHours) ? { windowHours: role.windowHours } : {}) });
  }
  if (!groups.length) return roles[0]?.combination === 'ordered' ? 'and' : roles[0]?.combination ?? 'and';
  if (groups.length === 1 && !groups[0].requiresEvidence && groups[0].mode !== 'ordered' && groups[0].windowHours === undefined) return groups[0].mode;
  return roleJoin==='and' && groups.length>1 ? { roleJoin, roles: groups } : { roles: groups };
}
/** 写给旧页面的顶层合并方式：单角色照原样；多个角色时写交集（旧页面把所有卡当一个篮子，交集最严）。 */
export function legacyRoleCombination(cards: readonly FishCard[], roles: readonly FishSniffRole[]): FishRoleMode {
  const used = new Set(cards.filter(c => c.enabled).map(c => sniffRoleOf(c, roles)));
  const only = roles.filter(r => used.has(r.id));
  const mode = only.length === 1 ? only[0].combination : roles.length === 1 ? roles[0].combination : 'and';
  return mode === 'ordered' ? 'and' : mode;
}
/** 规则文字：单角色照旧用「且 / 或」连起来；角色组按角色分段。 */
export const joinRuleTexts = (texts: readonly string[], m: FishCombination) => isFishRoleSet(m)
  ? m.roles.map(r => `${r.name}：${r.members.map(i => texts[i]).join(r.mode === 'ordered' ? ' → ' : r.mode === 'or' ? ' 或 ' : ' 且 ')}${r.requiresEvidence?'（趋势证据+）':''}`).join(m.roleJoin==='and'?'；且 ':'；')
  : texts.join(m === 'or' ? ' 或 ' : ' 且 ');
/** 鱼的记录里嗅探角色的说明：各角色成立与否、最早满足的角色。没有角色信息返回空串。 */
export const fishRolesText = (f: { roles?: { name: string; combination: string; members: number[]; windowHours?: number; startMs?: number; trendEvidence?:import('./algorithm').TrendEvidenceResult }[]; firstRole?: string; roleJoin?: 'and'; lastRole?: string } | undefined, time: (ms: number) => string) =>
  f?.roles?.length ? (f.roleJoin==='and' ? `嗅探角色（角色之间取交集，信号时间取最后满足的角色：${f.lastRole}）：` : `嗅探角色（角色之间取并集，同一个币只算 1 条，信号时间取最早满足的角色：${f.firstRole}）：`) + f.roles.map(r =>
    `${r.name}［${r.combination === 'or' ? '并集' : r.combination === 'all' || r.combination === 'ordered' ? `${r.combination === 'ordered' ? '按指定顺序' : ''}先后补齐${r.windowHours != null ? `，补齐间隔 ≤ ${r.windowHours} 小时` : ''}` : '交集'} · 算法 ${r.members.join(r.combination === 'ordered' ? ' → ' : '、')}］${r.startMs != null ? '成立于 ' + time(r.startMs) : '未成立'}${r.trendEvidence?' · 趋势证据+ '+r.trendEvidence.passed+'/'+r.trendEvidence.items.length+' 项达标，需 '+r.trendEvidence.required+' 项':''}`).join('；') : '';
