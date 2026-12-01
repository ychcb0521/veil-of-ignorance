import { describe, expect, it } from 'vitest';
import { recentMissedEntries } from '../usdtMissedEntries';
import type { UsdtFollowCampaign, UsdtFollowStatus } from '../usdtFollow';

const status = (n: number, symbol = 'S' + n): UsdtFollowStatus => ({
  id: String(n), symbol, state: 'ignored', issue: '缺少可核验的首仓止损价或交易所保护接口，已跳过实盘开仓',
});
const reports = (rows: UsdtFollowStatus[]) => rows.map(s => ({ ...s, issue: s.issue! }));
describe('最近未触发实盘', () => {
  it('shows pre-executor admission times and keeps missing receipts unknown', () => {
    const campaign = {id:'late',admittedAt:122000, frozenMonitor:{admission:{record:{sample:{source:{instantCapture:{at:1000}}}},
      round:{liveClaimedAt:120500,liveConfirmedAt:122000}}}} as UsdtFollowCampaign;
    const [row]=recentMissedEntries([{id:'late',symbol:'AAVEUSDT',issue:'首次捕到至直接入选超过 2 分钟，未提交首仓'}],[],[campaign]);
    expect(row.trace).toEqual({capturedAt:1000,claimedAt:120500,admittedAt:122000,decidedAt:122000});
    expect(row.trace?.receivedAt).toBeUndefined();
  });
  it('保留最新十个不同标的，重复回报不会占位，旧版无时间戳时沿用账本顺序', () => {
    const rows = Array.from({length:12}, (_, i) => status(i));
    rows.push(status(12, 'S5'));
    const result = recentMissedEntries(reports(rows), rows, []);
    expect(result.map(r=>r.id)).toEqual(['12','11','10','9','8','7','6','4','3','2']);
    expect(result[0].solution).toContain('止损价');
  });
  it('将网页提前跳过的信号按实际入选时间插入，排除未决、部分成交及平仓问题', () => {
    const rows: UsdtFollowStatus[] = [status(1),{...status(2),state:'blocked',issue:'原委托仍待核对'},
      {...status(3),state:'ignored',quantity:1},{...status(4),state:'closed',issue:'平仓未成交'}];
    const local = {...status(5),issue:'首次捕到至筛选确认超过 2 分钟，未提交首仓'};
    const campaigns = [{id:'1',admittedAt:100},{id:'5',admittedAt:50}] as UsdtFollowCampaign[];
    expect(recentMissedEntries(reports([...rows,local]),rows,campaigns).map(r=>r.id)).toEqual(['1','5']);
  });
});
