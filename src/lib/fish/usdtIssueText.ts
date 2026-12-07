/**
 * 把执行端／浏览器的底层网络报错翻成中文说明。
 * 【用户要求】2026-12-07 实盘持仓处只显示红字「fetch failed」，看不出是什么状态。
 * - Node 的「fetch failed」：本机执行端经代理 127.0.0.1:10808 连币安失败（代理没开、节点断开或网络中断）。
 * - 浏览器的「Failed to fetch」：网页连不上本机执行端（执行端没在运行或端口被拦）。
 */
export function usdtIssueText(issue: string | undefined): string | undefined {
  if (!issue) return issue;
  const text = issue.trim();
  if (/^fetch failed\b|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|UND_ERR|EAI_AGAIN/i.test(text))
    return '本机执行端连不上币安（多半是本机代理 127.0.0.1:10808 没开或节点断开），执行端会自动重试；币安上已挂的止损、止盈单不受影响';
  if (/^(TypeError: )?Failed to fetch$|NetworkError|Load failed/i.test(text))
    return '网页连不上本机执行端（执行端可能没在运行），请核对执行端是否在后台运行';
  return issue;
}
