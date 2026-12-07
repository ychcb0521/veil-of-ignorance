/** 【用户要求】2026-12-07「页面上的文字太多了」：同一原因的多笔持仓合并成一行「原因：合约、合约」。 */
export function groupSymbolIssues(items: readonly { symbol: string; text: string }[]): string | undefined {
  const groups = new Map<string, string[]>();
  for (const { symbol, text } of items) {
    const symbols = groups.get(text) ?? [];
    if (!symbols.includes(symbol)) symbols.push(symbol);
    groups.set(text, symbols);
  }
  return [...groups].map(([text, symbols]) => text + '：' + symbols.join('、')).join('；') || undefined;
}
