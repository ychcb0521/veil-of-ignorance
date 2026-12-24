import { ROLLING_RETURN_ID } from '@/lib/fish/rollingReturn';
import { isDbl5CaptureLine } from '@/lib/fish/dbl5Capture';
import { loadRazorBook } from '@/lib/fish/captureRazors';
import { FishRazorPlans, useRazorEditor, parseRazors, type RazorDraft, type LegacyRazorSource } from './FishRazorPlans';
import { savedBlacklist } from './FishRazorRows';
import { indicatorVetoDrafts, parseIndicatorVetoRows, type IndicatorVetoDraft } from '@/lib/fish/qualityEntryVetoDraft';
import { fishRangeFields, captureLimitText } from '@/lib/fish/thresholdRange';
import { useFishAccountSettings } from '@/hooks/useFishAccountSettings';
import { DEFAULT_CONTINUITY_GAP_HOURS, LEGACY_CONTINUITY_GAP_HOURS, MAX_CONTINUITY_GAP_HOURS, validateContinuityGapHours } from '@/lib/fish/captureContinuity';
import { FISH_CAPTURE_OPEN_KEY, captureProfileKey, combinationFields, storedCombination, readFishAccountSettings, readSubmittedFishAccountProfile, readSubmittedFishAlgorithms, rememberFishAlgorithmSubmission, type FishAccountSettings } from '@/lib/fish/accountSettings';
import { stableEntryJson } from '@/lib/fish/preEntryThreeStage';
import { FishPopoverContent as PopoverContent } from '@/components/FishPopoverContent';
import { FISH_PANEL_DEFAULTS } from './fishPanelDefaults';
import { FISH_DEFAULT_LOOKBACK_HOURS, resolveFishCaptureLookback, validateFishLookback } from '@/lib/fish/lookback';
import { useVisibleFreshFish } from '@/hooks/useVisibleFreshFish';
import {fishSignalInRoundWindow} from '@/lib/fish/roundWindow';
import { downloadFishCabin } from '@/lib/fish/export';
import { groupFishCabin } from '@/lib/fish/cabinRows';
import { toast } from 'sonner';
import { fishWickDuration, readFishDownwardWick, readLegacyFishDownwardWick } from '@/lib/fish/downwardWick';
import {subscribePersistedStateHydration,notifyPersistedStateHydrated,readPersistedStateRaw,writePersistedStateRaw} from '@/lib/persistedStateStorage';
import {FishAlgorithmCard,FishCheck,RECORDED_RANGES,type FishCard} from './FishAlgorithmCard';
import {getUserId,getUserPrefix} from '@/lib/userStoragePrefix';
import {useFishDeviceRole} from '@/lib/fish/deviceRoles';
import { useFishFeatures } from '@/hooks/useFishFeatures';
import {type FishProgram} from '@/lib/fish/algorithm';
import {fishTightenable,sameFamily} from '@/lib/fish/refilter';
import {FISH_DEFAULT_ALGORITHMS,fishCardsKey as cardsKey,readFishCards as readCards,fishDefaultCards as defaultCards,readFishCaptureCombination,readFishSniffRoles,readFishRoleJoin,fishSniffRolesKey} from '@/lib/fish/cards';
import { FishRatioRank } from './FishRatioRank';
import { FishTrendEvidence } from './FishTrendEvidence';
import { FishSniffRoleHeader, FishCardRoleSelect, FishOrderControls } from '@/components/FishSniffRoleHeader';
import { withSniffRoles, sniffRoleCombination, legacyRoleCombination, newSniffRole, sniffRoleOf, joinRuleTexts, FISH_MAX_SNIFF_ROLES, type FishSniffRole } from '@/lib/fish/sniffRoles';
import { isFishRoleSet, fishCombinationName, type FishCombination, type FishRoleMode } from '@/lib/fish/intersection';
import { FISH_MAX_ALGORITHMS, formatTurnoverWan } from '@/lib/fish/shared';
import { readCaptureTurnoverSettings, validateFishTurnoverSettings, type FishTurnoverSettings } from '@/lib/fish/turnoverSettings';
import { fishAutoAccountSchedule, fishIntervalMinutes, parseFishIntervalMinutes } from '@/lib/fish/autoScan';
import type {FishAutoScan} from '@/hooks/useFishAutoScan';
import { fishEmailAlgorithm } from '@/lib/fish/notify';
import type {FishNotify} from '@/hooks/useFishNotify';
import {FishNotifySettings} from './FishNotifySettings';
import {readFishPreference,saveFishPreference,withFishDefaultThreshold,type FishPreference} from '@/lib/fish/preferences';
import { fishRuleText } from '@/lib/fishRule';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AUDITED_EXCHANGES, EXCHANGE_NAMES, type FishExchange } from '@/lib/fish/exchanges';
import { Switch } from './ui/switch';
import { Compass, ShieldCheck, Layers, Radar, ChevronDown, ChevronRight, CircleHelp, Clock3, ListChecks, Play, Plus, Settings2, Square } from 'lucide-react';
import { fishInfoTrigger, fishSectionHeading, fishSubHeading } from './FishSection';
import { FishQualityInfo, qualitySettingsAction } from './FishQualityModule';
import { Popover, PopoverTrigger } from '@/components/ui/popover';
import { signalChartSymbol, type TradeSignal } from '@/lib/signalLibrary';
import { fishSelectionKey, parseFishSettings, type FishScanSettings, type FishProgress } from '@/lib/fishScanner';
import type { DeepDigFeatureDef } from '@/lib/deepDig/features';
import { formatUTC8 } from '@/lib/timeFormat';
import { FishLibrary } from '@/components/FishLibrary';
import { FishCabinTransfer } from './FishCabinTransfer';
import { availableCapturePlans, fishCardPlans, compileFishPreference } from '@/lib/fish/scanPlan';
import { FishWickDetails } from '@/components/FishWickDetails';
import { FishTurnoverSettingsFields } from './FishTurnoverSettings';
import { FishWickSettings, wickDraftFrom, parseWickDraft, type WickDraft } from '@/components/FishWickSettings';
import { FishCaptureBlacklist, type BlacklistDraft, type BlacklistEditor } from './FishCaptureBlacklist';
import { CaptureFlowFields, CapturePreEntryChecks } from './CaptureFlowFields';
import { A45_FULL_VERSION, A45_VERSION, A45_X3_VERSION, captureFlowFields, initialCaptureFlow, type CaptureFlowSettings } from '@/lib/fish/captureFlowSettings';
import { FishCaptureSettingsSection } from './FishCaptureSettingsSection';
import './FishCaptureSettings.css';
import './FishWorkspace.css';
import { FishCaptureExclusions, useCaptureExclusionState, readSubmittedExclusions, rememberSubmittedExclusions, saveCaptureExclusions } from './FishCaptureExclusions';
import { readCaptureExclusions, validateCaptureExclusions, type CaptureExclusions } from '@/lib/fish/captureExclusions';
import { Dialog } from './ui/dialog';
import { FishConditionDialogContent, FishConditionSettings } from './FishConditionSettings';
import { SettingsImageButton } from './SettingsImageExport';
import { FishCaptureTemplates } from './FishCaptureTemplates';
import { captureCardDefinition, type FishCaptureDefinition } from '@/lib/fish/captureDefinition';
import { freezeFishCaptureTemplate, validateFishCaptureTemplate, type FishCaptureTemplateSettings } from '@/lib/fish/captureTemplates';
import { FishQuality } from '@/components/FishQuality';
import { FishInstantTrading } from './FishInstantTrading';
import { FishScreened } from './FishScreened';
import { FishLibraryDataManager } from './FishLibraryDataManager';
import { ModuleErrorBoundary } from '@/components/ModuleErrorBoundary';
import type { FishQualityState } from '@/hooks/useFishQuality';
import { screenedSourceKeys } from '@/lib/fish/screenedSources';

import {fishSuggestionKey,readFishSuggestion,latestFishSuggestion,saveFishSuggestion,suggestedFishThreshold,mayFillFishThreshold,fishSuggestionTitle,type FishSuggestion,type FishSuggestionOptions,type FishSuggestionProgress} from '@/lib/fish/suggestions';

export interface FishPanelProps {
  /** TimeControl fills the remaining viewport when 渔 is expanded. */
  fillHeight?:boolean;
  quality?: FishQualityState;
  /** 比较探测的持续挖掘（TimeControl 里调度）。 */
  mining?: import('@/hooks/useFishMining').FishMiningApi;
  onCardsChange?: (cards: FishCard[]) => void;
  reconstructionRunning?: boolean;
  hasRound?: boolean;
  /** 扫完后切换交集 / 并集：用上一轮的逐币结论直接重新合并（算法设置没变时）。 */
  onRecombine?: (mode: FishCombination, algorithmKeys: readonly string[], plans?: readonly FishProgram[]) => boolean;
  /** 捕捞中切换交集 / 并集（2026-10-21「捕捞运行的过程中，我也可以灵活切换到并集」）。 */
  onLiveCombination?: (mode: FishCombination) => boolean;
  /** 新鱼邮件提醒（收件邮箱可添加多个）；不给就不显示邮件入口。 */
  notify?: FishNotify;
  /** 定时自动捕捞（手动 / 自动 + 间隔）；不给就只有手动。 */
  auto?: FishAutoScan;
  /** 本轮实际扫过的算法（含当时阈值），用来说明改动为什么要重新捕捞。 */
  roundPlans?: readonly FishProgram[] | null;
  /** 每次打开恢复指定算法的顺序与勾选；相同算法的不同序列分别保存。 */
  defaultAlgorithms?: readonly string[];
  librarySignals?: TradeSignal[];
  onSuggest?: (options:FishSuggestionOptions)=>Promise<FishSuggestion>;
  signals: TradeSignal[]; progress: FishProgress | null;
  inputs: { time: string; threshold: string }; onInputsChange: (value: { time: string; threshold: string }) => void;
  selection: { exchanges: FishExchange[]; includeDuplicates: boolean; includeUsStocks?: boolean }; onSelectionChange: (value: { exchanges: FishExchange[]; includeDuplicates: boolean; includeUsStocks?: boolean }) => void;
  onStart: (settings: FishScanSettings) => void; onCancel: () => void;
  onImportCabin?: React.ComponentProps<typeof FishCabinTransfer>['onImport'];
  onJumpQuality?: (source: TradeSignal) => void;
  onRateQuality?: (source:TradeSignal,value:number)=>void;
  onJump: (id: string) => void; onDelete: (id: string) => void; onRate: (id: string, value: number) => void;
  jumpingSignalId: string | null; qualityJumpPending?: boolean; tradedDayIndex: Set<string>; campaignDayIndex: Set<string>;
}
/**
 * 【用户要求】2026-10-19「渔这里，界面要简单一点，只用显示命中以及加载进度，其他的都折叠收起来，用非常隐形的符号做入口」：
 * 平时只有一行设置 + 一行「状态 · 命中 · 进度」；交易所勾选收在淡色滑杆图标后（展开状态记在这次浏览里）。
 * 2026-10-19 用户又要求删掉进度旁的「›」明细入口：各家计数与跳过原因不再显示，只在整次扫描失败时写出报错。
 */
// 卡片的读写与默认算法放在 lib/fish/cards.ts：定时自动捕捞也读同一份
export {FISH_DEFAULT_ALGORITHMS};
const cleanPreference=(p:FishPreference):FishPreference=>({...p,constraints:[]});
const OPEN_KEY = 'veil.fish.open';
const catchingDefaultKey = () => getUserPrefix() + FISH_CAPTURE_OPEN_KEY;
const captureChannels = [
  { id: 'compass', name: '趋势指南针', owner: '领航员' },
  { id: 'evidence', name: '趋势证据+', owner: '领航员' },
  { id: 'razor', name: '奥卡姆剃刀', owner: '安检员' },
  { id: 'other', name: '其他', owner: '来源市场、模式与频率、邮件提醒' },
] as const;
type CaptureChannel = typeof captureChannels[number]['id'];
type FishOpen = { progressive: boolean; settings: boolean; catching: boolean; cabin: boolean; algorithms: boolean };
function readCatchingDefault() {
  try {
    const saved = readPersistedStateRaw(catchingDefaultKey());
    return saved === null ? FISH_PANEL_DEFAULTS.catching : saved === 'true';
  } catch { return FISH_PANEL_DEFAULTS.catching; }
}
// 本次浏览里手动切换过的面板保持该状态。
function readOpen(): FishOpen {
  const pick = (v: unknown, fallback: boolean) => typeof v === 'boolean' ? v : fallback;
  const catching = readCatchingDefault();
  try { const v = JSON.parse(sessionStorage.getItem(OPEN_KEY) ?? '{}'); return { progressive: pick(v.progressive, true), settings: v.settings === true, catching: pick(v.catching, catching), cabin: pick(v.cabin, FISH_PANEL_DEFAULTS.cabin), algorithms: pick(v.algorithms, true) }; }
  catch { return { progressive: true, settings: false, catching, cabin: FISH_PANEL_DEFAULTS.cabin, algorithms: true }; }
}
const coverageUnits = (hours: number) => hours < 1 ? 60 : 1;
const coverageText = (hours: number) => coverageUnits(hours) === 60 ? fishIntervalMinutes(hours) + ' 分钟' : hours + ' 小时';
const STATUS: Record<FishProgress['status'], string> = { running: '捕捞中', complete: '捕捞完成', cancelled: '已取消', aborted: '已中止', skipped: '已跳过' };

export function FishPanel(p: FishPanelProps) {
  const [error,setError]=useState(''),defs=useFishFeatures();
  const [captureMenu,setCaptureMenu]=useState(false);
  const captureTrigger=useRef<HTMLButtonElement>(null);
  const [channel, setChannel] = useState<CaptureChannel>('compass');
  const [showTime, setShowTime] = useState(false);
  const timeId = useId();
  const [open, setOpenState] = useState(readOpen);
  const setOpen = (patch: Partial<FishOpen>) => setOpenState(o => {
    const next = { ...o, ...patch };
    try { sessionStorage.setItem(OPEN_KEY, JSON.stringify(next)); } catch { /* 记不住只是下次要再点 */ }
    return next;
  });

  const userId = getUserId(), owner = getUserPrefix();
  const openDefaultKey = owner + FISH_CAPTURE_OPEN_KEY;
  useEffect(() => {
    const refresh = () => setOpenState(readOpen());
    const onStorage = (event: StorageEvent) => { if (event.key === openDefaultKey) refresh(); };
    const unsubscribe = subscribePersistedStateHydration(openDefaultKey, refresh);
    window.addEventListener('storage', onStorage);
    refresh();
    return () => { unsubscribe(); window.removeEventListener('storage', onStorage); };
  }, [openDefaultKey]);
  const captureDevice = useFishDeviceRole(userId,'capture');
  const jumpQuality = (source: TradeSignal) => p.onJumpQuality ? p.onJumpQuality(source) : p.onJump(source.id);
  const canJumpQuality = (source: TradeSignal) => (!p.jumpingSignalId || p.qualityJumpPending && p.jumpingSignalId !== source.id) && !!signalChartSymbol(source)
    && (!!p.onJumpQuality || p.signals.some(signal => signal.id === source.id));
  const {settings: savedAccountSettings, save: saveAccountSettings, lookback, saveLookback, downwardWick, saveDownwardWick, turnover, saveTurnover}=useFishAccountSettings();
  const [savingParameters,setSavingParameters]=useState(false);
  const [savedNotice,setSavedNotice]=useState<{owner:string;text:string}|null>(null);
  const [lookbackDraft, setLookbackDraft] = useState<{ value: string; units: number } | null>(null);
  const [intervalDraft, setIntervalDraft] = useState<string | null>(null);
  const [preferredUnits, setPreferredUnits] = useState<number>();
  useEffect(() => { setLookbackDraft(null); setIntervalDraft(null); setPreferredUnits(undefined); }, [owner]);
  const lookbackHours = resolveFishCaptureLookback(lookback, p.auto);
  const units = lookbackDraft?.units ?? preferredUnits ?? coverageUnits(lookbackHours);
  const draftHours = () => lookbackDraft ? validateFishLookback(Number(lookbackDraft.value) / lookbackDraft.units) : lookbackHours;
  const updateLookback = async (hours: number, followsInterval = false) => {
    setLookbackDraft(null);
    setError('');
    try { await saveLookback(hours, followsInterval); }
    catch (e) { if (getUserPrefix() === owner) setError(e instanceof Error ? e.message : '覆盖时间无效'); }
  };
  const applyLookback = () => {
    if (!lookbackDraft) return;
    try { void updateLookback(draftHours()); }
    catch (e) { setError(e instanceof Error ? e.message : '覆盖时间无效'); }
  };
  const [initialSubmission] = useState(()=>readSubmittedFishAlgorithms(owner));
  const [pendingAlgorithmOwner, setPendingAlgorithmOwner] = useState<string>(()=>initialSubmission ? owner : undefined);
  const loadCards=()=>{const cards=p.defaultAlgorithms?defaultCards(p.defaultAlgorithms,defs.map(d=>d.id)):[];return cards.length?cards:readCards();};
  const [initialCards]=useState(()=>initialSubmission?.cards ?? loadCards());
  // 【用户要求】2026-12-18 嗅探角色（sniff-roles-v1）：卡分成嗅探 1 号、2 号……，每个角色自选合并方式与剃刀，角色之间默认并集。
  const [initialRoles]=useState(()=>withSniffRoles(initialCards,initialSubmission?initialSubmission.roles:readFishSniffRoles(),storedCombination(initialSubmission) ?? readFishCaptureCombination()));
  const joinGroup = useId();
  const [roleJoin,setJoinState]=useState<'and'|'or'>(()=>initialSubmission ? initialSubmission.roleJoin ?? 'or' : readFishRoleJoin());
  const setRoleJoin=(join:'and'|'or')=>{
    setJoinState(join);
    try { writePersistedStateRaw(fishSniffRolesKey()+'.join',join); } catch { /* 本机草稿不可写 */ }
  };
  const [roles,setRolesState]=useState<FishSniffRole[]>(initialRoles.roles);
  const setRoles=(next:FishSniffRole[])=>{setRolesState(next);try{writePersistedStateRaw(fishSniffRolesKey(),JSON.stringify(next));}catch{/* 记不住只是下次要再设 */}};
  const [firstRole,setFirstRole]=useState<string|undefined>(()=>initialRoles.cards[0]?.role);
  const [extraCards,setExtraCards]=useState<FishCard[]>(()=>initialRoles.cards.slice(1));
  const [firstEnabled,setFirstEnabled]=useState(()=>initialCards[0]?.enabled??true);
  const [selected,setSelected]=useState(()=>initialCards[0]?.featureId??'cbi2'),[pref,setPref]=useState<FishPreference>(()=>initialCards[0]?.pref??cleanPreference(readFishPreference('cbi2')));
  const [firstFrozen, setFirstFrozen] = useState<FishCaptureDefinition>(() => initialCards[0]?.frozen);
  const firstCard: FishCard = useMemo(() => ({ id: 'first', featureId: selected, enabled: firstEnabled, pref, frozen: firstFrozen, ...(firstRole?{role:firstRole}:{}) }),
    [selected, firstEnabled, pref, firstFrozen, firstRole]);
  const currentCards = useMemo(() => [firstCard, ...extraCards], [firstCard, extraCards]);
  // 捕捞用的合并方式：单角色＝该角色的合并方式（交集 / 先后补齐 / 并集），多个角色＝角色组（同一个币只算 1 条）
  const combinationSig = JSON.stringify(sniffRoleCombination(currentCards, roles, roleJoin));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const combination = useMemo<FishCombination>(() => JSON.parse(combinationSig), [combinationSig]);
  const replaceCards = ([first, ...rest]: FishCard[]) => {
    setSelected(first?.featureId ?? 'cbi2');
    setFirstEnabled(first?.enabled ?? true);
    setPref(first?.pref ?? cleanPreference(readFishPreference('cbi2')));
    setFirstFrozen(first?.frozen);
    setFirstRole(first?.role);
    setExtraCards(rest);
  };
  const replaceAlgorithms = (cards: FishCard[], savedRoles: unknown, legacy: FishRoleMode) => {
    const next = withSniffRoles(cards, savedRoles, legacy);
    setRoles(next.roles);
    replaceCards(next.cards);
  };
  const cardsOwner=useRef(owner);
  useEffect(()=>{p.onCardsChange?.(currentCards);},[currentCards,p.onCardsChange]);
  useEffect(()=>{if(cardsOwner.current!==owner)return;try{writePersistedStateRaw(cardsKey(),JSON.stringify(currentCards));}catch{/* Local storage may be full or disabled. */}},[currentCards,owner]);
  const [suggestion,setSuggestion]=useState<FishSuggestion|null>(()=>latestFishSuggestion('cbi2'));
  const [suggestionProgress,setSuggestionProgress]=useState<FishSuggestionProgress|null>(null);
  const suggestionController=useRef<AbortController|null>(null);
  /** 正在算的这一次：auto = 打开时后台自动算（不锁设置，开始捕捞时让路）；manual = 点计算图标（锁定，可取消）。 */
  const suggestionRun=useRef<{mode:'auto'|'manual';key:string;done:Promise<void>;target?:string}|null>(null);
  const autoTried=useRef(new Set<string>());
  // Saving the coverage alone must preserve edits in the algorithm cards and other controls.
  const accountAlgorithmKey=useMemo(()=>stableEntryJson([savedAccountSettings?.cards,storedCombination(savedAccountSettings),savedAccountSettings?.roles,savedAccountSettings?.roleJoin]),[savedAccountSettings]);
  const accountSelectionKey=JSON.stringify(savedAccountSettings?.selection);
  useEffect(()=>()=>{suggestionController.current?.abort();suggestionController.current=null;},[owner]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(()=>{
    cardsOwner.current=owner;
    const pending = readSubmittedFishAlgorithms(owner);
    setPendingAlgorithmOwner(pending ? owner : undefined);
    setRoleJoin(pending ? pending.roleJoin ?? 'or' : readFishRoleJoin());
    replaceAlgorithms(pending?.cards ?? loadCards(), pending ? pending.roles : readFishSniffRoles(), storedCombination(pending) ?? readFishCaptureCombination());
    setSuggestion(latestFishSuggestion(selected));setSuggestionProgress(null);
  },[owner,accountAlgorithmKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(()=>{if(savedAccountSettings)p.onSelectionChange(savedAccountSettings.selection);},[owner,accountSelectionKey]);
  const listedDef=defs.find(d=>d.id===selected) ?? (!firstFrozen && !savedAccountSettings && !readSubmittedFishAlgorithms(owner)
    ? defs.find(d=>d.id==='cbi2') ?? defs[0] : undefined);
  // 【用户要求】2026-10-19「保证内在统一」：渔与 K 线图、Deep dig 读同一份定义，没有「内置 / Deep dig」之分
  const def=firstFrozen?.definition??listedDef;
  useEffect(()=>{if(!firstFrozen&&def&&selected!==def.id){setSelected(def.id);setPref(cleanPreference(readFishPreference(def.id)));}},[def?.id,selected,firstFrozen]);
  const update=(next:FishPreference)=>{if(!def)return;setPref(next);if(!firstFrozen&&!next.crossing&&!next.originCrossing)saveFishPreference(def.id,next);setError('');};
  const [autoSuggesting,setAutoSuggesting]=useState(false);
  const {exchanges,includeDuplicates,includeUsStocks=false}=p.selection,suggesting=suggestionProgress?.status==='running'&&!autoSuggesting,running=savingParameters||p.progress?.status==='running'||suggesting||!!p.reconstructionRunning;
  const savedRazors=savedAccountSettings?.razors;
  const compiled=useMemo(()=>{try{const definition=captureCardDefinition(firstCard,listedDef);if(!definition)throw new Error('Deep dig 里没有可用特征值');const plan=compileFishPreference(definition,pref,undefined,savedRazors,roles.find(r=>r.id===firstCard.role)?.razorId);return {plan,error:plan.unavailable??''};}catch(e){return {plan:null,error:e instanceof Error?e.message:String(e)};}},[firstCard,listedDef,pref,savedRazors,roles]);
  const multiple=useMemo(()=>fishCardPlans(currentCards,defs,savedRazors,roles),[currentCards,defs,savedRazors,roles]);
  const pool=multiple.pool;
  const emailAlgorithms = useMemo(() => pool.flatMap(plan => fishEmailAlgorithm({
    featureId:plan.def.id, featureShort:plan.def.short, statistic:plan.statisticName,
  }) ?? []), [pool]);
  const selectionKeys=multiple.plans.map(fishSelectionKey),selectionSignature=JSON.stringify(selectionKeys);
  const [staleRound,setStaleRound]=useState(false);
  // 只有用户自己改了勾选 / 合并方式 / 阈值才重新合并本轮结果；刚出现一轮（扫完或刷新后恢复）时不动它——
  // 默认卡升级或重新打开时不重新合并上一轮，保留已有新鱼。
  const recombineArmed=useRef(false);
  useEffect(()=>{if(!p.hasRound||running){recombineArmed.current=false;return;}if(!recombineArmed.current){recombineArmed.current=true;setStaleRound(false);return;}if(multiple.error&&multiple.error!=='请启用至少一个算法'){setStaleRound(true);return;}setStaleRound(!p.onRecombine?.(combination,selectionKeys,multiple.plans));},[selectionSignature,multiple.error,combinationSig,p.hasRound,running,p.onRecombine]);
  // 进度悬停里的「算法 n」用卡片上的编号（停用的卡不参与，编号不顺延）
  const enabledCardNumbers=[firstEnabled,...extraCards.map(c=>c.enabled)].flatMap((on,i)=>on?[i+1]:[]);
  // 对不上本轮时说清楚原因：只是阈值放宽了，就告诉本轮按多少扫的、往哪边调能即时过滤
  const staleText=useMemo(()=>{
    for(const [j,plan] of multiple.plans.entries()){
      const bases=(p.roundPlans??[]).filter(b=>sameFamily(b,plan));
      if(!bases.length||bases.some(b=>fishTightenable(b,plan)))continue;
      if(plan.settings.originCrossing||bases.some(b=>b.settings.originCrossing))return '趋势起源设置已变更，请重新捕捞。';
      if(plan.settings.crossing||bases.some(b=>b.settings.crossing))return '穿越设置已变更，请重新捕捞。';
      if(plan.settings.range||bases.some(b=>b.settings.range))return `算法 ${enabledCardNumbers[j]??j+1} 的新数值范围超出了上轮已扫范围，请重新捕捞以覆盖新增区间。`;
      const d=plan.settings.direction,edge=d==='>'?Math.min(...bases.map(b=>b.settings.threshold)):Math.max(...bases.map(b=>b.settings.threshold));
      return `算法 ${enabledCardNumbers[j]??j+1} 本轮按 ${d} ${edge} 扫过：阈值${d==='>'?'调大':'调小'}（${d==='>'?'≥':'≤'} ${edge}）可即时过滤，${d==='>'?'调小':'调大'}要重新捕捞。下面仍是上一轮的结果。`;
    }
    return '刚改的设置上一轮没算过，下面仍是上一轮的结果；点「开始捕捞」按新设置重算。';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[selectionSignature,p.roundPlans]);
  const [captureCopyRevision, setCaptureCopyRevision] = useState(0);
  const draftScope = owner + ':' + captureCopyRevision;
  type CaptureDraft = {continuityGap?:string; razors?:RazorDraft;flow?:CaptureFlowSettings; wick?: WickDraft; turnover?: FishTurnoverSettings; exclusions?: IndicatorVetoDraft[]; fromPreset?: boolean};
  const restored = useMemo<CaptureDraft>(() => {
    const submitted = readSubmittedFishAccountProfile(owner);
    return {flow:submitted?.flow, continuityGap:submitted?.continuityGapHours?.toString(), exclusions:readSubmittedExclusions(owner)};
  }, [owner, captureCopyRevision]);
  const [edited, setEdited] = useState<{scope:string; fields:CaptureDraft}>();
  const fields = edited?.scope === draftScope ? edited.fields : restored;
  const editFields = (patch: CaptureDraft) => setEdited(current => ({
    scope:draftScope, fields:{...(current?.scope === draftScope ? current.fields : restored), ...patch},
  }));
  const razorEditor=useRazorEditor(savedRazors,fields.razors,running,razors=>editFields({razors}));
  const exclusionState = useCaptureExclusionState(userId, open.settings);
  // A saved account list arriving late takes precedence over an unsubmitted preset, including an explicit [].
  const superseded = fields.fromPreset && exclusionState.raw !== null && !readSubmittedExclusions(owner);
  const draftExclusions = superseded ? undefined : fields.exclusions;
  const savedGap = savedAccountSettings?.continuityGapHours;
  const gapText = fields.continuityGap ?? String(savedGap ?? DEFAULT_CONTINUITY_GAP_HOURS);
  const gapHours = gapText.trim() ? Number(gapText) : NaN;
  const gapInvalid = !Number.isFinite(gapHours) || gapHours < 0 || gapHours > MAX_CONTINUITY_GAP_HOURS;
  const continuityFields = () => ({continuityGapHours:validateContinuityGapHours(gapHours)});
  const flowDraft = fields.flow ?? savedAccountSettings?.flow ?? initialCaptureFlow;
  const flowHint = flowDraft.version===A45_FULL_VERSION ? '方案 A · 15% · 回撤不降档' : flowDraft.version===A45_X3_VERSION ? '方案 A · 15%' : flowDraft.version===A45_VERSION ? '方案 A' : [flowDraft.cba && (flowDraft.mode==='protect'?'联合 CBA':'短窗 CBA'),
    flowDraft.ctba && 'CTBA', flowDraft.crowd && '拥挤度'].filter(Boolean).join(' · ') || '已关闭';
  const turnoverDraft = fields.turnover ?? turnover;
  const wickDraft = fields.wick ?? wickDraftFrom(downwardWick);
  const turnoverHint = !turnoverDraft.enabled ? '已关闭' : turnoverDraft.floors.every(f => Number.isFinite(f.min) && f.min > 0)
    ? turnoverDraft.floors.map(f => f.hours + 'h\u00a0' + formatTurnoverWan(f.min).replace(' ', '\u00a0')).join(' · ') : '待填写';
  const wickHint = !wickDraft.enabled ? '已关闭' : Number(wickDraft.duration) > 0 && Number(wickDraft.multiple) > 0
    ? `${wickDraft.duration} ${wickDraft.unit === 'hour' ? '小时' : '分钟'} · ${wickDraft.multiple} × ATR` : '待填写';
  const exclusionRows = draftExclusions ?? exclusionState.defaults;
  const blacklistDraft = useMemo(() => ({current: null as BlacklistDraft | null}), [owner]);
  const blacklistEditor = useRef<BlacklistEditor>(null);
  // 方案 0：按旧版全局剃刀当前显示的数值汇总；账号算法条件尚未读完时不提供汇总，免得漏项。
  const legacyRazors=():LegacyRazorSource=>{
    let saved:IndicatorVetoDraft[]=[];
    try{saved=indicatorVetoDrafts(validateCaptureExclusions(JSON.parse(exclusionState.raw??'[]')))??[];}catch{/* 显示为空，由用户手动补 */}
    return {flow:flowDraft,turnover:turnoverDraft,wick:wickDraft,blacklist:savedBlacklist(),rows:exclusionRows??saved};
  };
  const [saveError, setSaveError] = useState('');
  const prepareAccountSave = (profile: FishAccountSettings) => {
    const acknowledge = rememberFishAlgorithmSubmission(owner, profile);
    setPendingAlgorithmOwner(owner);
    return async () => {
      await saveAccountSettings(profile);
      acknowledge();
      if (getUserPrefix() === owner && !readSubmittedFishAlgorithms(owner)) setPendingAlgorithmOwner(undefined);
    };
  };
  // 【用户要求】2026-12-07 改了阈值却按上一轮阈值捕捞：账号写入没确认时，自动捕捞仍读账号里的旧设置。
  // 未确认的那份提交在后台按 30 秒、1、2、5 分钟自动重存，直到账号确认；只重存当时提交的内容，不带上之后的新编辑。
  const [autoRetry,setAutoRetry]=useState(0);
  useEffect(()=>{
    if(!userId||pendingAlgorithmOwner!==owner||savingParameters)return;
    const timer=setTimeout(()=>{
      const submitted=readSubmittedFishAccountProfile(owner);
      if(!submitted||getUserPrefix()!==owner)return;
      setAutoRetry(round=>round+1);
      void prepareAccountSave(submitted)().then(()=>setSaveError('')).catch(()=>{/* 下一轮继续重试，按钮仍可手动保存。 */});
    },[30,60,120,300][Math.min(autoRetry,3)]*1000);
    return()=>clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[userId,pendingAlgorithmOwner,owner,savingParameters,autoRetry]);
  const parameterDraft=():FishAccountSettings=>({version:1,...continuityFields(),...captureFlowFields(flowDraft),...((fields.razors||savedRazors)?{razors:fields.razors?parseRazors(fields.razors):savedRazors}:{}),cards:currentCards.map(c=>({...c,pref:{...c.pref,lastSuggestion:undefined}})),...combinationFields(legacyRoleCombination(currentCards,roles)),roles,...(roleJoin==='and'?{roleJoin}:{}),lookbackHours:lookbackDraft?draftHours():lookback.hours,lookbackFollowsInterval:!lookbackDraft&&lookback.followsInterval,downwardWick:readLegacyFishDownwardWick(owner),selection:p.selection,captureScheduleRevision:savedAccountSettings?.captureScheduleRevision,...(p.auto?{auto:fishAutoAccountSchedule({mode:p.auto.mode,hours:p.auto.hours}, savedAccountSettings?.auto)}:{})});
  const saveParameters = async () => {
    setSavingParameters(true);
    setSaveError('');
    setSavedNotice(null);
    let checkingFilters = false;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const profile = parameterDraft();
      const checked = fishCardPlans(profile.cards, defs, profile.razors, profile.roles);
      if (checked.error) {
        setChannel(checked.error.includes('趋势证据') ? 'evidence' : 'compass');
        setOpen({ algorithms: true });
        throw new Error(checked.error);
      }
      if (!p.selection.exchanges.length) {
        setChannel('other');
        throw new Error('请至少选择一家交易所');
      }
      checkingFilters = true;
      if (profile.auto) {
        profile.captureScheduleRevision = crypto.randomUUID();
      }
      const wick = fields.wick && parseWickDraft(fields.wick);
      const nextTurnover = fields.turnover && validateFishTurnoverSettings(fields.turnover);
      const exclusions = exclusionRows && validateCaptureExclusions(parseIndicatorVetoRows(exclusionRows));
      const saveBlacklist = blacklistEditor.current?.prepareSave();
      checkingFilters = false;
      if (getUserPrefix() !== owner) throw new Error('捕捞账号已切换');
      const saveProfile = userId && prepareAccountSave(profile);
      const runSave = async () => {
        // A blacklist edit merges against the latest account list before we write the other preferences.
        if (saveBlacklist) await saveBlacklist();
        if (getUserPrefix() !== owner) throw new Error('捕捞账号已切换');
        if (exclusions && exclusionState.defaults && readPersistedStateRaw(exclusionState.key) !== null) {
          throw Error('账号已有排除条件更新，请核对后再保存');
        }
        const writes: Promise<void>[] = [];
        if (wick) writes.push(saveDownwardWick(wick));
        if (nextTurnover) writes.push(saveTurnover(nextTurnover));
        if (exclusions) {
          rememberSubmittedExclusions(owner, exclusions);
          writes.push(saveCaptureExclusions(userId, exclusions));
        }
        if (saveProfile) writes.push(saveProfile());
        const results = await Promise.allSettled(writes);
        const failure = results.find(result => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
      };
      await Promise.race([
        runSave(),
        new Promise<never>((_resolve, reject) => {
          saveTimer = setTimeout(() => reject(new Error('保存超时（超过 25 秒未收到云端确认），请检查网络后重试')), 25_000);
        }),
      ]);
      if (getUserPrefix() !== owner) throw new Error('捕捞账号已切换');
      if (!userId) {
        const key = owner + captureProfileKey(owner, profile);
        if (!writePersistedStateRaw(key, JSON.stringify(profile))) throw new Error('本机未能保存捕捞参数');
        notifyPersistedStateHydrated(key);
      }
      if (exclusions) rememberSubmittedExclusions(owner);
      setEdited(current => current === edited ? {scope:draftScope, fields:{}} : current);
      const stamp = formatUTC8(Date.now()).slice(11, 19);
      setSavedNotice({ owner, text: userId ? `已保存并同步 · ${stamp}` : `已保存到本机 · ${stamp}` });
      toast.success(userId ? '捕捞设置已同步到账号' : '捕捞设置已保存到本机');
    } catch (cause) {
      if (checkingFilters) setChannel('razor');
      setSaveError(cause instanceof Error ? cause.message : String(cause));
    } finally { clearTimeout(saveTimer); setSavingParameters(false); }
  };

  const suggestionCompiled=useMemo(()=>{try{if(pref.originCrossing||pref.crossing||isDbl5CaptureLine(firstCard.featureId))return null;const definition=captureCardDefinition(firstCard,listedDef);if(!definition)return null;return compileFishPreference(definition,pref,pref.threshold.trim()?Number(pref.threshold):0);}catch{return null;}},[firstCard,listedDef,pref,savedRazors,roles]);
  const library=p.librarySignals??[],suggestionKey=suggestionCompiled?fishSuggestionKey(suggestionCompiled,library):'';
  useEffect(()=>{const cached=readFishSuggestion(suggestionKey);setSuggestion(previous=>previous?.key===suggestionKey?previous:cached?{...cached,cacheHit:true}:previous?.featureId===def?.id?previous:def?latestFishSuggestion(def.id):null);},[suggestionKey,def?.id,owner]);
  const plan=compiled.plan??suggestionCompiled;
  const suggestionStale=!!suggestion&&suggestion.key!==suggestionKey;
  const prefRef=useRef(pref);prefRef.current=pref;
  // 异步算完再写回输入时用最新的那份：用闭包里的旧值会把之后才填的「时间」冲回去（2026-10-20 交集「捕不到」的根因之一）
  const inputsRef=useRef(p.inputs);inputsRef.current=p.inputs;
  /** 每张附加算法卡的建议：按该卡设置编译（阈值不影响分布），同设置的卡共用一份缓存。 */
  const [suggestionVersion,setSuggestionVersion]=useState(0);
  /** 这次打开算出但没进缓存的结果（有临时失败时不缓存），也照样显示。 */
  const memResults=useRef(new Map<string,FishSuggestion>());
  const extraSuggest=useMemo(()=>extraCards.map(c=>{
    try{const d=captureCardDefinition(c,defs.find(d=>d.id===c.featureId));if(!d||!c.enabled||c.pref.originCrossing||c.pref.crossing||isDbl5CaptureLine(c.featureId))return null;const plan=compileFishPreference(d,c.pref,0);if(plan.unavailable)return null;const key=fishSuggestionKey(plan,library);return {id:c.id,plan,key,cached:readFishSuggestion(key)??memResults.current.get(key)??null,queued:!RECORDED_RANGES[c.featureId]&&!autoTried.current.has(key)};}catch{return null;}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }),[extraCards,defs,library,suggestionVersion]);
  const calculateSuggestion=async(mode:'auto'|'manual'='manual',target:{id:string;plan:FishProgram}|null=null)=>{
    const targetPlan=target?.plan??suggestionCompiled;
    if(!targetPlan||targetPlan.unavailable||!p.onSuggest||running)return;
    // 同一个取数器一次只算一份：手动点时先停掉后台那份、等它收尾
    const pending=suggestionRun.current;if(pending){suggestionController.current?.abort();await pending.done;}
    const mine=new AbortController();suggestionController.current=mine;
    const samples=[...library],frozen=targetPlan,key=fishSuggestionKey(frozen,samples);
    if(mode==='manual')setError('');
    setAutoSuggesting(mode==='auto');setSuggestionProgress({status:'running',phase:'signals',done:0,total:0,current:''});
    const valid=()=>suggestionController.current===mine&&!mine.signal.aborted;
    const done=(async()=>{try{
      const result=await p.onSuggest!({plan:frozen,signals:samples,signal:mine.signal,force:mode==='manual',onProgress:value=>{if(suggestionController.current===mine)setSuggestionProgress(value);}});
      if(!valid())return;
      memResults.current.set(key,result);setSuggestionVersion(v=>v+1);
      // 阈值为空、或仍是上次自动填的建议值时填入；手动改过的不覆盖
      if(target){
        if(mode==='auto'&&savedAccountSettings){setSuggestionProgress(null);return;}
        setExtraCards(cs=>cs.map(c=>{if(c.id!==target.id||c.pref.originCrossing||c.pref.crossing)return c;const t=suggestedFishThreshold(result,c.pref.direction);if(t===null||!mayFillFishThreshold(c.pref.threshold,c.pref.lastSuggestion))return c;return {...c,pref:{...c.pref,threshold:String(t),lastSuggestion:String(t)}};}));
        setSuggestionProgress(null);return;
      }
      const current=prefRef.current,threshold=suggestedFishThreshold(result,current.direction);
      if(!current.crossing&&!current.originCrossing&&(mode==='manual'||!savedAccountSettings)&&threshold!==null&&mayFillFishThreshold(current.threshold,current.lastSuggestion)){const value=String(threshold);update({...current,threshold:value,lastSuggestion:value});p.onInputsChange({...inputsRef.current,threshold:value});}
      setSuggestion(result);setSuggestionProgress(value=>value?{...value,status:'complete'}:null);
    }catch(e){if(suggestionController.current===mine){setSuggestionProgress(value=>value?{...value,status:mine.signal.aborted?'cancelled':'aborted'}:null);if(!mine.signal.aborted&&mode==='manual')setError(e instanceof Error?e.message:String(e));}}
    finally{if(suggestionController.current===mine)suggestionController.current=null;if(suggestionRun.current?.done===done){suggestionRun.current=null;setAutoSuggesting(false);}}})();
    suggestionRun.current={mode,key,done,target:target?.id??'first'};
  };
  // 【用户要求】2026-10-19「默认的建议区间…源于信号库中所有信号的统计」：当前设置还没有建议时，打开就在后台算；
  // 设置一变（换特征值 / 序列 / 约束 / 公式 / 信号库）先停掉旧的再按新设置算；同一设置每次打开只自动算一次
  const scanning=p.progress?.status==='running';
  // 已有截图记录区间的卡只在点击刷新时计算；其余卡保留按顺序的后台建议。
  const queueKeys=[suggestionKey,...extraSuggest.map(x=>x?.key??'')].filter(Boolean).join('\n');
  useEffect(()=>{
    const queue:{key:string;target:{id:string;plan:FishProgram}|null}[]=[...(suggestionKey&&firstEnabled&&!RECORDED_RANGES[selected]?[{key:suggestionKey,target:null}]:[]),...extraSuggest.flatMap(x=>x&&!RECORDED_RANGES[x.plan.def.id]?[{key:x.key,target:{id:x.id,plan:x.plan}}]:[])];
    const run=suggestionRun.current;
    if(run?.mode==='auto'&&!queue.some(q=>q.key===run.key))suggestionController.current?.abort();
    if(p.hasRound||!library.length||scanning||p.reconstructionRunning||suggestionRun.current)return;
    const next=queue.find(q=>!autoTried.current.has(q.key)&&!readFishSuggestion(q.key));
    if(!next)return;
    const timer=setTimeout(()=>{if(suggestionRun.current||autoTried.current.has(next.key))return;autoTried.current.add(next.key);void calculateSuggestion('auto',next.target);},800);
    return()=>clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[queueKeys,selected,firstEnabled,scanning,library.length,autoSuggesting,p.reconstructionRunning,p.hasRound]);
  // 方向一换，阈值仍是上次自动填的建议时改填另一端（> 取 P25，< 取 P75）；分布与方向无关，不用重算
  const changeDirection=(direction:'>'|'<')=>{
    const fill=suggestion&&!suggestionStale?suggestedFishThreshold(suggestion,direction):null;
    if(fill!==null&&pref.lastSuggestion!==undefined&&mayFillFishThreshold(pref.threshold,pref.lastSuggestion)){const value=String(fill);update({...pref,direction,threshold:value,lastSuggestion:value});p.onInputsChange({...inputsRef.current,threshold:value});}
    else update({...pref,direction});
  };
  const start=async()=>{try{const continuity=continuityFields();const hours=draftHours();if(lookbackDraft)void updateLookback(hours);const settings=parseFishSettings(p.inputs.time,String(multiple.plans[0]?.settings.threshold??0));if(!exchanges.length)throw new Error('请至少选择一家交易所');if(multiple.error&&!(p.onRecombine&&multiple.error==='请启用至少一个算法'))throw new Error(multiple.error);if(p.onRecombine&&!pool.length)throw new Error('没有有效算法');setError('');
    // 后台的建议计算给捕捞让路：先停掉、等它收尾（共用同一个取数器），再开始
    const pending=suggestionRun.current;if(pending){suggestionController.current?.abort();await pending.done;}
    const currentTurnover = readCaptureTurnoverSettings(owner);
    const turnoverFloors = currentTurnover.enabled ? currentTurnover.floors : [];
    const plans=availableCapturePlans(p.onRecombine?pool:multiple.plans,multiple.plans,hours,turnoverFloors);
    p.onStart({...settings,...continuity,...captureFlowFields(savedAccountSettings?.flow),lookbackHours:hours,downwardWick:readFishDownwardWick(owner),feature:plans[0].def,algorithm:plans[0].settings,algorithms:plans.map(p=>({feature:p.def,algorithm:p.settings})),retainMembers:!!p.onRecombine,displayAlgorithmKeys:p.onRecombine?selectionKeys:undefined,combination,exchanges:[...exchanges],includeDuplicates,includeUsStocks,turnoverFloors});}catch(e){setError(e instanceof Error?e.message:String(e));}};
  const windowAnchor=p.progress?.anchorMs,windowHours=p.progress?.lookbackHours;
  const scanWindow = windowAnchor != null && Number.isFinite(windowAnchor) && windowHours !== undefined
    ? { start: formatUTC8(windowAnchor - windowHours * 3_600_000), end: formatUTC8(windowAnchor) }
    : null;
  const {fresh,old}=useMemo(()=>{const fresh:TradeSignal[]=[],old:TradeSignal[]=[];for(const signal of p.signals)(signal.freshCatch&&(signal.fishListUpdatedAt||fishSignalInRoundWindow(signal,{anchorMs:windowAnchor,lookbackHours:windowHours}))?fresh:old).push(signal);return {fresh,old};},[p.signals,windowAnchor,windowHours]);
  const screenedKeys = useMemo(() => screenedSourceKeys(p.quality?.preEntry?.library), [p.quality?.preEntry?.library.rounds, p.quality?.preEntry?.library.records]);
  const visibleFresh = useVisibleFreshFish(fresh, screenedKeys);
  const x = p.progress, auto = p.auto;
  const saveSchedule = (mode: NonNullable<FishPanelProps['auto']>['mode'], hours: number) => {
    setError(auto?.setSchedule({ mode, hours }) ? '' : '捕捞频率未写入浏览器，请保留页面并重试');
  };
  const editRole=(next:FishSniffRole)=>{const list=roles.map(r=>r.id===next.id?next:r);setRoles(list);if(scanning)p.onLiveCombination?.(sniffRoleCombination(currentCards,list,roleJoin));};
  const orderControls = (card: FishCard) => {
    const role = roles.find(r=>r.id===sniffRoleOf(card,roles));
    if(role?.combination!=='ordered')return null;
    // Only include the chosen card and the active slots of this role. Selecting a
    // step on an unchecked card joins it without disturbing other inactive slots.
    const slots=currentCards.flatMap((c,i)=>(c===card||c.enabled)&&sniffRoleOf(c,roles)===role.id?[i]:[]);
    const index=currentCards.indexOf(card);
    const step=slots.indexOf(index)+1;
    return <FishOrderControls index={index+1} step={card.enabled?step:0} count={slots.length} locked={running} move={target=>{
      if(running||target<1||target>slots.length||!Number.isInteger(target))return;
      const ordered=slots.map(i=>currentCards[i]);
      ordered.splice(step-1,1);
      ordered.splice(target-1,0,{...card,enabled:true});
      // Slot IDs stay fixed (particularly "first"). Preferences and frozen formulas travel together.
      const next=[...currentCards];
      slots.forEach((slot,k)=>{next[slot]={...ordered[k],id:currentCards[slot].id};});
      replaceCards(next);
      if(slots[0]===0&&ordered[0]!==currentCards[0])p.onInputsChange({...p.inputs,threshold:next[0].pref.threshold});
    }}/>;
  };
  const addBlocked = running ? (scanning ? '本轮捕捞结束后可增加算法' : '当前操作完成后可增加算法')
    : currentCards.length >= FISH_MAX_ALGORITHMS ? `所有角色合计最多 ${FISH_MAX_ALGORITHMS} 个算法` : undefined;
  const addAlgorithm = (role: string) => {
    if (addBlocked) return;
    const card = {...structuredClone(firstCard), id:crypto.randomUUID(), enabled:true, role};
    setExtraCards(cards=>cards.length >= FISH_MAX_ALGORITHMS-1 ? cards : [...cards,card]);
  };
  const deleteRole=(id:string)=>{
    const list=roles.filter(r=>r.id!==id);
    if(!list.length)return;
    setSavedNotice(null);
    if(saveError.includes('趋势证据'))setSaveError('');
    const to=list[0].id;
    if(sniffRoleOf(firstCard,roles)===id)setFirstRole(to);setExtraCards(cs=>cs.map(c=>sniffRoleOf(c,roles)===id?{...c,role:to}:c));setRoles(list);};
  const ruleText = (scanning||staleRound)&&x?.rule?x.rule:extraCards.length===0?(firstEnabled?fishRuleText(def?.id===ROLLING_RETURN_ID?multiple.plans[0]?.def??def:def,pref.direction,pref.threshold,0,pref.statistic,undefined,pref.crossing,pref.originCrossing):''):joinRuleTexts(multiple.plans.map(p=>fishRuleText(p.def,p.settings.direction,p.settings.threshold,p.texts.length,p.settings.statistic,p.settings.range,p.settings.crossing,p.settings.originCrossing)),combination);
  const captureTemplate = () => {
    const draft = parameterDraft();
    return freezeFishCaptureTemplate({
      continuityGapHours:draft.continuityGapHours,
      ...captureFlowFields(draft.flow), ...(draft.razors?{razors:draft.razors}:{}), cards: draft.cards, ...combinationFields(legacyRoleCombination(draft.cards,roles)), roles: draft.roles, ...(draft.roleJoin?{roleJoin:draft.roleJoin}:{}), selection: p.selection,
      lookback: { hours: draft.lookbackHours, followsInterval: draft.lookbackFollowsInterval },
      ...(auto && { schedule: { mode: auto.mode, hours: auto.hours } }),
      exclusions: exclusionRows ? parseIndicatorVetoRows(exclusionRows) : readCaptureExclusions(owner),
      wick: fields.wick ? parseWickDraft(fields.wick) : readFishDownwardWick(owner),
      turnover: fields.turnover ? validateFishTurnoverSettings(fields.turnover) : readCaptureTurnoverSettings(owner),
    }, defs);
  };
  const applyCaptureSettings = async (profile: FishAccountSettings, wick: FishCaptureTemplateSettings['wick'],
    turnover: FishCaptureTemplateSettings['turnover'], exclusions: CaptureExclusions, schedule?: FishCaptureTemplateSettings['schedule']) => {
    setSavingParameters(true);
    setError('');
    try {
      const pending = suggestionRun.current;
      if (pending) { suggestionController.current?.abort(); await pending.done; }
      if (getUserPrefix() !== owner) throw Error('登录账号已切换');
      const saveProfile = prepareAccountSave(profile);
      const writes = [saveCaptureExclusions(userId, exclusions), saveDownwardWick(wick), saveTurnover(turnover), saveProfile()];
      const scheduleSaved = !schedule || !auto || auto.setSchedule(schedule);
      setRoleJoin(profile.roleJoin ?? 'or');
      replaceAlgorithms(profile.cards, profile.roles, storedCombination(profile)!);
      setLookbackDraft(null);
      setIntervalDraft(null);
      setPreferredUnits(undefined);
      p.onSelectionChange(profile.selection);
      const results = await Promise.allSettled(writes);
      if (getUserPrefix() !== owner) return;
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
      if (!scheduleSaved) throw Error('本机未保存捕捞频率，请重试');
      rememberSubmittedExclusions(owner);
      setCaptureCopyRevision(value => value + 1);
    } finally {
      setSavingParameters(false);
    }
  };
  const applyCaptureTemplate = async (settings: FishCaptureTemplateSettings) => {
    if (running || getUserPrefix() !== owner) throw Error('当前任务结束后可以载入模板');
    validateFishCaptureTemplate(settings);
    const { cards, selection, lookback, schedule, wick, turnover } = structuredClone(settings);
    const combination = storedCombination(settings)!;
    const profile: FishAccountSettings = {
      continuityGapHours:settings.continuityGapHours ?? LEGACY_CONTINUITY_GAP_HOURS,
      version: 1, ...((settings.razors||savedRazors)?{razors:loadRazorBook(savedRazors,settings.razors)}:{}), ...captureFlowFields(structuredClone(settings.flow)), cards, ...combinationFields(combination), ...(settings.roleJoin?{roleJoin:settings.roleJoin}:{}), ...(settings.roles?{roles:structuredClone(settings.roles)}:{}), selection, lookbackHours: lookback.hours, lookbackFollowsInterval: lookback.followsInterval,
      downwardWick: readLegacyFishDownwardWick(owner),
      auto: schedule ? fishAutoAccountSchedule(schedule, savedAccountSettings?.auto) : savedAccountSettings?.auto,
      captureScheduleRevision: schedule ? crypto.randomUUID() : savedAccountSettings?.captureScheduleRevision,
    };
    await applyCaptureSettings(profile, wick, turnover, settings.exclusions ?? [], schedule);
    if (getUserPrefix() === owner) toast.success('捕捞模板已载入');
  };

  return <section className={`fish-workspace mt-2 ${p.fillHeight?'min-h-0 flex-1':'max-h-[65dvh]'} min-w-0 overflow-y-auto overscroll-y-contain`} aria-label="渔" data-testid="fish-panel">
    <section className="fish-stages" aria-labelledby="fish-catching-title" data-testid="fish-catching">
      <h3 className="fish-catching-heading">
        <button id="fish-catching-title" type="button" aria-expanded={open.catching} aria-controls="fish-catching-parts"
          onClick={()=>setOpen({catching:!open.catching})} className={fishSectionHeading}>
          <Radar aria-hidden/><span>捕捞</span>
          <ChevronDown aria-hidden className={`h-3 w-3 text-muted-foreground/70 transition-transform ${open.catching?'rotate-180':''}`}/>
        </button>
      </h3>
    <div id="fish-catching-parts" hidden={!open.catching} className="fish-stages__parts" data-testid="fish-catching-parts">
    <section aria-labelledby="fish-progressive-title" className="fish-stage fish-capture">
      <header className="fish-toolbar sticky top-0 z-10" data-testid="fish-toolbar">
        <div className="fish-toolbar__main">
        <div className="fish-heading"><h4><button id="fish-progressive-title" type="button" aria-expanded={open.progressive}
          aria-controls="fish-progressive-actions fish-catching-content" onClick={()=>setOpen({progressive:!open.progressive})} className={fishSubHeading}>
          <Layers aria-hidden/><span>递进捕捞</span>
          <ChevronDown aria-hidden className={`h-3 w-3 transition-transform text-muted-foreground/70 ${open.progressive?'rotate-180':''}`}/>
        </button></h4><Popover><PopoverTrigger asChild><button type="button" aria-label="捕捞说明" title="捕捞说明" className={fishInfoTrigger}><CircleHelp aria-hidden strokeWidth={1.4} className="h-3 w-3"/></button></PopoverTrigger><PopoverContent align="start" className="max-h-[min(75dvh,var(--radix-popover-content-available-height))] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto space-y-2.5 p-3.5 text-[11px] leading-relaxed" aria-label="捕捞说明">
        <p><a href="/guide#fish-catching" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">阅读完整说明 · 3.3.2 捕捞</a></p>
        {/* 【用户要求】2026-10-21「渔的使用说明点开之后，内容要改成目的、流程（以及伴随的功能介绍）。要精简、只呈现核心要义」 */}
        <section className="space-y-1"><h4 className="text-[11.5px] font-semibold text-foreground">目的</h4>
          <p className="text-muted-foreground">在全市场永续合约里，按你设定的算法找出刚出现信号的标的（鱼），供复盘与交易参考。</p></section>
        <section className="space-y-1"><h4 className="text-[11.5px] font-semibold text-foreground">流程</h4>
          <ol className="list-decimal space-y-1 pl-4 text-muted-foreground marker:text-muted-foreground/60">
            <li><b className="font-medium text-foreground">设算法</b>：每张卡选一个 Deep dig 特征值、方向与阈值（下方有信号库建议区间）；多张卡选交集（全部命中）或并集（任一命中）。</li>
            <li><b className="font-medium text-foreground">捕捞</b>：手动点「开始捕捞」（时间留空 = 现在），或切到自动、每隔所选时长捕一次。自动模式下，覆盖时间默认跟随频率，手动改过后使用所填时长；只收录在该范围内出现、截止时仍满足条件的信号，每个算法分别核验。同一标的两次命中间断不超过 12 小时都算同一段，只记首次，并集换路也算连续；距上次命中超过 12 小时再命中才重新记录。实时捕捞遇到持仓会跳过并中断连续，平仓后下次达标重新记录。指标预热与成交额回看不受此设置缩短。排除稳定币。{turnover.enabled ? `成交额门槛 ${turnover.floors.map(floor => `${floor.hours}h ≥ ${formatTurnoverWan(floor.min)}`).join('、')} USDT，截止前与信号起点前都要满足。` : '成交额过滤已关闭。'}</li>
            <li><b className="font-medium text-foreground">看结果</b>：本轮捕到的进「新鱼」，上一轮的归入「鱼舱」；不手动删除就一直保留。交集 / 并集捕捞中也能随时切换；捕完调严阈值当场重算，不用重扫。</li>
            <li><b className="font-medium text-foreground">跟进</b>：点 → 跳到盘面，打星评分。递进捕捞的「条件设置」可调整算法、市场、时间、频率、过滤和提醒。</li>
          </ol></section>
        {(x?.anchorMs||x?.cutoffMs)&&<p className="border-t border-border/50 pt-2 text-[10.5px] text-muted-foreground/80">{x?.anchorMs?`本轮节点 ${formatUTC8(x.anchorMs)}`:''}{x?.anchorMs&&x?.cutoffMs?' · ':''}{x?.cutoffMs?`本轮阈值 ${captureLimitText(x.direction??plan?.settings.direction??'>',x.threshold??.3,x.range)}`:''}</p>}
          {(suggestion||suggestionProgress)&&<div className="space-y-1 border-l border-border/60 pl-3 text-[10px] text-muted-foreground" data-testid="fish-suggestion-detail">
      {suggestionProgress&&<p role="status">建议{suggestionProgress.status==='running'?'计算中':suggestionProgress.status==='cancelled'?'已取消':suggestionProgress.status==='aborted'?'已中止':'已完成'} · {suggestionProgress.phase==='signals'?'信号样本':'随机对照'} · {suggestionProgress.done} / {suggestionProgress.total} {suggestionProgress.current}</p>}
      {suggestion&&<><p className="whitespace-pre-wrap break-words">{fishSuggestionTitle(suggestion)}</p>{([['信号',suggestion.samples],['随机',suggestion.random]] as const).map(([label,stats])=>stats.failures.length>0&&<details key={label}><summary className="w-fit cursor-pointer">{label}跳过原因（前{stats.failures.length}项）</summary>{stats.failures.map((row,i)=><p key={i} className="break-words">{row.symbol} · {formatUTC8(row.timeMs)} · {row.reason}</p>)}</details>)}</>}
    </div>}
</PopoverContent></Popover>
        </div>
        {captureDevice.enabled && p.auto?.mode === 'auto' && <span className="fish-next" data-testid="fish-auto-next" title={p.auto.lastRunAt?`上次自动 / 手动捕捞：${formatUTC8(p.auto.lastRunAt).slice(0,16)}`:undefined}>{!p.auto.online?'等待联网':!scanning&&p.auto.cooldownUntil&&p.auto.cooldownUntil>Date.now()?`币安限频 · ${formatUTC8(p.auto.cooldownUntil).slice(11,19)} 后补扫`:p.auto.waiting?(p.auto.waitReason || '排队中'):p.auto.nextAt!==null&&p.auto.nextAt>Date.now()?`下次 ${formatUTC8(p.auto.nextAt).slice(5,19)}`:'即将开始'}</span>}
        <div id="fish-progressive-actions" className="fish-controls" hidden={!open.progressive}>
          <div className="fish-period">
            <button type="button" aria-label="设置捕捞时间" aria-expanded={showTime} aria-controls={timeId}
              title={showTime?'收起捕捞时间':'设置捕捞时间（UTC+8）'}
              className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md px-2 text-muted-foreground hover:bg-muted aria-expanded:bg-muted aria-expanded:text-primary"
              onClick={()=>setShowTime(value=>!value)}>
              <Clock3 aria-hidden className="size-3.5 shrink-0"/>
              {!showTime && p.inputs.time.trim() && <span className="truncate font-mono text-[11px] text-primary">{p.inputs.time.trim()}</span>}
            </button>
            <label id={timeId} hidden={!showTime} className="fish-time flex h-7 min-w-0 items-center gap-1.5 rounded-md border border-transparent bg-muted/50 px-2 transition-colors focus-within:border-ring/60 focus-within:bg-background hover:bg-muted" title={p.auto?.mode==='auto'?'自动捕捞始终按当前时间；这里的时间只用于手动点「开始捕捞」':'格式 YYYY-MM-DD HH:mm:ss（UTC+8）；留空 = 币安服务器当前时间'}>
              <input aria-label="捕捞时间（UTC+8）" autoComplete="off" spellCheck={false} placeholder="现在" className="w-[9.5rem] min-w-0 bg-transparent pt-0.5 font-mono tabular-nums text-foreground outline-none placeholder:text-muted-foreground/50 disabled:opacity-60" value={p.inputs.time} disabled={running} onChange={e=>{setError('');p.onInputsChange({...p.inputs,time:e.target.value});}}/>
              <span className="shrink-0 text-[9px] text-muted-foreground/60">UTC+8</span>
            </label>
          </div>
          <div className="fish-actions">
            <Popover open={captureMenu} onOpenChange={setCaptureMenu}>
              <PopoverTrigger asChild>
                <button ref={captureTrigger} type="button" aria-label="递进捕捞条件设置" className={'fish-action fish-conditions ' + qualitySettingsAction}>
                  <Settings2 aria-hidden className="h-3 w-3"/>条件设置
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" collisionPadding={12} aria-label="递进捕捞设置" onCloseAutoFocus={event=>{if(open.settings)event.preventDefault();}} className="w-56 rounded-xl p-1.5">
                {userId && <div className="mb-1 border-b px-2.5 py-1.5">
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
                    启用本机捕捞
                    <Switch checked={captureDevice.enabled} onCheckedChange={captureDevice.setEnabled}
                      disabled={savingParameters} aria-label="启用本机捕捞"/>
                  </label>
                </div>}
                {captureChannels.map(({id,name})=>{
                  const Icon=id==='compass'?Compass:id==='evidence'?ListChecks:id==='razor'?ShieldCheck:Settings2;
                  return <button key={id} type="button" aria-controls="fish-capture-settings"
                    className="flex min-h-8 w-full items-center gap-2 rounded px-2.5 py-1 text-left text-xs outline-none hover:bg-muted focus-visible:bg-muted"
                    onClick={()=>{setChannel(id);setOpen({settings:true});setCaptureMenu(false);}}>
                    <Icon aria-hidden className="size-3.5 text-muted-foreground"/>{name}
                    <ChevronRight aria-hidden className="ml-auto size-3.5 text-muted-foreground"/>
                  </button>;
                })}
              </PopoverContent>
            </Popover>
            {running
              ?<button type="button" disabled={!scanning&&!suggesting} className="fish-action inline-flex items-center transition-colors disabled:opacity-40" onClick={()=>suggesting?suggestionController.current?.abort():p.onCancel()}><Square aria-hidden className="h-2.5 w-2.5 fill-current"/>取消</button>
              :<button type="button" className="fish-action fish-start inline-flex items-center transition-colors disabled:opacity-40" disabled={!captureDevice.enabled||running||!!multiple.error&&!(p.onRecombine&&multiple.error==='请启用至少一个算法')} onClick={()=>void start()}><Play aria-hidden className="h-2.5 w-2.5 fill-current"/>开始捕捞</button>}
          </div>
        </div>
        </div>
      <div className="fish-run-line relative">{scanning && x && x.total > 0 && <span role="progressbar" aria-label="捕捞进度" aria-valuemin={0} aria-valuemax={x.total} aria-valuenow={Math.min(x.done, x.total)} className="absolute bottom-0 left-0 h-[2px] rounded-r-full bg-primary transition-[width] duration-300" style={{ width: `${Math.min(100, (x.done / x.total) * 100)}%` }} />}</div>
      </header>
      <div id="fish-catching-content" hidden={!open.progressive}>
    <Dialog open={open.settings} onOpenChange={settings=>setOpen({settings})}>
      {open.settings && <FishConditionDialogContent onCloseAutoFocus={event=>{
        event.preventDefault();
        captureTrigger.current?.focus({preventScroll:true});
      }}>
        <FishConditionSettings dialog imageExport title={`递进捕捞 · ${captureChannels.find(item=>item.id===channel)?.name}`}
          description="四个页面共用一套捕捞设置。另存为模板会创建副本，不影响当前设置。">
    <section id="fish-capture-settings" aria-label="递进捕捞设置" className="fish-capture-settings">
      <fieldset disabled={savingParameters} className="min-w-0">
      <FishCaptureTemplates key={owner} owner={userId} locked={running} snapshot={captureTemplate} apply={applyCaptureTemplate}
        actions={<>
          <SettingsImageButton/>
          <button type="button" disabled={savingParameters} onClick={() => void saveParameters()}
            className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-40">
            {savingParameters ? '保存中…' : '保存设置'}
          </button>
        </>} status={<>
        <div className="fish-capture-settings__status">
          {saveError && <p role="alert" className="text-destructive">{saveError}</p>}
          {!savingParameters && !saveError && savedNotice?.owner === owner && <p role="status" className="font-medium text-emerald-600 dark:text-emerald-400" data-testid="fish-save-success">{savedNotice.text}</p>}
          {!savingParameters && pendingAlgorithmOwner === owner && <p role="status">上次提交的算法尚未确认，可再次保存当前卡片。{userId&&'确认前自动捕捞仍按账号里上次保存的设置运行；正在后台自动重试保存。'}</p>}
        </div>
        {(error||multiple.error&&!(p.onRecombine&&multiple.error==='请启用至少一个算法')) && <p role="alert" className="text-destructive">{error||multiple.error}</p>}
        </>}>
      <header className="fish-capture-settings__header">
        <div role="group" aria-label="递进捕捞设置通道" className="fish-channel-tabs flex">
          {captureChannels.map(({ id, name, owner: role }) => (
            <button key={id} type="button" title={role} aria-pressed={channel === id} aria-controls={`fish-capture-${id}`}
              onClick={() => setChannel(id)}
              className="fish-capture-settings__channel border-b-2 border-transparent px-2 py-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-primary">
              {name}
            </button>
          ))}
        </div>
      </header>
      <div className="fish-capture-settings__body">
      {p.quality?.automaticScreening?.deviceStatus && <p role="status">{p.quality.automaticScreening.deviceStatus}</p>}
      {/* 三个页签共用一次保存，切换时保留输入草稿和黑名单编辑器。 */}
      <div id="fish-capture-compass" hidden={channel !== 'compass'}>
        <section className="fish-capture-settings__surface space-y-2" data-testid="fish-algorithm-section">
        <div className="flex min-w-0 items-center gap-2"><button type="button" aria-expanded={open.algorithms} aria-controls="fish-algorithms-content" onClick={()=>setOpen({algorithms:!open.algorithms})} className={fishSubHeading}><ListChecks aria-hidden className="h-3 w-3 text-muted-foreground"/><span>算法</span><ChevronDown aria-hidden className={`h-3 w-3 text-muted-foreground/70 transition-transform ${open.algorithms?'rotate-180':''}`}/></button>
        {!open.algorithms&&<span className="min-w-0 truncate text-[10.5px] text-muted-foreground" title={ruleText}>{enabledCardNumbers.length} 个启用{enabledCardNumbers.length>1?` · ${isFishRoleSet(combination)?`${combination.roles.length} 个嗅探角色 · ${combination.roleJoin==='and'?'交集':'并集'}`:fishCombinationName(combination)}`:''}</span>}</div>
        <div id="fish-algorithms-content" hidden={!open.algorithms} className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <label className="flex items-center gap-1.5 font-medium">
            同币连续捕捞间隔
            <input type="number" inputMode="decimal" min={0} max={MAX_CONTINUITY_GAP_HOURS} step="any"
              aria-label="同币连续捕捞间隔（小时）" aria-describedby="fish-continuity-help" aria-invalid={gapInvalid}
              disabled={running} value={gapText} onChange={e=>{
                editFields({continuityGap:e.currentTarget.value});
                setSavedNotice(null);
              }} className="h-7 w-24 rounded-md border bg-background px-2 text-right tabular-nums disabled:opacity-60"/>
            小时
          </label>
          <span id="fish-continuity-help" className={gapInvalid ? 'text-destructive' : 'text-muted-foreground'}>
            {gapInvalid ? `请输入 0 至 ${MAX_CONTINUITY_GAP_HOURS} 小时` :
              '同币每次命中按本轮扫描时间重新计时，未命中不续时。间隔不超过设定值只留首次，所有角色共用。'}
          </span>
          {!gapInvalid && gapHours !== (savedGap ?? DEFAULT_CONTINUITY_GAP_HOURS) &&
            <span className="text-muted-foreground">保存后用于自动捕捞和新批次</span>}
        </div>
        <div className="min-w-0 overflow-hidden rounded-lg border border-border/60" data-testid="fish-algorithms">
        {roles.length>1 && <div role="radiogroup" aria-label="角色之间" className="flex flex-wrap items-center gap-3 border-b border-border/50 px-3 py-1.5 text-[11px]">
          <span className="font-medium">角色之间</span>
          {(['and','or'] as const).map(join=><label key={join} className="inline-flex cursor-pointer items-center gap-1.5">
            <input type="radio" name={joinGroup} value={join} checked={roleJoin===join}
              disabled={running&&!(scanning&&p.onLiveCombination)} className="m-0 h-3 w-3 accent-primary"
              onChange={()=>{setRoleJoin(join);if(scanning)p.onLiveCombination?.(sniffRoleCombination(currentCards,roles,join));}}/>
            {join==='and'?'交集':'并集'}
          </label>)}
          <span className="text-muted-foreground">{roleJoin==='and'?'全部命中，取最晚时间':'任一命中，取最早时间'} · 仅计已启用算法的角色</span>
        </div>}
        <div className="divide-y divide-border/50">
        {(()=>{const nodes=[
        <FishAlgorithmCard key="primary-card" order={orderControls(firstCard)} binding={<FishCardRoleSelect card={firstCard} roles={roles} locked={running} onMove={setFirstRole}/>} card={firstCard} defs={defs} index={1} locked={running} canDelete={extraCards.length>0} onRecalculate={()=>void calculateSuggestion('manual')} recalculateDisabled={running||!p.onSuggest||!suggestionCompiled||!!suggestionCompiled.unavailable} recalculating={suggestionProgress?.status==='running'&&suggestionRun.current?.target==='first'} footer={<>
        {suggestion&&<span className="text-[10px] text-muted-foreground" data-testid="fish-suggestion" title={fishSuggestionTitle(suggestion)}>{suggestion.samples.p25===null?'信号库暂无有效建议':`信号库建议 ${Number(suggestion.samples.p25.toPrecision(6))} ~ ${Number(suggestion.samples.p75!.toPrecision(6))}`}（{suggestion.samples.n} / {suggestionStale?suggestion.samples.attempted:library.length} 条）{suggestionStale?(autoSuggesting?' · 更新中':' · 已过期'):''}</span>}
        {!suggestion&&suggestionProgress?.status==='running'&&suggestionRun.current?.target==='first'&&suggestionProgress&&<span className="text-[10px] text-muted-foreground/70" data-testid="fish-suggestion-auto">信号库建议计算中 {suggestionProgress.done} / {suggestionProgress.total||library.length}</span>}
        </>}
        onChange={next=>{setFirstEnabled(next.enabled);if(!next.pref.crossing&&!next.pref.originCrossing&&!pref.crossing&&!pref.originCrossing&&next.frozen===firstFrozen&&next.featureId===selected&&next.pref.direction!==pref.direction&&!fishRangeFields(next.pref.threshold)&&!fishRangeFields(pref.threshold)){changeDirection(next.pref.direction);return;}setSelected(next.featureId);setFirstFrozen(next.frozen);setPref(cleanPreference(next.pref));if(!next.frozen&&!next.pref.crossing&&!next.pref.originCrossing)saveFishPreference(next.featureId,cleanPreference(next.pref));setError('');p.onInputsChange({...p.inputs,threshold:next.pref.threshold});}}
        onDelete={()=>replaceCards(extraCards)}/>,
        ...extraCards.map((card,i)=><FishAlgorithmCard key={card.id} order={orderControls(card)} binding={<FishCardRoleSelect card={card} roles={roles} locked={running} onMove={role=>setExtraCards(cs=>cs.map(c=>c.id===card.id?{...c,role}:c))}/>} card={card} defs={defs} index={i+2} locked={running} onRecalculate={()=>{const target=extraSuggest[i];if(target)void calculateSuggestion('manual',{id:target.id,plan:target.plan});}} recalculateDisabled={running||!p.onSuggest||!extraSuggest[i]} recalculating={suggestionProgress?.status==='running'&&suggestionRun.current?.target===card.id} suggestion={extraSuggest[i]?.cached??null} queued={!!extraSuggest[i]?.queued} librarySize={library.length} computing={suggestionProgress?.status==='running'&&suggestionRun.current?.target===card.id&&suggestionProgress?`${suggestionProgress.done} / ${suggestionProgress.total||library.length}`:''} onChange={next=>setExtraCards(cs=>cs.map(c=>c.id===next.id?next:c))} onDelete={()=>setExtraCards(cs=>cs.filter(c=>c.id!==card.id))}/>)];
        return roles.map((role,k)=>{const idx=currentCards.flatMap((c,i)=>sniffRoleOf(c,roles)===role.id?[i]:[]);
          return <div key={role.id} className="divide-y divide-border/50" data-testid={`fish-sniff-role-${k+1}`}>
            <FishSniffRoleHeader role={role} cards={idx.map(i=>currentCards[i])} roleCount={roles.length} locked={running} scanning={scanning} modeLocked={running&&!(scanning&&p.onLiveCombination)} razor={razorEditor}
              onAdd={()=>addAlgorithm(role.id)} addBlocked={addBlocked}
              onChange={next=>editRole(next)} onDelete={()=>deleteRole(role.id)}/>
            {idx.map(i=>nodes[i])}
            <FishRatioRank role={role} locked={running}
              full={roles.reduce((n,r)=>n+(r.evidence?.cards.length??0),0)>=FISH_MAX_ALGORITHMS}
              onAdd={next=>{setSavedNotice(null);setSaveError('');editRole(next);setChannel('evidence');}}/>
          </div>;});})()}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/50 bg-muted/20 px-2 py-1.5">
        <button type="button" aria-label="+ 算法" title={addBlocked ?? (roles.length>1 ? `在${roles[roles.length-1].name}末尾增加算法` : `添加一个算法（最多 ${FISH_MAX_ALGORITHMS} 个）`)} className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40" disabled={!!addBlocked} onClick={()=>addAlgorithm(roles[roles.length-1].id)}><Plus aria-hidden className="h-3 w-3"/>算法</button>
        <button type="button" aria-label="+ 嗅探角色" title={`新建一个嗅探角色（最多 ${FISH_MAX_SNIFF_ROLES} 个）；默认并集，可切换交集`} className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40" disabled={running||roles.length>=FISH_MAX_SNIFF_ROLES} onClick={()=>setRoles([...roles,newSniffRole(roles)])}><Plus aria-hidden className="h-3 w-3"/>嗅探角色</button>
        <Popover><PopoverTrigger asChild><button type="button" aria-label="组合说明" title="组合说明" className={fishInfoTrigger}><CircleHelp aria-hidden strokeWidth={1.4} className="h-3 w-3"/></button></PopoverTrigger><PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] space-y-2 p-3 text-[11px] leading-relaxed" aria-label="组合说明"><p className="font-medium">{isFishRoleSet(combination)?(combination.roleJoin==='and'?'角色交集：启用了算法的角色都命中才留下，信号时间取最后一个角色成立的时刻。':'角色并集：任一角色命中即留下，取最早命中时间。')+'同一个币只算 1 条，连续捕捞间隔跨角色共用':combination==='or'?'并集：任一算法命中即留下':combination==='all'?'先后补齐：各算法此刻都满足，且补齐在回看内新成立就留下；信号时间取最后补齐的那一刻':'交集：每个算法都命中才留下'}</p>{isFishRoleSet(combination)&&combination.roles.some(r=>r.mode==='ordered')&&<p>按指定顺序先后补齐时，从上到下触发，允许同一根 K 线补齐。任一步失效，从这一步起重新触发。信号时间取最后一步。</p>}<p className="break-words text-muted-foreground" data-testid="fish-rule">{ruleText}</p></PopoverContent></Popover>
        </div>
        </div>
        {staleRound&&!running&&<p className="text-[10.5px] text-muted-foreground" data-testid="fish-stale-round">{staleText}</p>}
        </div>
        </section>
      </div>
      <section id="fish-capture-evidence" hidden={channel !== 'evidence'} aria-label="趋势证据+" className="fish-capture-settings__surface">
        <FishTrendEvidence roles={roles} defs={defs} locked={running}
          onChange={role=>{if(!running){setSavedNotice(null);setSaveError('');editRole(role);}}}/>
      </section>
      <section id="fish-capture-razor" hidden={channel !== 'razor'} aria-label="指标排除"
        className="fish-capture-settings__surface fish-razor">
        <FishRazorPlans roles={roles} key={draftScope} cards={currentCards} editor={razorEditor} legacy={exclusionState.pending?undefined:legacyRazors}/>
      </section>
      <details hidden={channel !== 'razor'} className="fish-capture-settings__surface group/other">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="h-3 w-3 text-muted-foreground group-open/other:rotate-90"/>
          全局过滤
        </summary>
        <section className="fish-razor" hidden={channel !== 'razor'} aria-label="全局过滤设置">
          <h3>买前检查</h3>
          <CapturePreEntryChecks value={flowDraft}/>
          <FishCaptureSettingsSection title="首仓过滤" hint={'买前检查设置 · ' + flowHint + (fields.flow ? ' · 未保存' : '')}>
            <CaptureFlowFields checksVisible value={flowDraft} onChange={flow=>editFields({flow})} locked={running || savingParameters}/>
          </FishCaptureSettingsSection>
          <h3>指标排除</h3>
          <FishCaptureSettingsSection title="成交额门槛" hint={turnoverHint + (fields.turnover ? ' · 未保存' : '')}>
            <fieldset disabled={running} aria-label="成交额门槛（USDT）" className="fish-razor-turnover min-w-0">
              <FishTurnoverSettingsFields value={turnoverDraft} showUnit onChange={turnover => editFields({turnover})}/>
            </fieldset>
          </FishCaptureSettingsSection>
          <FishCaptureSettingsSection title="向下插针" hint={wickHint + (fields.wick ? ' · 未保存' : '')}>
            <FishWickSettings draft={wickDraft} locked={running} onChange={wick => editFields({wick})}/>
          </FishCaptureSettingsSection>
          <FishCaptureBlacklist key={owner} draftRef={blacklistDraft} editorRef={blacklistEditor} userId={userId} locked={running}/>
          <FishCaptureExclusions key={draftScope} state={exclusionState} draft={draftExclusions} locked={savingParameters}
            onDraft={exclusions => editFields({exclusions, fromPreset:!!exclusionState.defaults})}/>
        </section>
      </details>
      <section id="fish-capture-other" hidden={channel !== 'other'} aria-label="其他" className="fish-capture-settings__surface">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <fieldset className="min-w-0 rounded-md border border-border/60 px-3 pb-3">
              <legend className="px-1 font-medium">来源市场</legend>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
                {AUDITED_EXCHANGES.map(exchange => <label key={exchange} className="flex items-center gap-1.5">
                  <FishCheck disabled={running} checked={exchanges.includes(exchange)} onChange={event => p.onSelectionChange({
                    ...p.selection, exchanges: AUDITED_EXCHANGES.filter(id => id === exchange ? event.target.checked : exchanges.includes(id)),
                  })}/>
                  {EXCHANGE_NAMES[exchange]}
                </label>)}
                <label className="flex items-center gap-1.5">
                  <FishCheck disabled={running} checked={includeUsStocks} onChange={event => p.onSelectionChange({ ...p.selection, includeUsStocks: event.target.checked })}/>美股
                </label>
                <label className="flex items-center gap-1.5">
                  <FishCheck disabled={running} checked={includeDuplicates} onChange={event => p.onSelectionChange({ ...p.selection, includeDuplicates: event.target.checked })}/>含重复币
                </label>
              </div>
            </fieldset>
            <fieldset className="min-w-0 rounded-md border border-border/60 px-3 pb-3">
              <legend className="px-1 font-medium">模式与频率</legend>
              <div className="flex flex-wrap items-center gap-2">
                {auto && <>
                <div role="radiogroup" aria-label="捕捞模式" className="inline-flex h-7 shrink-0 items-center rounded-md bg-muted/70 p-0.5">
                  {(['manual', 'auto'] as const).map(mode => <button key={mode} type="button" role="radio" aria-checked={auto.mode === mode}
                    onClick={() => saveSchedule(mode, auto.hours)}
                    className={`h-6 rounded px-2.5 transition-colors ${auto.mode === mode ? 'bg-background font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
                    {mode === 'manual' ? '手动' : '自动'}
                  </button>)}
                </div>
                {auto.mode === 'auto' && <span className="relative shrink-0">
                  <label className="inline-flex h-7 items-center gap-1 rounded-md bg-muted/50 px-2">每
                    <input aria-label="自动捕捞间隔" type="number" min="0.5" max="3840" step="any"
                      className="w-16 bg-transparent text-center tabular-nums" value={intervalDraft ?? fishIntervalMinutes(auto.hours)}
                      onChange={event => setIntervalDraft(event.target.value)}
                      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                      onBlur={() => {
                        if (intervalDraft === null) return;
                        try { saveSchedule(auto.mode, parseFishIntervalMinutes(intervalDraft)); setIntervalDraft(null); }
                        catch (cause) { setError(cause instanceof Error ? cause.message : '扫描间隔无效'); }
                      }}/>分钟</label>
                </span>}
                </>}
                <div className="fish-lookback inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-muted/50 px-2 text-muted-foreground" title="只收录起点在所选时长内、截止时仍满足条件的信号。自动捕捞默认随频率；手动修改后按回车或离开输入框保存。">最近
                  <input aria-label={units === 60 ? '扫描覆盖时间（分钟）' : '扫描覆盖时间（小时）'} type="number" min="0" max={8784 * units} step="any"
                    value={lookbackDraft?.value ?? String(lookbackHours * units)}
                    onChange={event => setLookbackDraft({ value: event.target.value, units })}
                    onBlur={applyLookback} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                    className="h-6 w-12 rounded bg-transparent px-1 text-center font-mono tabular-nums text-foreground outline-none focus:bg-background disabled:opacity-40"/>
                  <select aria-label="扫描覆盖时间单位" className="rounded bg-transparent text-muted-foreground hover:text-foreground" value={units}
                    onChange={event => setPreferredUnits(Number(event.target.value))}>
                    <option value={60}>分钟</option><option value={1}>小时</option>
                  </select>
                </div>
                {auto && <>
                {auto.mode === 'auto' && auto.hours <= 5/60 && <span className="text-[10.5px] text-muted-foreground">按已收盘 K 线捕捞，忙时顺延</span>}
                {lookback.followsInterval
                  ? <span className="text-[10.5px] text-muted-foreground">自动捕捞覆盖时间随频率</span>
                  : <button type="button" onClick={() => void updateLookback(FISH_DEFAULT_LOOKBACK_HOURS, true)}
                      className="rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40">覆盖时间跟随频率</button>}
                </>}
              </div>
            </fieldset>
          </div>
          {p.notify && <FishCaptureSettingsSection title="邮件提醒">
            <div className="pt-2"><FishNotifySettings notify={p.notify} algorithms={emailAlgorithms}/></div>
          </FishCaptureSettingsSection>}
        </div>
      </section>
      </div>
      </FishCaptureTemplates>
      </fieldset>
    </section>
        </FishConditionSettings>
      </FishConditionDialogContent>}
    </Dialog>
    {!!x?.exclusionDetails?.length && <details className="px-3 text-[11px]">
      <summary className="cursor-pointer">命中后排除 {x.exclusionDetails.length} 个标的</summary>
      <ul className="max-h-48 overflow-auto">{x.exclusionDetails.map(row =>
        <li key={row.exchange + row.symbol + row.reason}>{EXCHANGE_NAMES[row.exchange]} · {row.symbol} · {row.reason}</li>)}</ul>
    </details>}
    {(error||multiple.error&&!(p.onRecombine&&multiple.error==='请启用至少一个算法')) && <p role="alert" className="text-[11px] text-destructive">{error||multiple.error}</p>}
    {x?.error && <p className="text-[11px] text-destructive">{x.error}</p>}
    {p.auto?.error && <p className="text-[11px] text-destructive/80" data-testid="fish-auto-error">{p.auto.error}</p>}
    {x?.notice && <p className="break-words text-[10.5px] text-muted-foreground" data-testid="fish-notice">{x.notice}</p>}
        {x && <div className="fish-run-summary">
          <p role="status" aria-live="polite" className="fish-run-status" data-state={x.status} data-testid="fish-status" title={[
            ...(x.lookbackHours !== undefined ? [`本轮覆盖过去 ${coverageText(x.lookbackHours)}${x.counts.outside ? `，${x.counts.outside} 个起点超出范围` : ''}`] : []),
            ...(lookbackHours !== x.lookbackHours ? [`覆盖时间改为过去 ${coverageText(lookbackHours)}，下一轮生效`] : []),
            ...(x.algorithmHits?.map((n, i) => `算法 ${enabledCardNumbers[i] ?? i+1} 命中 ${n}`) ?? []),
          ].join('\n') || undefined}>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`h-1.5 w-1.5 rounded-full ${scanning?'animate-pulse bg-primary':x.status==='complete'?'bg-primary/60':x.status==='aborted'?'bg-destructive':'bg-muted-foreground/50'}`}/>{scanning && x.cooldownUntil && x.cooldownUntil > Date.now() ? `币安限频 · ${formatUTC8(x.cooldownUntil).slice(11,19)} 后继续本轮` : STATUS[x.status]}</span>
            <span aria-hidden className="text-muted-foreground/40">·</span>
            <span className="text-muted-foreground">命中 <span className="font-mono font-semibold tabular-nums text-primary">{x.counts.hit}</span></span>
            <span aria-hidden className="text-muted-foreground/40">·</span>
            <span className="font-mono tabular-nums text-muted-foreground">{x.done} / {x.total}</span>
          </p>
          {!!(x.wickSkipped || x.thin) && <FishWickDetails progress={x} onJump={p.onJumpQuality} jumpingSignalId={p.jumpingSignalId}/>}
          {scanWindow && <details className="fish-run-details">
            <summary>本轮详情<ChevronDown aria-hidden className="size-3"/></summary>
            <div className="fish-run-times">
              <p className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-1 font-mono tabular-nums"
                data-testid="fish-scan-window" title={`${scanWindow.start} ～ ${scanWindow.end}（UTC+8）`}>
                <span>{scanWindow.start}</span><span>{' ～ '}</span>
                <span>{scanWindow.start.slice(0,10) === scanWindow.end.slice(0,10) ? scanWindow.end.slice(11) : scanWindow.end}</span>
              </p>
              {x.continuity && <span className="tabular-nums" title={x.continuity.renewed.map(key=>key.split('|').at(-1)).join('、') || undefined}>
                本轮扫描 {formatUTC8(x.continuity.scanAt).slice(11,19)} · 续时 {x.continuity.renewed.length} 个
              </span>}
              {x.elapsedMs != null && <span>耗时 {(x.elapsedMs/1000).toFixed(1)} 秒</span>}
            </div>
          </details>}
          {!scanWindow && x.elapsedMs != null && <span>耗时 {(x.elapsedMs/1000).toFixed(1)} 秒</span>}
        </div>}
      <FishLibrary key={owner+'new'} rememberViewKey={owner+'new'} level="sub" title="新鱼" testId="fish-new" signals={visibleFresh} defaultOpen={FISH_PANEL_DEFAULTS.secondary && visibleFresh.length > 0} info={<p>最近一次捕捞捕到、尚未进入「筛选鱼」的鱼。进入筛选鱼后从这里移出；下次开始捕捞时，原始捕捞记录归入鱼舱。</p>} emptyText={scanning ? '捕捞中，捕到的会出现在这里。' : '还没有新鱼。'}
        tradedDayIndex={p.tradedDayIndex} campaignDayIndex={p.campaignDayIndex} jumpingSignalId={p.jumpingSignalId} onJump={p.onJump} onDelete={p.onDelete} onRate={p.onRate} />
      </div>
    </section>
    {p.quality?.preEntry && <ModuleErrorBoundary key={p.quality.account} label="消化吸收" backgroundTasks>
      <section id="fish-processing" className="fish-stage fish-processing" aria-label="消化吸收区域">
        <FishInstantTrading state={p.quality} capturing={scanning}>
          <FishScreened state={p.quality} library={p.quality.preEntry.library} ratings={p.quality.study.sourceRatings}
            onJump={jumpQuality} canJump={canJumpQuality} onRate={p.onRateQuality}
            jumpingSignalId={p.qualityJumpPending ? p.jumpingSignalId : null}
            tradedDayIndex={p.tradedDayIndex} campaignDayIndex={p.campaignDayIndex}/>
        </FishInstantTrading>
      </section>
    </ModuleErrorBoundary>}
    </div>
    </section>
    <section className="fish-secondary fish-cabin" aria-label="鱼舱模块" data-testid="fish-cabin">
    <FishLibrary key={owner+'old'} rememberViewKey={owner+'old'} title="鱼舱" testId="fish-old" signals={old} defaultOpen={open.cabin}
      headerAction={<FishCabinTransfer records={old} onImport={p.onImportCabin} onExport={()=>{try{downloadFishCabin(old);toast.success(`已导出 ${groupFishCabin(old.filter(signal => !signal.freshCatch)).length} 条鱼舱记录`);}catch(error){toast.error(error instanceof Error?error.message:'导出失败');}}}/>}
      info={<><p><a href="/guide#fish-cabin" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">阅读完整说明 · 3.3.3 鱼舱</a></p><p>每次开始捕捞时，上一轮的新鱼归入鱼舱；不手动删除就一直保留。</p><p className="text-muted-foreground">标题右侧「⋯」里的「导出 Excel」下载全部鱼舱记录。「完整下载 JSON」保留可重新导入的原始记录。</p></>} emptyText="鱼舱还是空的。"
      tradedDayIndex={p.tradedDayIndex} campaignDayIndex={p.campaignDayIndex} jumpingSignalId={p.jumpingSignalId} onJump={p.onJump} onDelete={p.onDelete} onRate={p.onRate} />
    </section>
    {p.quality && <ModuleErrorBoundary label="鱼质量" backgroundTasks><FishLibraryDataManager key={p.quality.account} account={p.quality.account} study={p.quality.study} ready={p.quality.ready}><FishQuality state={p.quality} mining={p.mining} tradedDayIndex={p.tradedDayIndex} campaignDayIndex={p.campaignDayIndex} onRate={p.onRateQuality} onJump={jumpQuality} canJump={canJumpQuality} jumpingSignalId={p.qualityJumpPending ? p.jumpingSignalId : null}/></FishLibraryDataManager></ModuleErrorBoundary>}
  </section>;
}
