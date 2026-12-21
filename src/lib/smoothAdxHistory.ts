// Volume uses two rolling windows followed by a single Wilder smoother.
// The ATR direction has its own pair of Wilder smoothers, in parallel.
export function smoothAdxHistory(n:number, s:number, minutes:number) {
  const day = Math.max(1, Math.round(1440/minutes));
  const tail = (size:number) => size>1 ? Math.ceil(-32*Math.LN2/Math.log1p(-1/size)) : 0;
  return Math.max(2*(n+tail(n))-1, Math.max(n,day)-1 + day-1 + s-1 + tail(s), n+s-1+tail(s));
}
