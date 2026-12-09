import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { FishQualityBoxStopEditor } from '@/components/FishQualityBoxStopEditor';
import { FishQualityStopOverview } from '@/components/FishQualityStopOverview';
import { FishMirrorLossReviewFields } from '@/components/FishMirrorLossReviewFields';
import { MIRROR_LOSS_REVIEW_KIND, MIRROR_PNL_THRESHOLD_VERSION, MIRROR_REVIEW_SCHEDULE_VERSION } from '@/lib/fish/qualityMirrorLossReview';
import { DBL5_GUARD_VERSION, DBL5_RETEST_GUARD_VERSION, dbl5GuardVersion } from '@/lib/dbl5m';
import { DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION } from '@/lib/dbl5GuardPlus';
import { selectStructureGuardVersion } from '@/lib/fish/boxAlgorithmVersions';
import {
  BOX_STOP_KIND,
  defaultBoxStop,
  freezeBoxStop,
  selectBoxStopChannels,
  selectBoxStopReference,
  validateBoxStop,
  type BoxStopRule,
} from '@/lib/fish/qualityBoxStop';
import { holdingVetoDraft, parseHoldingVetoDraft } from '@/lib/fish/qualityFilters';
import { makeDbl5Sell } from '@/lib/fish/qualityDbl5Sell';
import { POST_MIRROR_PROTECTION_VERSION } from '@/lib/fish/qualityPostMirrorProtection';

describe('FishQualityBoxStopEditor impulseBufferAtr=0 & guard version isolation', () => {
  it('accepts 0 and 0.001 for impulseBufferAtr and keeps regular guard version isolated across channel edits', () => {
    const base = defaultBoxStop();
    const initial = selectBoxStopChannels({
      regular: {
        enabled: true,
        rule: freezeBoxStop({
          ...base,
          structure: selectStructureGuardVersion(
            { ...base.structure, kSource: 'guard', buffer: 0.6, bufferUnit: 'atr' },
            DBL5_RETEST_GUARD_VERSION,
          ),
        }),
      },
      impulse: {
        enabled: true,
        rule: freezeBoxStop({
          ...selectBoxStopReference(base, 'impulse1115'),
          structure: { ...selectBoxStopReference(base, 'impulse1115').structure, buffer: 0.6, bufferUnit: 'atr' },
        }),
      },
    });

    let latest: BoxStopRule = initial;
    function Harness() {
      const [rule, setRule] = useState<BoxStopRule>(initial);
      return (
        <FishQualityBoxStopEditor
          rule={rule}
          onChange={next => {
            latest = next;
            setRule(next);
          }}
          disabled={false}
          prefix="测试 "
          definitions={[]}
        />
      );
    }

    render(<Harness />);

    const impulseBufferInput = screen.getByLabelText('测试 急拉线 急拉线向下缓冲（ATR 倍数）') as HTMLInputElement;
    // 输入 0：合法保留，不回退到默认值 0.5
    fireEvent.change(impulseBufferInput, { target: { value: '0' } });
    expect(impulseBufferInput.value).toBe('0');
    expect(latest.channels?.impulse.rule.reference).toMatchObject({
      kind: 'impulse1115',
      version: DBL5_GUARD_PLUS_CONFIGURABLE_K_VERSION,
      impulseBufferAtr: 0,
    });
    expect(() => validateBoxStop(latest)).not.toThrow();

    // 序列化往返保留 0
    const parsed = parseHoldingVetoDraft(
      holdingVetoDraft([
        { id: 'v1', label: 'box', kind: BOX_STOP_KIND, direction: '<=', threshold: 0, enabled: true, boxStop: latest },
      ]),
    );
    expect(parsed[0].boxStop?.channels?.impulse.rule.reference).toMatchObject({ impulseBufferAtr: 0 });

    // 输入 0.001：完整保留且不丢失精度
    fireEvent.change(impulseBufferInput, { target: { value: '0.001' } });
    expect(impulseBufferInput.value).toBe('0.001');
    expect(latest.channels?.impulse.rule.reference).toMatchObject({ impulseBufferAtr: 0.001 });

    // 常规通道的 20261112 回踩版未受急拉通道编辑影响
    expect(dbl5GuardVersion(latest.channels?.regular.rule.structure.definition.DBL5_config)).toBe(DBL5_RETEST_GUARD_VERSION);
    expect(dbl5GuardVersion(latest.channels?.impulse.rule.structure.definition.DBL5_config)).toBe(DBL5_GUARD_VERSION);

    // 常规通道支持独立选择 guardRegime = 'trend'（仅上涨态实线）并保存通过校验
    const regimeSelect = screen.getByLabelText('测试 非急拉线 防守线类型') as HTMLSelectElement;
    fireEvent.change(regimeSelect, { target: { value: 'trend' } });
    expect(latest.channels?.regular.rule.guardRegime).toBe('trend');
    expect(() => validateBoxStop(latest)).not.toThrow();
    const parsedTrend = parseHoldingVetoDraft(
      holdingVetoDraft([
        { id: 'v2', label: 'box', kind: BOX_STOP_KIND, direction: '<=', threshold: 0, enabled: true, boxStop: latest },
      ]),
    );
    expect(parsedTrend[0].boxStop?.channels?.regular.rule.guardRegime).toBe('trend');
  });

  it('highlights positive progress check in FishMirrorLossReviewFields for v6 positive threshold', () => {
    render(
      <FishMirrorLossReviewFields
        label="测试 "
        draft={{
          choice: MIRROR_LOSS_REVIEW_KIND,
          direction: '>=',
          threshold: '2',
          enabled: true,
          lossThreshold: { version: MIRROR_PNL_THRESHOLD_VERSION, unit: 'percent', value: '2.5' },
          reviewSchedule: { version: MIRROR_REVIEW_SCHEDULE_VERSION, intervalHours: '0.5', endHours: 12 },
        }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByTestId('mirror-review-positive-progress-note').textContent).toContain('正收益进度考核：未镜像且浮盈低于 +2.5% 即市价清仓');
  });
});

describe('FishQualityStopOverview UI', () => {
  it('renders shadowed warning, stage loosening alert, overlay coexistence badge, and guard version badges', () => {
    const main = makeDbl5Sell('sell-dbl5-guard+impulse1115', 0.75, [], undefined, 1.2);
    const base = defaultBoxStop();
    const dual = (regularAtr: number, impulseAtr: number, guardVersion: typeof DBL5_GUARD_VERSION | typeof DBL5_RETEST_GUARD_VERSION) =>
      selectBoxStopChannels({
        regular: {
          enabled: true,
          rule: freezeBoxStop({
            ...base,
            structure: selectStructureGuardVersion(
              { ...base.structure, kSource: 'guard', buffer: regularAtr, bufferUnit: 'atr' },
              guardVersion,
            ),
          }),
        },
        impulse: {
          enabled: true,
          rule: freezeBoxStop({
            ...selectBoxStopReference(base, 'impulse1115'),
            structure: { ...selectBoxStopReference(base, 'impulse1115').structure, buffer: impulseAtr, bufferUnit: 'atr' },
          }),
        },
      });

    render(
      <FishQualityStopOverview
        plan={{
          rule: main.rule,
          holdingVetoes: [
            {
              id: 'full',
              label: '全程',
              kind: BOX_STOP_KIND,
              direction: '<=',
              threshold: 0,
              enabled: true,
              boxStop: dual(0.75, 0.75, DBL5_GUARD_VERSION),
            },
          ],
          vetoStageMode: 'overlay',
          addition: { enabled: true, maxRounds: 5, repeat: true } as never,
          vetoStages: [
            {
              afterAdditions: 4,
              conditions: [
                {
                  id: 's4',
                  label: 's4',
                  kind: BOX_STOP_KIND,
                  direction: '<=',
                  threshold: 0,
                  enabled: true,
                  activation: POST_MIRROR_PROTECTION_VERSION,
                  boxStop: dual(0.6, 0.6, DBL5_GUARD_VERSION),
                },
              ],
            },
            {
              afterAdditions: 5,
              conditions: [
                {
                  id: 's5',
                  label: 's5',
                  kind: BOX_STOP_KIND,
                  direction: '<=',
                  threshold: 0,
                  enabled: true,
                  activation: POST_MIRROR_PROTECTION_VERSION,
                  boxStop: dual(0.6, 0.7, DBL5_RETEST_GUARD_VERSION),
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(screen.getByTestId('quality-stop-overview')).toBeTruthy();
    expect(screen.getAllByText(/不会先触发，已被/).length).toBeGreaterThan(0);
    expect(screen.getByText(/加仓分段放宽提醒/)).toBeTruthy();
    expect(screen.getAllByText('与初始规则并存').length).toBeGreaterThan(0);
    expect(screen.getAllByText('20261112 回踩版').length).toBeGreaterThan(0);
    expect(screen.getByText('v1 与 20261112 回踩版并存兜底')).toBeTruthy();
  });
});
