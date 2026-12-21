import type {QualityVetoStageActivation} from '@/lib/fish/qualityVetoStages';
import type {QualitySellStageActivation} from '@/lib/fish/qualitySellStages';
import type {QualityExitCause,QualityHoldingVeto} from '@/lib/fish/qualityVeto';
import type { QualityAdditionRule, QualityAdditionFill } from '@/lib/fish/qualityAddition';
/**
 * 错题集（Trade Journal）相关类型定义
 * 字段命名与数据库列名保持一致（snake_case），与 supabase/types.ts 风格统一。
 */

import type { SettlementMode } from './trading';

export const ERROR_CATEGORY_CODES = [
  "entry_reason",
  "hedge_stop",
  "exit_reason",
  "mental_state",
  "no_entry_missed",
  "checklist_violation",
] as const;

export type ErrorCategoryCode = (typeof ERROR_CATEGORY_CODES)[number];

export const MENTAL_STATE_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: "极差",
  2: "较差",
  3: "中性",
  4: "良好",
  5: "极佳",
};

export type TradeDirection = "long" | "short" | "no_entry";
export type TradeOutcome = "win" | "loss" | "breakeven" | "no_entry";
export type TaggedPhase = "pre" | "post";
export type PositionMode = "cross" | "isolated";
export type OrderKind = "main" | "hedge";
/** Batch 25: three kinds of hedge — filter (chaos), trailing (lock profit), ratio (partial). */
export type HedgeType = "filter" | "trailing" | "ratio";
/** Where the hedge boundary sits relative to the opportunity=risk crossover. */
export type HedgeBoundaryStance = "early" | "at_crossover" | "late";
/** How the hedge order was placed: a pre-set limit (discipline) vs chasing at market (often panic). */
export type HedgeOrderMethod = "limit_preset" | "market_chase";
/** Post-close verdict feeding the hedge calibration curve. */
export type HedgeWorthIt = "yes" | "partial" | "no";
export type OddsStructure =
  | "r1_easy"
  | "r2_supported"
  | "r3_open"
  | "odds_insufficient"
  | "target_unclear"
  /** @deprecated legacy three-state odds structure */
  | "against_crowd_unreleased"
  /** @deprecated legacy three-state odds structure */
  | "neutral_choppy"
  /** @deprecated legacy three-state odds structure */
  | "with_crowd_released";
/**
 * Edge / 源头：这笔交易靠什么赚钱。只识别市场机制，不判断是否值得下注。
 * 在快照时标注（属于 thesis 的一部分，避免事后归因），用于复盘「盈亏同源」分析。
 */
export type EdgeSource =
  | 'trend_follow'     // 顺势延续：趋势已经成立，靠惯性继续释放空间
  | 'breakout'         // 突破扩张：关键结构被打开，靠波动率扩张赚钱
  | 'mean_reversion'   // 均值回归：偏离过度，靠价格回到合理区间赚钱
  | 'squeeze_release'  // 挤压释放：多空一方过度拥挤，靠被迫平仓推动行情
  | 'no_clear_edge'    // 无明确 edge：看不出来源，只是想交易
  /** @deprecated legacy edge source */
  | 'against_crowd'
  /** @deprecated legacy edge source */
  | 'structure_level'
  /** @deprecated legacy edge source */
  | 'event_catalyst';
/**
 * 小机会仓位的隐性成本记账：持有小机会仓位是「一等负向状态」，比空仓更差，
 * 因为它损耗的是行动力本身。只对被标记为小机会仓位的单子在复盘时追问。
 */
export type SmallPositionDrag =
  | 'none'          // 无明显拖累：是干净的小仓，没影响别的
  | 'attention_only'// 占用了注意力 / 心力，但没错过大机会
  | 'missed_bigger' // 钝化了敏感度，做小 / 错过了真正更大的机会
  | 'chain_reaction';// 引发后续乱做（无聊 → 乱做 → 复仇等连锁负向）
/**
 * 情境 × 处理 记账（取代旧「小机会仓位记账」）：一手的本质不一定是小机会——
 * 它可能是小机会 / 大机会 / 大危机，每种都有「处理得当 / 处理不得当」之分。
 * 复用 post_small_position_drag 文本列存储；旧值（none/attention_only/…）按小机会一档向后兼容。
 */
export type SituationKind = 'small' | 'big_opp' | 'crisis';
export type SituationHandling =
  | 'small_clean'     // 小机会·干净处理：识别为小机会，干净小仓 / 正确弃单，没被拖累
  | 'small_dragged'   // 小机会·被它拖累：占心力 / 钝化错过更大 / 引发连锁乱做
  | 'big_opp_seized'  // 大机会·把握住了：上对仓位、吃够了
  | 'big_opp_missed'  // 大机会·没把握住：做小 / 踏空 / 过早跑，把大做成小
  | 'crisis_avoided'  // 大危机·避开了：回避或对冲住，无限风险换可控摩擦
  | 'crisis_hit';     // 大危机·没避开：没回避 / 没对冲，被打穿
/**
 * 踏空高盈亏比结构 / 该重没重：与「小机会仓位」对称的一等负向状态。
 * 小机会仓位 = 薄结构上浪费行动力；这里 = 厚结构出现时没上、上轻、或错过后补票。
 */
export type MissedHighOddsState =
  | 'none'        // 没有明显踏空，执行与结构厚度匹配
  | 'missed'      // 该做没做，厚结构被空仓踏空
  | 'under_sized' // 该重没重，仓位暴露明显低于结构质量
  | 'late_chase'; // 错过后补票，用差位置追回心理损失
/** 快照里的“便宜机会”判断：便宜 = 用小成本拿到不对称暴露，不便宜/说不清都进入小机会仓位警惕。 */
export type CheapOpportunityAnswer = 'cheap' | 'not_cheap' | 'unclear';
/**
 * 市场结构 regime（快照第 0 步）：先判断现在是什么市场，再决定能不能用某种打法。
 * 追涨在单边里是对的、在震荡里是致命的；同一个动作换个结构就改变性质。
 */
export type MarketRegime =
  | 'trending'    // 单边趋势：方向明确、惯性强 —— 顺势 / 突破有效，逆势接刀危险
  | 'ranging'     // 震荡市：区间来回、无持续方向 —— 均值回归有效，追涨杀跌致命
  | 'transition'; // 转换中：结构正在切换（突破临界 / 挤压释放）—— 方向尚未定型
/**
 * 入场阶段：你在这段行情的哪个位置入场。越靠末端，剩余空间越薄、止损越尴尬。
 */
export type EntryStage =
  | 'early'   // 起步段：刚启动 / 刚突破，空间最厚、容错最大
  | 'middle'  // 中段：方向已确认、已释放一部分空间
  | 'late';   // 末端：情绪高潮 / 已释放很远，追价容错最小
/**
 * 止损质量：止损放在结构失效位是保护，放在噪音里（拍脑袋百分比）是送钱。
 */
export type StopQuality =
  | 'structural'  // 结构失效位：跌破它，这一单的论点就错了 —— 保护
  | 'arbitrary';  // 按百分比 / 资金量拍的：与结构无关 —— 噪音里送钱
export type JournalSource = 'live' | 'retroactive_from_record';
/** Training-set vs holdout-set discipline (anti-overfitting). */
export type DatasetSplit = 'in_sample' | 'out_of_sample';
export type DecisionQuality = 'good' | 'mixed' | 'bad';
/** 平仓评价中的四种离场位置 / 性质。 */
export type PostExitNature =
  | 'take_profit_before_t'
  | 'deterioration_falsification_exit'
  | 'stop_above_k'
  | 'stop_at_k';
export type EntryPayoffEstimateGrade = 'rr_1_2' | 'rr_2_5' | 'rr_gt_5';
export type EntryWinRateEstimateGrade = 'wr_lt_50' | 'wr_50_80' | 'wr_gt_80';
export type RuleCategory = 'hard' | 'core' | 'watch' | 'retired';
export type PrincipleEvolutionLevel = 0 | 1 | 2 | 3 | 4 | 5;
/** @deprecated 旧版路径复盘：开仓第一段是否立刻站到你这边。 */
export type PostPathFirstMove = 'immediate_profit' | 'immediate_drawdown' | 'unclear';
/** @deprecated 旧版路径复盘：持仓途中是否经历有效浮亏。 */
export type PostPathDrawdown = 'none_or_shallow' | 'meaningful' | 'over_stop' | 'unclear';
/** @deprecated 旧版路径复盘：赢单是不是靠扛出来的。 */
export type PostPathWinQuality = 'clean_win' | 'dragged_win' | 'not_win' | 'unclear';
/** 平仓后路径：本笔按哪种出场/推进路径复盘。 */
export type PostPathMode = 'roll_position' | 'mirror_take_profit_1r';
/** 平仓后交易主动权评分：1 被动，4 完全主动。 */
export type PostTradeAgencyScore = 1 | 2 | 3 | 4;
export type PainTag =
  // 正向情绪 · 帮助执行规则（可放行，但不能替代规则）
  | 'calm'
  | 'focused'
  | 'patient'
  // 中性情绪 · 本身不坏，但必须校准
  | 'fear_of_loss'
  | 'fear_giveback'
  | 'hesitation'
  | 'unease'
  | 'confusion'
  | 'regret'
  | 'odds_excitement'
  | 'fatigue'
  | 'distracted'
  // 负向情绪 · 默认黄灯或红灯
  | 'fomo'
  | 'revenge'
  | 'prove_self'
  | 'impatience'
  | 'boredom'
  | 'anxiety'
  | 'greed'
  | 'overconfidence'
  | 'optimism'
  | 'jackpot_fantasy'
  | 'unwilling'
  | 'sunk_cost'
  | 'deprivation'
  | 'wishful'
  | 'denial'
  | 'stubborn_hold'
  | 'confirmation'
  | 'narrative'
  | 'anchoring'
  | 'envy'
  | 'anger'
  | 'panic'
  | 'despair'
  | 'frustration'
  | 'self_pity'
  | 'shame'
  | 'numbness'
  | 'stress_overload'
  | 'infatuation'
  | 'aversion'
  | 'false_safety'
  | 'false_control'
  | 'rationalization'
  | 'obsessive_focus';

/** 三类情绪：正向助执行 / 负向易破坏 / 中性需校准。 */
export type EmotionValence = 'positive' | 'neutral' | 'negative';

export interface EmotionTagMeta {
  label: string;
  valence: EmotionValence;
  /** 核心含义：这个情绪本身是什么。 */
  coreMeaning: string;
  /** 可能导致的行为倾向：它会把你推向哪些破坏纪律的动作。 */
  behaviorTendency: string;
}

/** 情绪类别元数据，驱动快照表单按"对交易纪律的影响"分组渲染。 */
export interface EmotionCategoryMeta {
  valence: EmotionValence;
  title: string;
  /** 该类情绪对"执行规则"的整体作用。 */
  ruleImpact: string;
  /** 系统提示语：下单前对该类情绪的处置原则（放行 / 校准 / 黄灯红灯）。 */
  systemPrompt: string;
  /** 分类强调色，严格走品牌色。 */
  accent: string;
}

export const EMOTION_CATEGORIES: EmotionCategoryMeta[] = [
  { valence: 'positive', title: '正向情绪', ruleImpact: '帮助执行规则', systemPrompt: '可放行，但不能替代规则', accent: '#0ECB81' },
  { valence: 'neutral', title: '中性情绪', ruleImpact: '本身不一定坏，但需要被校准，否则会滑向失控', systemPrompt: '本身不坏，但必须校准', accent: '#F0B90B' },
  { valence: 'negative', title: '负向情绪', ruleImpact: '容易破坏规则', systemPrompt: '默认黄灯或红灯', accent: '#F6465D' },
];
export type FiveStepWeakPoint = 'goal' | 'problem' | 'diagnosis' | 'design' | 'execution';
export type InterventionType = 'principle' | 'rule' | 'sop' | 'awareness';

// ============ Batch 24: Munger layer ============
/** 'trade' = normal order (incl. the 未下单但全程观察 / legacy 该开没开 decision record); 'no_trade' = Munger "too hard" skip. */
export type JournalKind = 'trade' | 'no_trade';
/** Result of checking the entry-time falsification signal against what actually happened before close. */
export type ExitFalsificationStatus = 'triggered_reacted' | 'triggered_late' | 'not_triggered';

export const PRINCIPLE_EVOLUTION_LEVEL_LABELS: Record<PrincipleEvolutionLevel, string> = {
  0: '直觉',
  1: '表述',
  2: '模式确认',
  3: '规则化',
  4: '算法化',
  5: '已证伪/升级',
};

export const EMOTION_TAG_META: Record<PainTag, EmotionTagMeta> = {
  // ===== 正向情绪 · 帮助执行规则（可放行，但不能替代规则）=====
  calm: { label: '冷静', valence: 'positive', coreMeaning: '情绪稳定，能按计划交易', behaviorTendency: '无明显失控倾向' },
  focused: { label: '专注', valence: 'positive', coreMeaning: '注意力集中，只做计划内机会', behaviorTendency: '无明显失控倾向' },
  patient: { label: '耐心', valence: 'positive', coreMeaning: '能等待触发，不被噪音诱导', behaviorTendency: '无明显失控倾向' },

  // ===== 中性情绪 · 本身不坏，但必须校准 =====
  fear_of_loss: { label: '害怕亏损 / 恐惧', valence: 'neutral', coreMeaning: '对亏损或风险敏感，轻度是风控意识，过度会变成逃避', behaviorTendency: '提前止盈、频繁交易' },
  fear_giveback: { label: '害怕回吐利润', valence: 'neutral', coreMeaning: '一有浮盈就怕利润消失', behaviorTendency: '提前止盈' },
  hesitation: { label: '犹豫', valence: 'neutral', coreMeaning: '信号出现后迟迟不敢执行', behaviorTendency: '提前止盈、频繁交易' },
  unease: { label: '不安 / 怀疑', valence: 'neutral', coreMeaning: '直觉感到风险、不确定或信息不完整', behaviorTendency: '拒绝执行、频繁确认、错过机会' },
  confusion: { label: '困惑', valence: 'neutral', coreMeaning: '面对复杂行情时不知道如何解释', behaviorTendency: '过早下结论、频繁交易' },
  regret: { label: '后悔 / 懊悔', valence: 'neutral', coreMeaning: '对错过机会或错误操作产生补偿冲动', behaviorTendency: '追单、频繁交易、加仓' },
  odds_excitement: { label: '兴奋 / 赔率兴奋', valence: 'neutral', coreMeaning: '看到大机会、大波动或高赔率时情绪上升', behaviorTendency: '追单、加仓、取消止损' },
  fatigue: { label: '疲惫', valence: 'neutral', coreMeaning: '注意力和执行质量下降', behaviorTendency: '频繁交易、取消止损、拒绝更新判断' },
  distracted: { label: '分心', valence: 'neutral', coreMeaning: '注意力不完整，无法稳定监控交易', behaviorTendency: '取消止损、频繁交易' },

  // ===== 负向情绪 · 默认黄灯或红灯 =====
  fomo: { label: 'FOMO / 错失恐惧 / 踏空焦虑', valence: 'negative', coreMeaning: '害怕别人正在赚钱，而自己正在错过', behaviorTendency: '追单、频繁交易、加仓' },
  revenge: { label: '复仇交易', valence: 'negative', coreMeaning: '想把上一笔亏损立刻赚回来', behaviorTendency: '频繁交易、加仓、追单' },
  prove_self: { label: '证明自己', valence: 'negative', coreMeaning: '交易不是为了机会，而是为了证明判断没错', behaviorTendency: '扛单、加仓、拒绝更新判断' },
  impatience: { label: '急躁 / 冲动', valence: 'negative', coreMeaning: '等不了确认信号，想马上做点什么', behaviorTendency: '追单、频繁交易' },
  boredom: { label: '无聊交易', valence: 'negative', coreMeaning: '不是市场有机会，而是自己想找刺激', behaviorTendency: '频繁交易、追单' },
  anxiety: { label: '焦虑', valence: 'negative', coreMeaning: '面对不确定、账户波动或社交压力时持续不安', behaviorTendency: '频繁交易、追单、提前止盈' },
  greed: { label: '贪婪', valence: 'negative', coreMeaning: '已有收益后还想要更多，忽视风险边界', behaviorTendency: '加仓、拒绝更新判断、取消止损' },
  overconfidence: { label: '过度自信 / 自视过高 / 骄傲', valence: 'negative', coreMeaning: '高估自己的判断力、胜率和控制力', behaviorTendency: '加仓、追单、取消止损' },
  optimism: { label: '过度乐观', valence: 'negative', coreMeaning: '高估好结果，低估坏结果', behaviorTendency: '加仓、取消止损、低估尾部风险' },
  jackpot_fantasy: { label: '暴富幻想 / 狂热 / 躁狂', valence: 'negative', coreMeaning: '把一笔交易想象成人生翻身点', behaviorTendency: '加仓、扛单、取消止损' },
  unwilling: { label: '不甘心', valence: 'negative', coreMeaning: '亏损后觉得不能就这么走', behaviorTendency: '扛单、取消止损、拒绝更新判断' },
  sunk_cost: { label: '沉没成本痛', valence: 'negative', coreMeaning: '因为已经投入或已经亏损，所以舍不得退出', behaviorTendency: '扛单、加仓、拒绝更新判断' },
  deprivation: { label: '被剥夺感', valence: 'negative', coreMeaning: '感觉已有收益、差点到手的收益或机会被夺走', behaviorTendency: '复仇交易、追单、加仓' },
  wishful: { label: '侥幸 / 拖延观望', valence: 'negative', coreMeaning: '明知结构不对，但希望行情救回来', behaviorTendency: '扛单、取消止损、拒绝更新判断' },
  denial: { label: '心理否认', valence: 'negative', coreMeaning: '市场已经反馈错误，但大脑拒绝承认', behaviorTendency: '扛单、拒绝更新判断、取消止损' },
  stubborn_hold: { label: '死扛', valence: 'negative', coreMeaning: '不再基于策略，而是靠忍耐持仓', behaviorTendency: '扛单、取消止损、拒绝更新判断' },
  confirmation: { label: '确认偏误', valence: 'negative', coreMeaning: '只寻找支持自己仓位的信息', behaviorTendency: '拒绝更新判断、扛单' },
  narrative: { label: '叙事上头', valence: 'negative', coreMeaning: '被宏大故事带走，不看价格结构', behaviorTendency: '扛单、加仓、拒绝更新判断' },
  anchoring: { label: '锚定', valence: 'negative', coreMeaning: '被开仓价、前高、最高浮盈绑架', behaviorTendency: '扛单、提前止盈、拒绝更新判断' },
  envy: { label: '嫉妒 / 比较', valence: 'negative', coreMeaning: '看到别人赚钱后心态失衡', behaviorTendency: '追单、加仓、频繁交易' },
  anger: { label: '愤怒 / 委屈 / 敌意', valence: 'negative', coreMeaning: '觉得市场、对手或规则"不公平"，想反击', behaviorTendency: '复仇交易、加仓、频繁交易' },
  panic: { label: '恐慌 / 惊慌', valence: 'negative', coreMeaning: '剧烈波动时理性系统崩溃', behaviorTendency: '提前止盈、取消止损、频繁交易' },
  despair: { label: '极度悲观 / 绝望', valence: 'negative', coreMeaning: '认为坏情况会永久持续', behaviorTendency: '恐慌割肉、拒绝重新评估机会' },
  frustration: { label: '沮丧 / 挫败', valence: 'negative', coreMeaning: '连续失败后产生无力感', behaviorTendency: '频繁交易、放弃规则、消极执行' },
  self_pity: { label: '自怜', valence: 'negative', coreMeaning: '把亏损解释成"我总是倒霉"', behaviorTendency: '拒绝复盘、逃避责任' },
  shame: { label: '羞耻', valence: 'negative', coreMeaning: '因亏损、失误或负面情绪感到丢脸', behaviorTendency: '隐瞒错误、拒绝复盘' },
  numbness: { label: '麻木 / 冷漠', valence: 'negative', coreMeaning: '对风险失去感觉，或者用"不在乎"逃避现实', behaviorTendency: '加仓、取消止损、频繁交易' },
  stress_overload: { label: '压力过载', valence: 'negative', coreMeaning: '账户压力、生活压力、情绪压力叠加', behaviorTendency: '加仓、扛单、频繁交易、拒绝更新判断' },
  infatuation: { label: '盲目热爱 / 情感依恋', valence: 'negative', coreMeaning: '爱上某只股票、某个币或某个交易逻辑', behaviorTendency: '忽略负面信息、用感情持仓' },
  aversion: { label: '厌恶 / 排斥 / 非理性憎恨', valence: 'negative', coreMeaning: '因过去亏损或个人反感而拒绝客观分析', behaviorTendency: '错过机会、判断失真' },
  false_safety: { label: '虚假安心 / 盲从安全感', valence: 'negative', coreMeaning: '因为大家都这么做，所以觉得安全', behaviorTendency: '跟单、追单、降低验证标准' },
  false_control: { label: '虚假掌控感', valence: 'negative', coreMeaning: '通过频繁操作来安抚焦虑，误以为自己在掌控局面', behaviorTendency: '频繁交易、过度操作' },
  rationalization: { label: '合理化平静', valence: 'negative', coreMeaning: '犯错后用一堆理由安抚自己，维持原判断', behaviorTendency: '扛单、拒绝更新判断' },
  obsessive_focus: { label: '偏执专注', valence: 'negative', coreMeaning: '高度专注于寻找支持仓位的信息', behaviorTendency: '拒绝更新判断、扛单' },
};

/** 向后兼容旧代码：只保留 label。新 UI 用 EMOTION_TAG_META。 */
export const PAIN_TAG_LABELS: Record<PainTag, string> = Object.fromEntries(
  (Object.entries(EMOTION_TAG_META) as [PainTag, EmotionTagMeta][])
    .map(([tag, meta]) => [tag, meta.label]),
) as Record<PainTag, string>;
export type CampaignStatus =
  | 'planned'
  | 'active'
  | 'closed_profit'
  | 'closed_loss'
  | 'closed_breakeven'
  | 'abandoned';
export type StrategyTemplate = 'main_dual_hedge_mirror_tp' | 'rolling' | 'main_only' | 'custom';
export type LegRole =
  | 'main_open'
  | 'main_add_1'
  | 'main_add_2'
  | 'main_add_3'
  | 'main_add_4'
  | 'main_add_5'
  | 'main_add_6'
  | `main_add_${number}`
  | 'hedge_initial_a'
  | 'hedge_initial_b'
  | 'hedge_rolling'
  | 'mirror_tp'
  | 'reentry_main'
  | 'reentry_hedge'
  | 'standalone';

export type SuggestionConfidence = 'high' | 'medium' | 'low';

export interface CampaignEvent {
  id: string;
  timestamp: string;
  event_type:
    | 'campaign_opened'
    | 'historical_classification_created'
    | 'historical_leg_attached'
    | 'main_opened'
    | 'reentry_main_opened'
    | 'hedge_placed'
    | 'mirror_tp_placed'
    | 'hedge_cancelled'
    | 'hedge_triggered'
    | 'mirror_tp_triggered'
    | 'main_partial_closed'
    | 'main_fully_closed'
    | 'campaign_closed'
    | 'note';
  leg_role: LegRole | null;
  journal_id: string | null;
  trade_record_id: string | null;
  pending_order_id: string | null;
  price: number | null;
  size_usdt: number | null;
  notes: string | null;
  recorded_at: string;
  /**
   * Optional denormalized leg snapshot. These live inside actual_evolution JSON so
   * mutual followers can reconstruct the owner's original campaign view without
   * relying on the owner's browser-local trade history.
   */
  direction?: TradeDirection | null;
  leverage?: number | null;
  leg_sequence?: number | null;
  order_kind?: OrderKind | null;
  hedge_type?: HedgeType | null;
  hedge_necessity_pct?: number | null;
  open_time?: string | null;
  close_time?: string | null;
  /** Objective, unshifted wallet-clock operation time when the leg was closed. */
  operation_time?: string | null;
  entry_price?: number | null;
  exit_price?: number | null;
  realized_pnl?: number | null;
  r_multiple?: number | null;
  /**
   * 这个事件对应的那次操作所在的回放时间线（lib/replayTimeline），从关联成交记录上抄来。
   * 只存在 actual_evolution 的 JSON 里，不是数据库列。老事件、没有盖章的成交没有。
   */
  timeline_id?: string | null;
}

/** 用户对某条 SOP 偏离行的「违规阶段 / 违规描述 / 修正后」手改覆盖（留空＝清空，不回退自动值）。 */
export interface CampaignDeviationNote {
  category?: string;
  reason?: string;
  fix?: string;
}

export interface TradeCampaign {
  /** Local paper-comparison metadata; never written to personal campaign tables. */
  comparison?: {
    section: 'sell' | 'detect' | 'instant'; runKey: string; sellKey: string; planLabel?:string; sellLabel: string;
    detectors: { id: string; label: string }[]; valuedAt: number;
    repair?: { batchId: string; status: 'pending' | 'verified' | 'failed'; checkedAt?: number; error?: string; beforeReturnPct?: number; beforeEndTime?: number };
    /** 探测信号类别：命中的探测算法组合（如「CBI-2·avg₂ + CBA·avg₂」），用于分类观察与统计。 */
    category?: string;
    /** Price path as measured by the frozen paper run. */
    holdingDrawdowns?: { staticDrawdown: number | null; drawdown: number | null };
    /** Frozen monitoring metrics shared with the fish-quality table. */
    holdingMetrics?: {status:'open'|'closed'|'waiting'|'error';peakPct:number|null;returnPct:number|null;entryPrice?:number;initialNotional?:number;totalInvested?:number;mirrorRealizedPnl?:number;remainingPnl?:number};
    /** Entry risk from the exact linked campaign's frozen opening configuration. */
    liveEntryRiskPct?: number | null;
    liveUsdt?: import('@/lib/fish/usdtLiveCampaign').UsdtLiveCampaign;
    /** Detail-only projection. Exchange fills and amounts remain on the parent campaign. */
    liveMonitorDetail?: { campaign: TradeCampaign; signal?: { at: number; reason: string } };
    instant?: {
      switches?: import('@/lib/fish/instantMonitorSwitchCheckpoint').InstantMonitorSwitch[];
      metadata?: import('@/lib/fish/instantCampaignMetadata').InstantCampaignMetadata;
      source: Pick<import('@/lib/signalLibrary').TradeSignal, 'id' | 'symbol' | 'timeMs' | 'market' | 'exchange' | 'underlying' | 'binanceSymbol'>;
      cdaValue?: number;
      sellEvidence?: import('@/lib/fish/screenedCda').ScreenedCdaGuardEvidence;
      manual?: import('@/lib/fish/instantManualExecution').InstantManualExecution;
      mirrorTakeProfit?: import('@/lib/fish/qualityMirror').QualityMirrorTakeProfit;
      mirrorFill?: import('@/lib/fish/qualityMirror').QualityMirrorFill;
      paperAdmission?:import('@/lib/fish/paperRecoveryPolicy').PaperAdmissionEvidence;
      missedPaperAdditions?:import('@/lib/fish/paperRecoveryPolicy').MissedPaperAddition[];
      missedPaperDetails?:string;
      offlineReplay?: import('@/lib/fish/paperOfflineReplay').PaperOfflineReplayMeta;
      marginUsdt: number;
      initialStaticStopPct?: number;
      openPosition?: { buyAt: number; quantity: number; cost: number; realizedPnl: number };
      /** 消化吸收模拟仓的手续费与资金费（instant-cost-v1 起）；旧仓位没有此字段，按毛盈亏口径。 */
      costs?: import('@/lib/fish/instantCosts').InstantCosts;
      settlementPending?: true;
      timing?: { observedAt?: number; marketThrough?: number; archivedAt?: number };
      drawdown: number | null;
      staticDrawdown: number | null;
    };
    /** 持仓监测：这场战役运行时冻结的整套方案（组合算法、半仓镜像、加仓细节、硬性终止等），只读展示用。 */
    monitorPlan?: import('@/lib/fish/quality').QualityGroup;
    /** Catalog lineage kept separately from the exact execution snapshot. */
    monitorTemplateId?: string;
    sellEvidence?: {
      boxMarketRepair?: import('@/lib/fish/qualityBoxMarketRepair').BoxMarketRepairVersion;
      /** Actual frozen final-sale reason; independent of the configured condition list. */
      exitReason?:string;
      activeSellStage?:QualitySellStageActivation;sellStageSwitches?:QualitySellStageActivation[];
      activeVetoStage?:QualityVetoStageActivation;vetoStageSwitches?:QualityVetoStageActivation[];
      /** Frozen initial static risk; null means no initial static stop. */
      initialStaticStopPct?:number|null;
      selectedL0Pct?:number|null;
      dbl5SellerRiskPctV1?:number|null;
      formula: string; definitionKey: string; featureId: string; metric: string; version: string;
      interval: string; halfLifeHours: number; avgHours: number; source: 'account' | 'historical';
      direction?: '<' | '>' | '>='; threshold?: number; reading?: number; confirmedAt?: number;
      execution?: 'intrabar-1m'; barOpenAt?: number; previousAt?: number; previousReading?: number;
      downCross?: import('@/lib/fish/qualityDownCross').CrossEvidence;
      executedAt?: number;
      triggerAtOpen?:boolean;
      mirrorTakeProfit?: import('@/lib/fish/qualityMirror').QualityMirrorTakeProfit;
      addition?: QualityAdditionRule; additionFill?: QualityAdditionFill; additionFills?: QualityAdditionFill[]; totalInvested?: number; averageEntryPrice?: number;
      additionGuardPlus?:import('@/lib/dbl5GuardPlus').Dbl5GuardPlusRow;
      impulse1115Classification?:import('@/lib/fish/holdingImpulse1115Classification').HoldingImpulse1115Reading;
      /** 支撑线下移时按减仓计算器执行的减仓（持仓监测）。 */
      additionReductions?: import('@/lib/fish/qualityAddition').QualityReductionFill[];
      /** 未加仓理由：被否决的加仓、以及支撑线上移却没加仓的每一次；additionSkipsFrom＝从这一刻起才有记录。 */
      additionVetoes?: {at:number;round:number;kind:string;label:string;reading:string}[];
      additionSkips?: {at:number;round:number;kind:string;label:string;reading:string;support?:number}[]; additionSkipsFrom?: number; impulseTimingAuditFrom?: number;
      mirrorFill?: import('@/lib/fish/qualityMirror').QualityMirrorFill;
      flowExit?: import('@/lib/fish/qualityFlow').FlowEvidence;
      triggerCause?: QualityExitCause;
      holdingVetoes?: (Pick<QualityHoldingVeto,'id'|'label'|'kind'|'direction'|'threshold'|'geometricMultiple'>&{formula?:string})[];
    };
  };
  id: string;
  user_id: string;
  /** Globally unique human-facing campaign code. Database-generated when available. */
  campaign_code: string;
  symbol: string;
  direction: 'main_long' | 'main_short';
  status: CampaignStatus;
  strategy_template: StrategyTemplate;
  title: string;
  opened_at: string;
  closed_at: string | null;
  initial_main_size_usdt: number | null;
  initial_leverage: number | null;
  final_realized_pnl: number | null;
  final_r_multiple: number | null;
  peak_unrealized_pnl: number | null;
  peak_drawdown: number | null;
  importance_weight: number;
  notes: string | null;
  actual_evolution: CampaignEvent[];
  /** 「SOP 偏离代价明细」手填备注，按行键存；存在战役行上，互关者可读、仅本人可改。 */
  deviation_notes: Record<string, CampaignDeviationNote>;
  /** Soft-delete timestamp. Deleted campaigns stay recoverable until permanently removed. */
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export function isHistoricalCampaign(campaign: Pick<TradeCampaign, 'actual_evolution'>): boolean {
  return (campaign.actual_evolution ?? []).some(event =>
    event.event_type === 'historical_classification_created' ||
    event.event_type === 'historical_leg_attached',
  );
}

export type CampaignCounterfactualBranchKind =
  | 'pure_sop'
  | 'fix_one_deviation'
  | 'custom_what_if';

export interface CampaignCounterfactualParams {
  entry: {
    time: string;
    price: number;
    size_usdt: number;
    direction: 'long' | 'short';
    leverage: number;
  };
  hedge_a: {
    offset_pct: number;
    size_pct: number;
  };
  hedge_b: {
    offset_pct: number;
    size_pct: number;
  };
  mirror_tp: {
    offset_pct: number;
    size_pct: number;
  };
  rolling: {
    enabled: boolean;
    trigger_rise_pct: number;
    min_interval_minutes: number;
    new_hedge_offset_pct: number;
    rolling_hedge_size_pct: number;
  };
  exit_rule: 'close_all_on_hedge_trigger' | 'reenter_after_hedge_trigger' | 'manual_only';
  reentry?: {
    delay_minutes: number;
    size_pct: number;
  };
  /** Editable leg copy used by campaign-level manual What-if analysis. */
  manual_legs?: CampaignCounterfactualManualLeg[];
  /**
   * 运行时喂给引擎的那段 K 线（周期 / 起止 / 根数 / 运行时刻）。
   * 结果依赖这段数据，落库后才解释得了「同一组腿为什么两次结果不同」；老行没有。
   */
  run_context?: CampaignCounterfactualRunContext;
  /** 运行时相对编辑器基线（buildManualLegs）改了什么；老行没有。 */
  change_summary?: CampaignCounterfactualChangeSummary;
  /** 手动 Legs 分支：战役页锚 L 时读的反向委托、历史归类标记与初始对冲事件；老行没有。 */
  risk_context?: CampaignCounterfactualRiskContext;
  /**
   * 手动 Legs 分支：运行那一刻，真实战役按页面的规则算不算「已了结」（派生状态为已结束、且已实现有数）。
   * false 时这条分支同样不算已了结，除非副本给实际还没平的腿另定了平仓时间。老行没有。
   */
  actual_resolved?: boolean;
}

export interface CampaignCounterfactualManualLeg {
  id: string;
  leg_role: string;
  direction: 'long' | 'short';
  open_time: string;
  close_time: string;
  entry_price: number;
  exit_price: number;
  size_usdt: number;
  leverage: number;
  enabled: boolean;
  /**
   * 这条腿成交了没有。false = 挂单从未成交（Legs 表里的「挂单中」）：不进持仓与已实现，
   * 但仍留在合成战役里当止损线（它定义 L 与预期回撤）。缺省 = 已成交（老行没有这个字段）。
   */
  filled?: boolean;
  /** 结算方式：币本位的手续费按 张数 × 面值 × 费率 折美元。缺省 = U 本位（老行没有）。 */
  settlement_mode?: 'usdt' | 'coin';
  /** 币本位每张面值（USD）。 */
  contract_size_usd?: number;
  /**
   * 这条腿在实际战役里的成交结果（buildManualLegs 从成交记录 / 复盘快照抄来）。
   * 引擎从这里的实际结算值出发，只加上用户改动本身值的钱（见 resolveManualLegEconomics）；
   * 新增的腿没有它，按模拟器费率整笔算。老行没有，读 / 载入时按当前原始基线补上。
   */
  actual?: CampaignCounterfactualManualLegActual;
}

/** 一条腿在实际战役里的一刀（一条结算记录）。 */
export interface CampaignCounterfactualManualLegCut {
  open_time: string;
  close_time: string;
  /** 这一刀的开仓价（滑点后的成交价）。 */
  entry_price: number;
  /** 这一刀的平仓价；收盘那一刀是腿上显示的那一份（已叠平仓价校正）。 */
  exit_price: number;
  /** 这一刀的开仓名义（USD）：U 本位 数量 × 开仓价；币本位 张数 × 面值。权益路径与主力开仓名义仓位都按它。 */
  size_usdt: number;
  /** 这一刀的已实现：record.pnl（已扣平仓费），收盘那一刀叠平仓价校正。 */
  realized_pnl_usdt: number;
  close_fee_usdt: number;
  /** 这一刀的平仓费率：记录里存的；老记录按 费 ÷ 平仓名义 倒推。改平仓价时按它重算平仓费。 */
  close_fee_rate: number;
  open_fee_usdt: number | null;
  open_fee_rate: number;
  /**
   * 这一刀的盈亏最低能到哪（USD，带符号）：只有**逐仓破产价结算**的强平那一刀才有，
   * 取它自己结算掉的那笔钱（多笔成交并成的仓位拆账后各刀相加 = −整仓隔离保证金）。
   * 交易所在破产价上把仓位收走，再往下的价格不属于它——改了开仓价 / 仓位后重算的盈亏在这里截断，
   * 权益路径上那一段也带着它（与战役页同一条封顶）。「仓位」一格改过时按同一比例缩放（杠杆不变）。
   * 全仓强平没有保证金兜底，不写这个字段。
   */
  pnl_floor_usdt?: number;
}

export interface CampaignCounterfactualManualLegActual {
  /** 原始角色快照：区分未改动主力与被改成主力的模拟腿；展示业务规则不冒充执行来源。 */
  leg_role?: LegRole | null;
  /** 实际交易已证实的开/平方式快照；不是反事实编辑操作，缺失时保持未知。 */
  entry_method?: 'manual' | 'order' | 'unknown';
  exit_method?: 'manual' | 'order' | 'unknown';
  /**
   * records = 成交记录（叠平仓价校正）；leg_snapshot = 本地没有成交记录，取复盘快照；
   * unsettled = 既无成交记录也无复盘快照（如尚未平仓）：战役页的已实现不计这条腿，原样重跑也记 0；
   * campaign_total = 一条腿都结算不了（换了浏览器、云端水化没跑完），战役页的已实现取自事件流或落库值：
   * 这个总额按各腿开平价的估算摊到腿上（余差记在主力上）；权益路径上与战役页一样不计它（战役页持有这些腿时平仓后记 0），
   * 只计改动本身的差额。
   */
  source: 'records' | 'leg_snapshot' | 'unsettled' | 'campaign_total';
  direction: 'long' | 'short';
  open_time: string;
  close_time: string;
  entry_price: number;
  exit_price: number;
  /** 腿上显示的仓位（Legs 表的委托名义 pre_position_size）；各刀的实际开仓名义见 cuts。 */
  size_usdt: number;
  /** 与战役页已实现 P&L 同一口径的这条腿盈亏：成交记录 pnl 之和（已扣平仓费、叠校正），或复盘快照；unsettled 为 0。 */
  realized_pnl_usdt: number;
  /** 已含在 realized_pnl_usdt 里的平仓手续费（USD）；快照腿、未结算的腿为 null。 */
  close_fee_usdt: number | null;
  /** 开仓手续费（USD）：开仓时从钱包扣除，不在 realized_pnl_usdt 里；快照腿、未结算的腿为 null。 */
  open_fee_usdt: number | null;
  /**
   * 成交记录腿认领到的每一刀，收盘那一刀排最后。分几刀平掉的腿（M 减仓、并仓后的镜像止盈）靠它逐刀还原。
   * 本地没有成交记录、从历史快照事件还原的腿，事件里的成交价或名义与委托快照不同时也有一刀（开仓价、名义取事件）。
   */
  cuts?: CampaignCounterfactualManualLegCut[];
  /** close_time 不是事实，而是副本给的兜底（结算没有计入的腿）：判断「改没改」时不比它。 */
  close_time_fallback?: boolean;
  /** 战役页锚 L / 预期回撤时这条腿用的价（初始对冲的委托价、解混合后的主力开仓价），与开仓价不同时才有。 */
  anchor_price?: number;
  /** 战役页权益路径不持有这条腿（成交过，但成交时刻未知）：开仓时间没改时副本也不持有，已实现照计。 */
  off_path?: boolean;
  /**
   * 这条腿是被交易所强制平掉的（成交记录的 action / exit_method 说了算）。
   * 这是原始事实标记，不限制反事实副本编辑；同方向逐仓强平的盈亏按各刀的 pnl_floor_usdt 封顶。
   */
  liquidated?: true;
  /**
   * 实际战役还在进行、这条腿也还没平：副本的平仓时间只是末根 K 线。平仓时间没改时，
   * 这条分支与战役页一样不算「已了结」。
   */
  still_open?: boolean;
  /**
   * 以下几项只给合成战役（风险锚）用，让 L / 预期回撤 / 主力开仓名义仓位读到与战役页相同的输入。
   * placed_time：腿的挂出时刻（pre_simulated_time），与开仓时间不同时才有——战役页按它给同角色的保护单排先后、
   * 给没有成交记录的腿定持仓窗口的起点；有成交记录的腿，窗口与归属按成交时刻（open_time）。
   */
  placed_time?: string;
  /** 本地有这条腿的成交记录：战役页的持仓窗口与归属按记录的开平时刻，合成战役为它造一条同形的记录。 */
  has_record?: boolean;
  /**
   * 这条腿在「主力开仓名义仓位」里分到的名义（USD）：战役页按同一笔开仓成交并组（groupLegsByOpeningFill），
   * 组的名义按各腿自己的开仓名义摊开。认领到的分刀里若有并进来、却没有腿的加仓，它不在这里。
   */
  exposure_usdt?: number;
  /** 与别的腿同属一笔开仓成交时的组标识：合成战役把同组的腿并回一组，名义只计一次。 */
  exposure_group?: string;
  /** 战役页不把这条主力 / 镜像腿计入开仓名义仓位（方向与战役相反）。 */
  exposure_excluded?: boolean;
  /** 原始腿的 order_kind：战役页的主力归属把 order_kind = main 的腿也当主力看。 */
  order_kind?: 'main' | 'hedge';
}

/**
 * 手动 Legs 分支的风险锚上下文：战役页算 L / 预期回撤时除了腿还读的那几样。
 * 「一键运行」时由页面附上；老行没有，按只有腿的口径算。
 */
export interface CampaignCounterfactualRiskContext {
  /** 历史归类的战役：风险边界只认委托快照。 */
  historical: boolean;
  /** 事件流里标成初始对冲 A/B 的委托。 */
  initial_orders: Array<{ id: string; role: 'hedge_initial_a' | 'hedge_initial_b' }>;
  /** 这场战役的反向保护委托（委托价、成交价、挂出时刻）。 */
  reverse_orders: Array<{
    id: string;
    side: 'LONG' | 'SHORT';
    price: number;
    fill_price: number | null;
    created_at: number;
  }>;
  /**
   * 事件流里带价的初始对冲 A/B 事件：某个角色一条腿都锚不出价时，战役页退到它（第三级兜底）。
   * 只抄时间、角色与两个价（取哪个由战役页的函数决定），不抄腿的开平仓事件——那些会被多主力的归属误认成别人的保护线。
   */
  hedge_events?: Array<{
    timestamp: string;
    role: 'hedge_initial_a' | 'hedge_initial_b';
    price: number | null;
    entry_price?: number;
  }>;
}

export interface CampaignCounterfactualRunContext {
  /** 主图当时的 K 线周期，例如 '1m' / '1h'。 */
  interval: string;
  /** 数组首根 K 线开盘时刻（ISO）。 */
  from: string;
  /** 数组末根 K 线开盘时刻（ISO）。 */
  to: string;
  kline_count: number;
  /** 点下「一键运行」的时刻（ISO）。 */
  ran_at: string;
}

export type CampaignCounterfactualLegChangeKind = 'edited' | 'added' | 'removed' | 'disabled';

export interface CampaignCounterfactualLegChange {
  id: string;
  role: string;
  kind: CampaignCounterfactualLegChangeKind;
  /** 被改动的 manual leg 字段名（edited 才有）。 */
  changedFields: string[];
}

export interface CampaignCounterfactualChangeSummary {
  /** ≤ 20 字的一句话，默认分支名的来源，例如「改2腿·增1腿」。 */
  short: string;
  /** 逐腿的完整说明行，面板里逐行展示。 */
  lines: string[];
  legs: CampaignCounterfactualLegChange[];
}

export interface CampaignCounterfactualEvent {
  timestamp: string;
  event_type: string;
  leg_role: string;
  price: number;
  size_usdt: number;
  notes: string;
}

export interface CampaignCounterfactualLegSummary {
  leg_role: string;
  placed_at: string;
  trigger_price: number;
  status: 'filled' | 'cancelled' | 'never_triggered';
  triggered_at: string | null;
  realized_pnl_usdt: number;
  /**
   * 手动 Legs 分支：已从 realized_pnl_usdt 扣掉、且金额完整已知的平仓手续费（USD），口径同 fees_total；
   * 只剩复盘快照 / 摊自战役级已实现的腿记 0（费用含在盈亏里）。老行与 SOP 推演行没有。
   */
  close_fee_usdt?: number;
  /** 手动 Legs 分支：开仓手续费（USD），与实际战役一样不在已实现里扣。 */
  open_fee_usdt?: number;
  /**
   * 手动 Legs 分支：这条腿盈亏的来历——实际成交记录、复盘快照、实际未结算（记 0）、
   * 摊自战役级的已实现（事件流 / 落库值，campaign_total）、
   * 实际结算值加上改动的差额（adjusted）、按模拟器费率整笔算（model）、未成交。
   */
  pnl_basis?: 'records' | 'leg_snapshot' | 'unsettled' | 'campaign_total' | 'adjusted' | 'model' | 'unfilled';
}

export interface CampaignCounterfactualStateSegment {
  state: string;
  state_label: string;
  start_time: string;
  end_time: string;
}

export interface CampaignCounterfactualResult {
  final_realized_pnl: number;
  final_r_multiple: number;
  peak_unrealized_pnl: number;
  peak_drawdown: number;
  /** 已实现 ÷ 峰值权益 × 100——**不是**战役页的盈亏比 b（那是 已实现 ÷ L）。 */
  profit_capture_ratio: number;
  events: CampaignCounterfactualEvent[];
  legs_summary: CampaignCounterfactualLegSummary[];
  state_segments: CampaignCounterfactualStateSegment[];
  sop_score: number;
  /**
   * 以下四项是引擎在运行时从合成战役锚出来的风险量（与战役页同一口径），随结果一起落库（jsonb）。
   * 老行没有这些字段，读取方须退回 deriveCounterfactualRiskAnchors(params) 重算。
   */
  initial_expected_max_loss?: number;
  initial_main_exposure_notional?: number;
  expected_max_drawdown_pct?: number;
  main_leverage?: number | null;
  /**
   * 手动 Legs 分支：已从 final_realized_pnl 扣掉、且金额完整已知的平仓手续费合计（USD），
   * 与成交记录 pnl（毛盈亏 − 平仓费）同一口径——成交记录腿的逐刀平仓费（改过的腿按改后的开平价重算），
   * 以及按模拟器 Taker 费率整笔算的腿（新增的腿、切成「已成交」的挂单、改过的未平仓腿）的平仓费。
   * 只剩复盘快照 / 摊自战役级已实现的腿**不在其中**：它们的平仓费含在盈亏里、金额未知；改过这些腿时，
   * 平仓费随之变化的那部分（按 Taker 费率）也只计入它们的盈亏、不计入这里（这类腿的条数见 fee_unknown_leg_count）。
   * 没有这个字段的老行，final_realized_pnl 是**毛**盈亏。
   */
  fees_total?: number;
  /** 手动 Legs 分支：各腿开仓手续费合计（USD）。开仓时从钱包扣除，实际战役的已实现也不含它，这里只作说明。 */
  open_fees_total?: number;
  /**
   * 手动 Legs 分支：只剩复盘快照、或摊自战役级已实现的腿有几条——它们的手续费已含在盈亏里、金额未知，
   * 改动带来的平仓费变化也只在盈亏里，都不在上面两项里。
   */
  fee_unknown_leg_count?: number;
}

export interface CampaignCounterfactual {
  id: string;
  user_id: string;
  campaign_id: string;
  label: string;
  branch_kind: CampaignCounterfactualBranchKind;
  source_deduction_id: string | null;
  params: CampaignCounterfactualParams;
  result: CampaignCounterfactualResult;
  created_at: string;
}

export interface DeviationCost {
  deduction_category: 'setup' | 'lockin' | 'rolling' | 'exit';
  deduction_reason: string;
  cost_usdt: number;
  cost_pct_of_account: number;
  fix_description: string;
  source_deduction_id?: string;
}

export interface SuggestedLegRole {
  journalId: string;
  suggestedRole: LegRole;
  confidence: SuggestionConfidence;
  reason: string;
}

export interface ClassificationAssignmentInput {
  journalId: string;
  legRole: LegRole;
  legSequence?: number | null;
  attachNote?: string | null;
}

export interface ClassificationValidationInput {
  legs: Array<{ journalId: string; legRole: LegRole }>;
  strategyTemplate: StrategyTemplate;
  targetCampaignId?: string;
}

export interface ClassificationValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export interface ErrorTagCategory {
  id: string;
  code: ErrorCategoryCode;
  name_zh: string;
  description: string;
  color: string;
  sort_order: number;
  is_special: boolean;
  created_at: string;
}

export interface ErrorTagPattern {
  id: string;
  user_id: string;
  category_id: string;
  pattern_name: string;
  operational_definition: string;
  parent_id: string | null;
  occurrence_count: number;
  last_seen_at: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface ChecklistItem {
  id: string;
  label: string;
  checked: boolean;
  required?: boolean;
}

export interface TradePrinciple {
  id: string;
  user_id: string;
  title: string;
  body: string;
  evolution_level: PrincipleEvolutionLevel;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PainLogEntry {
  id: string;
  user_id: string;
  journal_id: string | null;
  symbol: string | null;
  pain_tag: PainTag;
  intensity: 1 | 2 | 3 | 4 | 5;
  recorded_at: string;
  market_time: string | null;
  created_at: string;
}

export interface TradeJournal {
  /** Exchange commissions attributed to this acquisition, in their original currencies. */
  exchange_fees?: Record<string, number>;
  id: string;
  user_id: string;
  trade_record_id: string | null;
  campaign_id: string | null;
  leg_role: LegRole | null;
  leg_sequence: number | null;
  source: JournalSource;
  symbol: string;
  direction: TradeDirection;
  leverage: number | null;
  position_mode: PositionMode | null;
  order_kind: OrderKind;

  // pre-snapshot
  pre_simulated_time: string;
  pre_real_time: string;
  /**
   * 快照弹窗锁定模拟时间那一刻所在的回放时间线。**没有数据库列**：
   * 只写本地镜像（journal_local_mirror_v1，随账号上云），读 journal 时经 applyLocalMirror 合回来。
   */
  pre_timeline_id?: string | null;
  pre_entry_price: number | null;
  /** Frozen paper-monitoring fill, including the actual ATR support active at acquisition. */
  quality_addition_fill?: QualityAdditionFill;
  /** @deprecated v2 snapshot no longer records stop-loss in this field. */
  pre_planned_stop_loss: number | null;
  /** Opportunity-quality input captured at entry: expected payoff ratio b (e.g. 5 = 5:1). */
  pre_opportunity_quality_payoff_ratio?: number | null;
  /** Opportunity-quality input captured at entry: expected drawdown in percentage points. */
  pre_opportunity_quality_drawdown_pct?: number | null;
  /** @deprecated v2 snapshot does not collect TP levels; order-level TP/SL stays outside the snapshot. */
  pre_planned_take_profit: number | null;
  /** @deprecated v2 snapshot uses pre_thesis_why_right; legacy journals may still display this. */
  pre_entry_reason: string | null;
  pre_mental_state: 1 | 2 | 3 | 4 | 5;
  /** @deprecated v2 snapshot blocks mental <=2 and does not collect a separate trigger note. */
  pre_mental_trigger: string | null;
  /** @deprecated v2 snapshot folds risk framing into the decision-three-questions block. */
  pre_risk_awareness: string | null;
  /** @deprecated v2 snapshot folds risk framing into the decision-three-questions block. */
  pre_risk_management: string | null;
  pre_checklist_items: ChecklistItem[] | null;
  pre_checklist_passed: boolean | null;
  /** @deprecated v2 snapshot infers this from pendingOrderParams instead of user input. */
  pre_position_size: number | null;
  /** Entry snapshot settlement mode. Null means legacy USDT-M. */
  pre_settlement_mode?: SettlementMode | null;
  /** Margin/settlement asset for coin-margined snapshots. */
  pre_settlement_asset?: string | null;
  /** Coin-margined contract face value in USD. */
  pre_contract_size_usd?: number | null;
  /** Coin-margined contract count. */
  pre_contracts?: number | null;
  pre_max_loss_usdt: number | null;

  // ============ Snapshot v2 fields (batch 23) ============
  /** Decision-three-questions A: why this has positive expectancy. */
  pre_thesis_why_right?: string | null;
  /** Decision-three-questions B: pre-mortem failure reason. */
  pre_premortem_failure_reason?: string | null;
  /** Decision-three-questions C: objective falsification / exit signal. */
  pre_falsification_signal?: string | null;
  /** Optional basis for the binary probability slider. */
  pre_confidence_basis?: string | null;
  /** Main order only: payoff-target classification before entry. */
  pre_odds_structure?: OddsStructure | null;
  /** Optional source note for the payoff-target classification. */
  pre_odds_structure_source?: string | null;
  /** Why the payoff-target classification could be wrong. */
  pre_odds_structure_premortem?: string | null;
  /** Signals that mean the payoff-target thesis has broken. */
  pre_odds_structure_breakdown_signals?: string | null;
  /** Account equity snapshot used to reconstruct the risk-anchor percentage. */
  pre_account_equity_usdt?: number | null;

  // ============ 《不对称思考》review layer (main order only) ============
  /**
   * 机会成本问句：「与做相比，不做的机会成本更高吗？」
   * true = 不做的代价更高（值得做）；false = 不做也不亏 → 填补无聊的「小机会仓位」。
  */
  pre_opportunity_cost_worth?: boolean | null;
  /** 这是一个便宜的机会吗？cheap = 成本低且不对称；not_cheap / unclear = 机会成本不足或小机会仓位警惕。 */
  pre_cheap_opportunity?: CheapOpportunityAnswer | null;
  /** Edge / 源头标签：这笔交易靠什么赚钱（在快照标注，避免事后归因），用于盈亏同源。 */
  pre_edge_source?: EdgeSource | null;

  // ============ 市场结构层（main order only）：先判断结构，再决定打法 ============
  /** 第 0 步 · 市场结构 regime（震荡 / 单边 / 转换中）。追涨在单边里对、在震荡里致命。 */
  pre_market_regime?: MarketRegime | null;
  /** 入场阶段（起步段 / 中段 / 末端）。末端追价是空间最薄、止损最尴尬的位置。 */
  pre_entry_stage?: EntryStage | null;
  /** 止损质量（结构失效位 / 拍脑袋百分比）。止损在结构位是保护，在噪音里是送钱。 */
  pre_stop_quality?: StopQuality | null;
  /** 快照时检测到「刚平就开」的连续单（持单 = 耐心）。true=被标记，false=已检查无，null=不适用。 */
  pre_chase_after_close?: boolean | null;

  // ============ Batch 24: Munger layer ============
  /** 'trade' (default, incl. legacy no_entry decision record) or 'no_trade' (too-hard skip). */
  journal_kind?: JournalKind;
  /** Free-text reason a setup was judged "too hard" (no_trade only). */
  no_trade_reason?: string | null;
  /** Market price at the moment the user pressed "too hard", for hypothetical PnL. */
  no_trade_would_be_entry_price?: number | null;
  /** Direction the user would have taken had they entered (no_trade only). */
  no_trade_direction?: 'long' | 'short' | null;
  /** Cognitive-bias self-check tags (dual-track with pre_pain_tags). 'none' means self-checked clean. */
  pre_cognitive_bias_tags?: string[] | null;
  /** Post-close check of the entry-time falsification signal. */
  exit_falsification_status?: ExitFalsificationStatus | null;
  /** Optional note for the falsification check. */
  exit_falsification_note?: string | null;

  // ============ Batch 25: hedge snapshot (order_kind='hedge' only) ============
  /** Which of the three hedge kinds (filter / trailing / ratio). */
  hedge_type?: HedgeType | null;
  /** The boundary price the hedge is built around. */
  hedge_boundary_price?: number | null;
  /** Free-text basis for the boundary (ATR multiple, structure level, etc.). */
  hedge_boundary_basis?: string | null;
  /** Reflective tag: where this boundary sits versus the opportunity=risk crossover. */
  hedge_boundary_stance?: HedgeBoundaryStance | null;
  /** Trailing hedge only: the minimum micro-profit % locked in. */
  hedge_lock_profit_pct?: number | null;
  /** Pre-written plan if price breaks upward. */
  hedge_resolution_up?: string | null;
  /** @deprecated Replaced by hedge_down_if_chop / hedge_down_if_trend / hedge_down_if_rebound. */
  hedge_resolution_down?: string | null;
  /** Downside branch after trigger: price turns into chop / no confirmation yet. */
  hedge_down_if_chop?: string | null;
  /** Downside branch after trigger: bearish reversal gets confirmed. */
  hedge_down_if_trend?: string | null;
  /** Downside branch after trigger: price rebounds fast and positive signals strengthen. */
  hedge_down_if_rebound?: string | null;
  /** Necessity slider = hedge size as % of the main position (0–100, hard cap 100). External → size. */
  hedge_necessity_pct?: number | null;
  /** Objective anchor: how strong/forceful the市场 is (1–5). Drives the necessity suggestion. */
  hedge_safety_strength?: 1 | 2 | 3 | 4 | 5 | null;
  /** Objective anchor: how rule-like / regular recent price action has been (1–5). */
  hedge_safety_regularity?: 1 | 2 | 3 | 4 | 5 | null;
  /** Objective anchor: if the market turns, how violent the downside / tail move can be (1–5). */
  hedge_risk_magnitude?: 1 | 2 | 3 | 4 | 5 | null;
  /** Conviction slider = how sure this hedge is a thought-through call (0–100). Internal → quality. */
  hedge_conviction_pct?: number | null;
  /** What friction cost (spread + fees + funding) you accept for this insurance. */
  hedge_friction_cost?: string | null;
  /** Pre-set limit order vs market chase. */
  hedge_order_method?: HedgeOrderMethod | null;
  /** Post-close: did this hedge earn back its cost? Feeds the hedge calibration curve. */
  hedge_worth_it?: HedgeWorthIt | null;

  // ============ Decision-quality fields (added 2026-05) ============
  /** @deprecated v2 snapshot uses pre_premortem_failure_reason. */
  pre_mortem_text?: string | null;
  /** @deprecated v2 snapshot uses pre_thesis_why_right. */
  pre_positive_expectancy?: string | null;
  /** @deprecated v2 snapshot uses pre_falsification_signal. */
  pre_invalidation_condition?: string | null;
  /** Tetlock-style calibration prediction at open time, 0-100. */
  pre_calibration_win_pct?: number | null;
  /** @deprecated v2 snapshot keeps only a binary probability slider. */
  pre_confidence_interval_low_pct?: number | null;
  /** @deprecated v2 snapshot keeps only a binary probability slider. */
  pre_confidence_interval_high_pct?: number | null;
  /** @deprecated v2 snapshot no longer collects this separate field. */
  pre_calibration_reference_class?: string | null;
  /** @deprecated v2 snapshot uses pre_confidence_basis. */
  pre_calibration_competence_basis?: string | null;
  /** @deprecated v2 snapshot no longer collects this separate field. */
  pre_calibration_update_signal?: string | null;
  /** @deprecated v2 snapshot no longer asks for training/test split at entry. */
  pre_dataset_split?: DatasetSplit | null;
  /** @deprecated v2 snapshot removed the explicit Lollapalooza block. */
  pre_lollapalooza_score?: number | null;
  /** @deprecated v2 snapshot removed this submit-time estimate from the form. */
  pre_bankruptcy_estimate?: number | null;
  /** @deprecated v2 snapshot folds facts into pre_thesis_why_right. */
  pre_info_kline_facts?: string | null;
  /** @deprecated v2 snapshot folds facts into pre_thesis_why_right. */
  pre_info_macro_facts?: string | null;
  /** @deprecated v2 snapshot folds facts into pre_thesis_why_right. */
  pre_info_rule_advice?: string | null;
  /** @deprecated v2 snapshot folds facts into pre_thesis_why_right. */
  pre_info_intuition?: string | null;
  /** @deprecated v2 snapshot no longer collects designer-self separately. */
  pre_info_designer_view?: string | null;
  /** @deprecated v2 snapshot folds inversion into pre_premortem_failure_reason. */
  pre_opponent_statement?: string | null;
  /** @deprecated v2 snapshot no longer asks for explicit principle links. */
  pre_triggered_principle_ids?: string[] | null;
  /** @deprecated v2 snapshot keeps checklist entries but no separate triggered rule list. */
  pre_triggered_rule_ids?: string[] | null;
  /** Pain + reflection loop; also mirrored into pain_log_entries when possible. */
  pre_pain_tags?: PainTag[] | null;
  /** @deprecated v2 snapshot removed the executor/designer dialogue box. */
  pre_executor_self?: string | null;
  /** @deprecated v2 snapshot removed the executor/designer dialogue box. */
  pre_designer_self?: string | null;
  /** Stop Doing List：本笔确认勾选的全局条目 ID。强制全勾才能提交。 */
  pre_stop_doing_acknowledged_ids?: string[] | null;
  /** Stop Doing List：本笔补充的"这次特别要防的一条"。 */
  pre_stop_doing_ad_hoc?: string | null;

  // post-review
  /** 平仓评价第一问：是否做到了珍惜“每一个球”（0-100%）。 */
  post_every_ball_pct?: number | null;
  post_outcome: TradeOutcome | null;
  post_realized_pnl: number | null;
  post_r_multiple: number | null;
  /** UI-only fallback for campaign event reconstruction; not a database column. */
  post_exit_price_snapshot?: number | null;
  post_reflection: string | null;
  post_correct_action: string | null;
  post_reviewed_at: string | null;
  /** Outcome summary separated from decision quality. */
  post_result_summary?: string | null;
  /** Compatibility aggregate derived from the three phase-level decision reviews. */
  post_decision_quality?: DecisionQuality | null;
  /** Entry decision quality under the information available at entry. */
  post_entry_decision_quality?: DecisionQuality | null;
  /** Holding decision quality under the information available while the trade was open. */
  post_holding_decision_quality?: DecisionQuality | null;
  /** Exit decision quality under the information available at exit. */
  post_exit_decision_quality?: DecisionQuality | null;
  /** Exit position and its corresponding active / falsification / passive nature. */
  post_exit_nature?: PostExitNature | null;
  /** 纠结度 / 轻松度（1 煎熬 … 5 行云流水）。过程质量的先行指标 —— 交易最重要的是轻松，不是赚钱。 */
  post_struggle_level?: 1 | 2 | 3 | 4 | 5 | null;
  /** 小机会仓位的隐性成本记账。仅对快照里被标记为小机会仓位的单子追问。 */
  post_small_position_drag?: SmallPositionDrag | SituationHandling | null;
  /** 踏空高盈亏比结构 / 该重没重。仅对快照里识别为厚结构的单子追问。 */
  post_missed_high_odds_state?: MissedHighOddsState | null;
  /** @deprecated 旧版路径复盘：上来是不是就盈利。 */
  post_path_first_move?: PostPathFirstMove | null;
  /** @deprecated 旧版路径复盘：中途有没有有效浮亏。 */
  post_path_drawdown?: PostPathDrawdown | null;
  /** @deprecated 旧版路径复盘：赢单是不是「扛出来的」。 */
  post_path_win_quality?: PostPathWinQuality | null;
  /** @deprecated 旧版路径复盘：补充路径事实，供主动权元层聚合。 */
  post_path_agency_note?: string | null;
  /** 路径：滚仓 / 1:1 镜像止盈。 */
  post_path_mode?: PostPathMode | null;
  /** 交易主动权：1-4 分。 */
  post_trade_agency_score?: PostTradeAgencyScore | null;
  post_positive_expectancy_review?: string | null;
  post_premortem_review?: string | null;
  post_invalidation_review?: string | null;
  /** Post-close bucket for the entry-time payoff/risk estimate. */
  post_entry_payoff_estimate_grade?: EntryPayoffEstimateGrade | null;
  /** Retrospective opportunity-quality input: expected payoff ratio b. */
  post_opportunity_quality_payoff_ratio?: number | null;
  /** Retrospective opportunity-quality input: expected drawdown in percentage points. */
  post_opportunity_quality_drawdown_pct?: number | null;
  /** Post-close bucket for the entry-time win-rate estimate. */
  post_entry_win_rate_estimate_grade?: EntryWinRateEstimateGrade | null;
  /** Post-close note for the entry-time payoff/risk estimate. */
  post_entry_payoff_basis_review?: string | null;
  /** Post-close note for the entry-time win-rate estimate. */
  post_entry_win_rate_basis_review?: string | null;
  post_opponent_was_right?: boolean | null;
  /** Dalio five-step diagnosis. */
  post_five_step_goal?: string | null;
  post_five_step_problem?: string | null;
  post_proximate_cause?: string | null;
  post_root_cause?: string | null;
  post_design_intervention?: string | null;
  post_intervention_type?: InterventionType | null;
  post_execution_monitor?: string | null;
  post_five_step_weak_point?: FiveStepWeakPoint | null;
  /** Real wallet-clock time of the close action; never contains shifted K-line time. */
  post_real_close_time?: string | null;
  /** Simulated/time-machine close used by charts and replay. */
  post_simulated_close_time?: string | null;

  // ============ 平仓情绪侧复盘 · 七问 ============
  /** ① 这单最起波澜的事情是什么？ */
  post_emo_disturbance?: string | null;
  /** ② 我的第一反应是什么？ */
  post_emo_first_reaction?: string | null;
  /** ③ 我其实想得到什么？（贪婪本质） */
  post_emo_wanted?: string | null;
  /** ④ 我其实在害怕什么？（恐惧本质） */
  post_emo_feared?: string | null;
  /** ⑤ 我自己给自己找了一个什么样的理由？（合理化） */
  post_emo_excuse?: string | null;
  /** ⑥ 这单捞起的主石头：自由文本描述。 */
  post_emo_main_stone?: string | null;
  /** ⑥ 主石头快速选标签（恐惧 / 贪婪 / 自我保护 / 虚假掌控 原型）。 */
  post_emo_main_stone_tags?: string[] | null;
  /** ⑦ 如果明天同样遇到一样的事情，我准备怎么选？ */
  post_emo_next_time_plan?: string | null;

  reason_was_rewritten: boolean;
  counterfactual_branches?: CounterfactualBranch[];

  // ============ Batch 7: 六步深度分析 ============
  post_error_scenario?: string | null;
  post_original_hypothesis?: string | null;
  post_reality_feedback?: string | null;
  post_error_type_summary?: string | null;
  post_real_problem?: string | null;
  post_new_rule_draft?: string | null;
  deep_analysis_completed_at?: string | null;

  created_at: string;
  updated_at: string;
}

export interface JournalTagAssignment {
  id: string;
  user_id: string;
  journal_id: string;
  pattern_id: string;
  tagged_phase: TaggedPhase;
  note: string | null;
  created_at: string;
}

export interface TradingRule {
  id: string;
  user_id: string;
  source_pattern_id: string | null;
  rule_text: string;
  is_active: boolean;
  added_to_checklist: boolean;
  trigger_threshold: number | null;
  required: boolean;
  rule_category: RuleCategory;
  weight: number;
  principle_id: string | null;
  evolution_level: PrincipleEvolutionLevel;
  ui_order: number;
  snooze_until: string | null;
  /** Stamped when the rule first reaches (is_active && added_to_checklist). Drives cooldown. */
  activated_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Stop Doing List 全局条目：用户决心"不做"的事，开仓前必须勾选确认本次不会犯。
 * 和 TradingRule（"应该做 X"）刻意分开，避免语义混淆。
 */
export interface StopDoingItem {
  id: string;
  user_id: string;
  text: string;
  is_active: boolean;
  ui_order: number;
  created_at: string;
  updated_at: string;
}

export interface AccountFollow {
  id: string;
  follower_id: string;
  followee_id: string;
  created_at: string;
}

export interface CampaignComment {
  id: string;
  campaign_id: string;
  user_id: string;
  body: string;
  believability_score: number | null;
  created_at: string;
  updated_at: string;
}

/** Days a rule stays locked after activation. Weakening edits are blocked during this window. */
export const RULE_COOLDOWN_DAYS = 7;

/** Returns ms remaining in the cooldown window, or 0 if expired / never activated. */
export function ruleCooldownRemainingMs(rule: Pick<TradingRule, 'activated_at'>): number {
  if (!rule.activated_at) return 0;
  const end = new Date(rule.activated_at).getTime() + RULE_COOLDOWN_DAYS * 86400_000;
  return Math.max(0, end - Date.now());
}

// ============ Batch 6: Counterfactual branches ============

export interface CounterfactualTpLevel {
  price: number;
  size_pct: number;
}

export interface CounterfactualBranchParams {
  direction: TradeDirection;
  entry_price: number | null;
  stop_loss: number | null;
  take_profits: CounterfactualTpLevel[];
  position_size_usdt: number;
  leverage: number;
  entry_time: string; // ISO
  max_hold_minutes?: number;
}

export type CounterfactualExitReason =
  | 'sl_hit' | 'tp1_hit' | 'tp2_hit' | 'tp3_hit'
  | 'timeout' | 'no_entry' | 'no_data';

export interface CounterfactualBranchResult {
  exit_time: string | null; // ISO
  exit_price: number | null;
  exit_reason: CounterfactualExitReason;
  realized_pnl_usdt: number;
  r_multiple: number;
  filled_tp_index: number | null;
  hold_duration_minutes: number;
}

export interface CounterfactualBranch {
  id: string;
  label: string;
  created_at: string;
  params: CounterfactualBranchParams;
  result: CounterfactualBranchResult;
}
