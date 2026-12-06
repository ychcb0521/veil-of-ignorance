/**
 * 本机执行端尚未取得交易许可时，在页面上说明原因与处理办法。
 * 【用户要求】2026-12-07 两站都显示「开仓已暂停」，点「恢复开仓和加仓」没反应：执行端启动对账遇到币安限流后拒绝一切交易，
 * 但页面不显示原因。
 */
export interface UsdtHandoffState { stage: string; authorized: boolean; issue?: string }

export function usdtHandoffBlockedText(handoff: UsdtHandoffState): string {
  if (handoff.authorized) return '';
  const reason = handoff.issue ? '（' + handoff.issue + '）' : '';
  if (handoff.stage === 'active') return handoff.issue
    ? '执行端启动对账未通过' + reason + '。通过前不开仓、不加仓，恢复按钮也不生效。'
      + '若长时间不恢复：在本机 PowerShell 依次运行 handoff.mjs freeze 与 handoff.mjs resume（不下单、不撤单）。'
    : '执行端正在启动对账，完成前不开仓、不加仓。';
  if (handoff.stage === 'frozen') return '执行权已冻结' + reason
    + '，不开仓、不加仓。确认执行权未交给其他设备后，在本机运行 handoff.mjs resume（或开关菜单 R→4）重新对账后恢复。';
  return '本机执行端当前没有执行权（' + handoff.stage + '）' + reason + '，不开仓、不加仓。';
}
