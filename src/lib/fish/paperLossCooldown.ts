export const PAPER_LOSS_COOLDOWN = 'same-symbol-net-loss-24h-v1';
export const LOSS_WINDOW = 86400000;
type Source = {symbol:string; binanceSymbol?:string; exchange?:string};
function instrument(source:Source) {
  const exchange = source.exchange ?? 'binance';
  const symbol = exchange === 'binance' ? source.binanceSymbol || source.symbol : source.symbol;
  return exchange + '/' + symbol.toUpperCase();
}
export function recentPaperClose(source:Source, previous:Source, close:number | undefined, scan:number) {
  return close != null && close <= scan && scan - close < LOSS_WINDOW && instrument(source) === instrument(previous);
}
export function settledLoss(settled:boolean, total:number | null | undefined) {
  if (!settled || total == null || !Number.isFinite(total)) throw Error('同币平仓净盈亏待核实，跳过开仓');
  return total < 0;
}
