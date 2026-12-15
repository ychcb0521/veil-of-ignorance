/**
 * 把执行端／浏览器的底层网络报错翻成中文说明。
 * 【用户要求】2026-12-07 实盘持仓处只显示红字「fetch failed」，看不出是什么状态。
 * - Node 的「fetch failed」：本机执行端经代理 127.0.0.1:10808 连币安失败（代理没开、节点断开或网络中断）。
 * - 浏览器的「Failed to fetch」：网页连不上本机执行端（执行端没在运行或端口被拦）。
 * - 【用户要求】2026-12-07 币安限频（HTTP 429/418、代码 -1003）：同一出口 IP 的请求太多（捕捞扫描与执行端共用额度），
 *   属暂时状态，执行端到点自动恢复；不再按报错红字显示。
 */
export function usdtIssueText(issue: string | undefined): string | undefined {
  if (!issue) return issue;
  const text = issue.trim();
  if (/^fetch failed\b|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|UND_ERR|EAI_AGAIN/i.test(text))
    return '本机执行端连不上币安（多半是本机代理 127.0.0.1:10808 没开或节点断开），执行端会自动重试；币安上已挂的止损、止盈单不受影响';
  if (/^(TypeError: )?Failed to fetch$|NetworkError|Load failed/i.test(text))
    return '网页连不上本机执行端（执行端可能没在运行），请核对执行端是否在后台运行';
  if (/HTTP 4(?:29|18)|-1003\b|Too many requests|request weight/i.test(text))
    return USDT_RATE_LIMIT_TEXT;
  return issue;
}

export const USDT_RATE_LIMIT_TEXT = '币安限频：本机出口 IP 的请求暂时过多（捕捞扫描和执行端共用币安的请求额度），执行端会稍后自动重试；止损、止盈单不受影响';
// Only a superseded list is eligible. A conflicting stop receipt is a hard failure.
export const USDT_LIST_SUPERSEDED = '币安较早的持仓或止损清单已过时，等待重新核验';
export const USDT_LINK_RECHECK = '正在重新核验本机连接，实盘开仓暂缓';
export const USDT_LIST_RECHECK = '正在重新核验币安持仓和止损清单，旧数据暂不可用';
export const USDT_LIST_CACHED = '持仓与止损核验中，仅显示上次结果';
export const isUsdtTransientIssue = (issue: string | undefined) => issue === USDT_RATE_LIMIT_TEXT || issue === USDT_LIST_RECHECK || issue === USDT_LIST_CACHED;
