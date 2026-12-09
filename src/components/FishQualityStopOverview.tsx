import { useMemo } from 'react';
import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import {
  analyzePlanStopOverview,
  type AdditionRoundComparison,
  type StopOverviewEntry,
  type StopOverviewPlanInput,
  type StopOverviewStage,
} from '@/lib/fish/qualityStopOverview';
import { BOX_STOP_KIND } from '@/lib/fish/qualityBoxStop';
import type { HoldingVetoDraft } from '@/lib/fish/qualityFilters';
import { MIRROR_LOSS_REVIEW_KIND, MIRROR_PNL_THRESHOLD_VERSION, MIRROR_REVIEW_ONCE_VERSION, MIRROR_REVIEW_SCHEDULE_VERSION } from '@/lib/fish/qualityMirrorLossReview';
import { LIMITED_STATIC_DRAWDOWN_CHOICE, LIMITED_STATIC_DRAWDOWN_VETO_VERSION, PAYOFF_STOP_KIND, type QualityHoldingVeto } from '@/lib/fish/qualityVeto';
import type { VetoStagesDraft } from './FishQualityVetoStagesEditor';
import type { QualityGroup } from '@/lib/fish/quality';

function draftVetoesToOverview(rows: readonly HoldingVetoDraft[], prefix: string): QualityHoldingVeto[] {
  const result: QualityHoldingVeto[] = [];
  rows.forEach((d, idx) => {
    if (!d.enabled) return;
    const baseMeta = {
      ...(d.activation ? { activation: d.activation } : {}),
      ...(d.mirrorStage ? { mirrorStage: d.mirrorStage } : {}),
    };
    if (d.boxStop) {
      result.push({
        id: `${prefix}-box-${idx}`,
        label: d.choice,
        kind: BOX_STOP_KIND,
        direction: '<=',
        threshold: 0,
        enabled: true,
        boxStop: d.boxStop,
        ...baseMeta,
      });
      return;
    }
    const threshold = d.threshold.trim() ? Number(d.threshold) : NaN;
    if (d.choice === MIRROR_LOSS_REVIEW_KIND && Number.isFinite(threshold)) {
      const lossVal = d.lossThreshold?.value.trim() ? Number(d.lossThreshold.value) : NaN;
      const loss = d.lossThreshold && Number.isFinite(lossVal)
        ? { version: d.lossThreshold.version, unit: d.lossThreshold.unit, value: lossVal }
        : undefined;
      const interval = d.reviewSchedule?.intervalHours.trim() ? Number(d.reviewSchedule.intervalHours) : NaN;
      const schedule = d.reviewSchedule
        ? (Number.isFinite(interval)
            ? { version: MIRROR_REVIEW_SCHEDULE_VERSION, intervalHours: interval, endHours: 12 as const }
            : { version: MIRROR_REVIEW_ONCE_VERSION, intervalHours: null, endHours: 12 as const })
        : undefined;
      result.push({
        id: `${prefix}-mirror-review-${idx}`,
        label: '未镜像盈亏定时终止',
        kind: MIRROR_LOSS_REVIEW_KIND,
        direction: '>=',
        threshold,
        enabled: true,
        mirrorDeadlineVersion: loss?.version === MIRROR_PNL_THRESHOLD_VERSION ? MIRROR_PNL_THRESHOLD_VERSION : d.saved?.mirrorDeadlineVersion,
        ...(loss ? { mirrorLossThreshold: loss } : {}),
        ...(schedule ? { mirrorReviewSchedule: schedule } : {}),
        ...baseMeta,
      });
      return;
    }
    if (d.choice === PAYOFF_STOP_KIND && Number.isFinite(threshold)) {
      result.push({
        id: `${prefix}-payoff-${idx}`,
        label: '盈亏比止盈',
        kind: PAYOFF_STOP_KIND,
        direction: '>=',
        threshold,
        enabled: true,
        ...baseMeta,
      });
      return;
    }
    if (d.choice === LIMITED_STATIC_DRAWDOWN_CHOICE && Number.isFinite(threshold)) {
      result.push({
        id: `${prefix}-limited-static-${idx}`,
        label: '限制静态最大回撤',
        kind: 'static-drawdown',
        direction: '>=',
        threshold,
        enabled: true,
        limitedStaticVersion: LIMITED_STATIC_DRAWDOWN_VETO_VERSION,
        ...baseMeta,
      });
      return;
    }
    if (d.choice.includes(':') && Number.isFinite(threshold)) {
      const [featureId, ...rest] = d.choice.split(':');
      const metric = rest.join(':');
      const snapshot = d.saved?.snapshot ?? {
        featureId,
        featureShort: featureId,
        featureName: featureId,
        definitionKey: '',
        statistic: metric,
        interval: '5m',
        scale: 1,
        unit: '',
        threshold,
        direction: d.direction.startsWith('<') ? '<' as const : '>' as const,
        cutoffMs: 0,
        average: 0,
        cbi2: 0,
        startAverage: 0,
        previousAverage: 0,
      };
      result.push({
        id: `${prefix}-ind-${idx}`,
        label: d.saved?.label ?? d.choice,
        kind: 'indicator',
        metric,
        direction: d.direction,
        threshold,
        enabled: true,
        snapshot,
        ...baseMeta,
      });
      return;
    }
    if (['static-drawdown', 'dynamic-drawdown', 'drop-1m', 'drop-5m'].includes(d.choice) && Number.isFinite(threshold)) {
      result.push({
        id: `${prefix}-${d.choice}-${idx}`,
        label: d.choice,
        kind: d.choice as QualityHoldingVeto['kind'],
        direction: d.direction,
        threshold,
        enabled: true,
        ...baseMeta,
      });
    }
  });
  return result;
}

/** 从编辑页草稿实时构建只读总览输入（纯预览，不修改草稿、不抛校验异常）。 */
export function stopOverviewInputFromDraft(
  plan: Pick<QualityGroup, 'rule' | 'addition' | 'firstEntryVetoes'>,
  draft: {
    vetoes: readonly HoldingVetoDraft[];
    vetoStages: VetoStagesDraft;
    mirror?: { enabled: boolean; gainPct: string; sellPct: string };
    addition: { enabled: boolean; maxRounds: string; repeat: boolean };
  },
): StopOverviewPlanInput {
  const maxRoundsNum = Number(draft.addition.maxRounds);
  const maxRounds = Number.isFinite(maxRoundsNum) && maxRoundsNum >= 1 ? Math.floor(maxRoundsNum) : undefined;
  const vetoStages = draft.vetoStages.enabled
    ? draft.vetoStages.stages
        .map((s, idx) => {
          const n = Number(s.afterAdditions);
          return Number.isInteger(n) && n >= 1
            ? { afterAdditions: n, conditions: draftVetoesToOverview(s.conditions, `stage-${idx}`) }
            : null;
        })
        .filter((s): s is NonNullable<typeof s> => s !== null && s.conditions.length > 0)
    : undefined;
  const mirrorGain = draft.mirror?.gainPct.trim() ? Number(draft.mirror.gainPct) : NaN;
  const mirrorSell = draft.mirror?.sellPct.trim() ? Number(draft.mirror.sellPct) : 50;
  return {
    rule: plan.rule,
    firstEntryVetoes: plan.firstEntryVetoes,
    holdingVetoes: draftVetoesToOverview(draft.vetoes, 'initial'),
    vetoStages,
    vetoStageMode: draft.vetoStages.mode,
    vetoPeakBasis: draft.vetoStages.peakBasis,
    mirrorTakeProfit: draft.mirror && Number.isFinite(mirrorGain)
      ? { enabled: draft.mirror.enabled, gainPct: mirrorGain, sellPct: Number.isFinite(mirrorSell) ? mirrorSell : 50 }
      : undefined,
    addition: plan.addition
      ? { ...plan.addition, enabled: draft.addition.enabled, maxRounds, repeat: draft.addition.repeat }
      : ({ enabled: draft.addition.enabled, maxRounds, repeat: draft.addition.repeat } as QualityGroup['addition']),
  };
}

function EntryItem({ entry }: { entry: StopOverviewEntry }) {
  const shadowed = !!entry.shadowedBy;
  return (
    <div
      data-testid={`stop-overview-entry-${entry.channel}`}
      data-shadowed={shadowed ? 'true' : undefined}
      className={`rounded border px-2 py-1 text-[10.5px] leading-snug ${
        shadowed
          ? 'border-amber-500/60 bg-amber-500/10'
          : entry.isTightestInGroup
            ? 'border-emerald-500/35 bg-emerald-500/[0.06]'
            : 'border-border/60 bg-background/80'
      }`}
    >
      <div className="flex flex-wrap items-center gap-1">
        <span className={`font-medium ${shadowed ? 'line-through opacity-75' : ''}`}>{entry.originLabel}</span>
        {entry.guardVersionTag && (
          <span
            className={`rounded px-1 py-0.2 text-[9.5px] font-medium ${
              entry.guardVersionTag === '20261112 回踩版'
                ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                : 'bg-muted text-muted-foreground'
            }`}
          >
            {entry.guardVersionTag}
          </span>
        )}
        {entry.guardRegime === 'trend' && (
          <span className="rounded bg-emerald-500/10 px-1 py-0.2 text-[9.5px] text-emerald-700 dark:text-emerald-300">
            仅上涨态实线
          </span>
        )}
        {entry.coexistsWithInitial && (
          <span className="rounded bg-sky-500/15 px-1 py-0.2 text-[9.5px] font-medium text-sky-700 dark:text-sky-300">
            与初始规则并存
          </span>
        )}
        {entry.isTightestInGroup && !shadowed && (
          <span className="rounded bg-emerald-500/15 px-1 py-0.2 text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">
            最紧 · 最先触发
          </span>
        )}
      </div>
      <div className={`mt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground ${shadowed ? 'line-through opacity-75' : ''}`}>
        {entry.shortSpec}
      </div>
      {entry.shadowedBy && (
        <p className="mt-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300" data-testid="stop-overview-shadowed-note">
          该规则在此阶段不会先触发，已被「{entry.shadowedBy.originLabel}（{entry.shadowedBy.shortSpec}）」覆盖
        </p>
      )}
    </div>
  );
}

function StageRow({ stage }: { stage: StopOverviewStage }) {
  return (
    <div className="rounded-md border border-border/60 bg-muted/[0.15] p-2" data-testid={`stop-overview-stage-${stage.key}`}>
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium">{stage.label}</span>
        {stage.hasVersionCoexistence && (
          <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[9.5px] text-violet-700 dark:text-violet-300">
            v1 与 20261112 回踩版并存兜底
          </span>
        )}
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <div className="space-y-1">
          <p className="text-[10px] font-medium text-muted-foreground">常规通道（箱体 / 防守线）</p>
          {stage.regular.length ? (
            stage.regular.map(entry => <EntryItem key={entry.id} entry={entry} />)
          ) : (
            <p className="text-[10px] text-muted-foreground/70">未启用</p>
          )}
        </div>
        <div className="space-y-1">
          <p className="text-[10px] font-medium text-muted-foreground">急拉通道</p>
          {stage.impulse.length ? (
            stage.impulse.map(entry => <EntryItem key={entry.id} entry={entry} />)
          ) : (
            <p className="text-[10px] text-muted-foreground/70">未启用</p>
          )}
        </div>
      </div>
    </div>
  );
}

function AdditionRoundsTable({ rounds }: { rounds: readonly AdditionRoundComparison[] }) {
  if (!rounds.length) return null;
  return (
    <div className="space-y-1.5 rounded-md border border-border/60 bg-background/70 p-2" data-testid="quality-addition-rounds-table">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-[11px] font-medium">加仓多轮参数核对表（共 {rounds.length} 轮）</h5>
        <span className="text-[10px] text-muted-foreground">
          执行以 <code className="font-mono">addition.rounds[]</code> 逐轮配置为准，请勿被顶层兼容字段误导
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[10px]">
          <thead>
            <tr className="border-b border-border/60 text-muted-foreground">
              <th className="py-1 pr-2 font-medium whitespace-nowrap">轮次</th>
              <th className="py-1 pr-2 font-medium whitespace-nowrap">防守线版本</th>
              <th className="py-1 pr-2 font-medium whitespace-nowrap">位置与冗余</th>
              <th className="py-1 pr-2 font-medium whitespace-nowrap">急拉冗余</th>
              <th className="py-1 pr-2 font-medium whitespace-nowrap">独有/启用否决</th>
              <th className="py-1 font-medium whitespace-nowrap">前置条件</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {rounds.map(r => (
              <tr key={r.round} className={r.diffFromRound1.length ? 'bg-violet-500/[0.04]' : undefined}>
                <td className="py-1 pr-2 font-mono font-medium whitespace-nowrap">
                  第 {r.round} 轮
                  {r.diffFromRound1.length > 0 && (
                    <span className="ml-1 rounded bg-violet-500/15 px-1 text-[9px] text-violet-700 dark:text-violet-300" title={r.diffFromRound1.join('；')}>
                      有差异
                    </span>
                  )}
                </td>
                <td className="py-1 pr-2 whitespace-nowrap">
                  {r.guardVersionTag ? (
                    <span className={`rounded px-1 py-0.5 text-[9.5px] ${r.guardVersionTag === '20261112 回踩版' ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300' : 'bg-muted text-muted-foreground'}`}>
                      {r.guardVersionTag}
                    </span>
                  ) : '—'}
                </td>
                <td className="py-1 pr-2 font-mono tabular-nums">{r.positionSummary}</td>
                <td className="py-1 pr-2 font-mono tabular-nums">{r.impulseSummary}</td>
                <td className="py-1 pr-2">{r.vetoesSummary}</td>
                <td className="py-1">{r.prerequisitesSummary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function FishQualityStopOverview({
  plan,
  compact = false,
}: {
  plan: StopOverviewPlanInput;
  compact?: boolean;
}) {
  const summary = useMemo(() => analyzePlanStopOverview(plan), [plan]);
  if (!summary.hasAnyContent) return null;

  const highWarnings = summary.warnings.filter(w => w.severity === 'high');
  const mediumWarnings = summary.warnings.filter(w => w.severity === 'medium');
  const infoWarnings = summary.warnings.filter(w => w.severity === 'info');

  return (
    <section
      className="space-y-2 rounded-lg border border-border/70 bg-muted/[0.12] p-3"
      data-testid="quality-stop-overview"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-medium">各阶段实际生效箱体 / 急拉止损线与规则核对总览</h4>
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
          只读提示 · 不拦截保存
        </span>
        {highWarnings.length > 0 && (
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
            重要冲突 / 警告 {highWarnings.length} 处
          </span>
        )}
        {mediumWarnings.length > 0 && (
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
            防呆提醒 {mediumWarnings.length} 处
          </span>
        )}
      </div>

      {summary.warnings.length > 0 && (
        <div className="space-y-1" data-testid="quality-stop-overview-warnings">
          {highWarnings.map((w, i) => (
            <div
              key={`h-${i}`}
              className="flex items-start gap-1.5 rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-[10.5px] text-amber-800 dark:text-amber-200"
            >
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w.message}</span>
            </div>
          ))}
          {mediumWarnings.map((w, i) => (
            <div
              key={`m-${i}`}
              className="flex items-start gap-1.5 rounded border border-amber-500/35 bg-amber-500/[0.06] px-2 py-1 text-[10.5px] text-amber-800 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w.message}</span>
            </div>
          ))}
          {infoWarnings.map((w, i) => (
            <div
              key={`i-${i}`}
              className="flex items-start gap-1.5 rounded border border-sky-500/35 bg-sky-500/[0.07] px-2 py-1 text-[10.5px] text-sky-800 dark:text-sky-200"
            >
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w.message}</span>
            </div>
          ))}
        </div>
      )}

      {summary.hasAnyBoxStop && (compact ? (
        <details open={highWarnings.length > 0 || mediumWarnings.length > 0}>
          <summary className="cursor-pointer text-[11px] text-primary">
            展开查看全部 {summary.stages.length} 个阶段止损线明细
          </summary>
          <div className="mt-2 space-y-2">
            {summary.stages.map(stage => (
              <StageRow key={stage.key} stage={stage} />
            ))}
          </div>
        </details>
      ) : (
        <div className="space-y-2">
          {summary.stages.map(stage => (
            <StageRow key={stage.key} stage={stage} />
          ))}
        </div>
      ))}

      {summary.additionRounds.length > 0 && (compact ? (
        <details>
          <summary className="cursor-pointer text-[11px] text-primary">
            展开加仓多轮参数核对表（{summary.additionRounds.length} 轮）
          </summary>
          <div className="mt-2">
            <AdditionRoundsTable rounds={summary.additionRounds} />
          </div>
        </details>
      ) : (
        <AdditionRoundsTable rounds={summary.additionRounds} />
      ))}
    </section>
  );
}
