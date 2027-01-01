export const PAPER_LOSS_COOLDOWN = 'same-symbol-net-loss-36h-v1';
export type PaperLossCooldown = typeof PAPER_LOSS_COOLDOWN | 'same-symbol-net-loss-24h-v1';
export function cooldownHours(rule?:PaperLossCooldown){
  return rule===PAPER_LOSS_COOLDOWN ? 36 : rule==='same-symbol-net-loss-24h-v1' ? 24 : undefined;
}
type Source = {symbol:string; binanceSymbol?:string; exchange?:string};
function instrument(source:Source) {
  const exchange = source.exchange ?? 'binance';
  const symbol = exchange === 'binance' ? source.binanceSymbol || source.symbol : source.symbol;
  return exchange + '/' + symbol.toUpperCase();
}
export function recentPaperClose(source:Source, previous:Source, close:number | undefined, scan:number,hours:24|36=36) {
  return close != null && close <= scan && scan - close < hours*3600000 && instrument(source) === instrument(previous);
}
export function settledLoss(settled:boolean, total:number | null | undefined) {
  if (!settled || total == null || !Number.isFinite(total)) throw Error('同币平仓净盈亏待核实，跳过开仓');
  return total < 0;
}
