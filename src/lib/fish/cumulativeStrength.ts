export const signedSums = [
  {mode:'positiveSum',label:'累积纯正值',visibility:'showPositiveSum',suffix:'POS_SUM'},
  {mode:'negativeSum',label:'累积纯负值',visibility:'showNegativeSum',suffix:'NEG_SUM'},
  {mode:'positiveRatio',label:'正负比',visibility:'showPositiveRatio',suffix:'POS_RATIO'},
] as const;
export type StrengthMode = 'net' | 'positive' | 'absolute' | typeof signedSums[number]['mode'];
export interface StrengthRank {rank:number;total:number;percentile:number}

/** Rolling totals ending at each supplied closed bar. No forward fill. */
export function cumulativeStrength(
  values:readonly (number|null|undefined)[], intervalMs:number, hours:number, mode:StrengthMode,
  closeTimes?:readonly number[],
):(number|null)[] {
  const result = new Array<number|null>(values.length).fill(null);
  const span = Math.round(hours * 3_600_000);
  if (!Number.isSafeInteger(intervalMs) || intervalMs <= 0 || !Number.isSafeInteger(span) || span <= 0 ||
      (closeTimes && closeTimes.length !== values.length)) return result;
  // Signed sums count closes in (end - span, end]. Legacy modes integrate indicator-hours.
  if (mode === 'positiveRatio') {
    const pos = cumulativeStrength(values, intervalMs, hours, 'positiveSum', closeTimes);
    const neg = cumulativeStrength(values, intervalMs, hours, 'negativeSum', closeTimes);
    return pos.map((p,i) => {
      const n = neg[i];
      if (p == null || n == null || n >= 0) return null;
      const ratio = p / -n;
      return Number.isFinite(ratio) ? ratio : null;
    });
  }
  const discrete = mode === 'positiveSum' || mode === 'negativeSum';
  const full = discrete ? Math.ceil(span / intervalMs) : Math.floor(span / intervalMs);
  const partial = discrete ? 0 : span % intervalMs;
  const needed = full + Number(partial > 0);
  const transform = (v:number) => mode === 'net' ? v : mode === 'negativeSum' ? Math.min(v,0) : mode === 'absolute' ? Math.abs(v) : Math.max(v,0);
  let sum = 0, correction = 0, length = 0, lastContribution = -1;
  // Compensate both insertions and removals so large expired values don't erase smaller observations.
  function add(x:number) {
    const next = sum + x;
    correction += Math.abs(sum) >= Math.abs(x) ? (sum-next)+x : (x-next)+sum;
    sum = next;
  }
  for (let i=0;i<values.length;i++) {
    const v = values[i];
    if (v == null || !Number.isFinite(v) || (closeTimes && !Number.isFinite(closeTimes[i]))) {
      sum = correction = length = 0;
      continue;
    }
    if (closeTimes && length && closeTimes[i] - closeTimes[i-1] !== intervalMs) sum = correction = length = 0;
    if (full) {
      if (length >= full) add(-transform(values[i-full]!));
      const contribution = transform(v);
      add(contribution);
      // Once the last signed sample expires, no rounding residue can become a denominator.
      if (discrete) {
        if (contribution !== 0) lastContribution = i;
        if (lastContribution <= i-full) sum = correction = 0;
      }
    }
    if (++length < needed) continue;
    const edge = partial ? transform(values[i-full]!) * partial : 0;
    const value = discrete ? sum + correction : ((sum + correction)*intervalMs + edge)/3_600_000;
    if (Number.isFinite(value)) result[i] = value;
  }
  return result;
}

/** One market and closed timestamp per call. Equal values share the highest tied rank. */
export function rankStrength(values:ReadonlyMap<string,number>):Map<string,StrengthRank> {
  const entries = [...values].filter(([,v])=>Number.isFinite(v)).sort((a,b)=>b[1]-a[1]);
  const total = entries.length, ranks = new Map<string,StrengthRank>();
  let first = 0;
  for (let i=0;i<total;i++) {
    if (i && entries[i][1] !== entries[i-1][1]) first = i;
    ranks.set(entries[i][0],{rank:first+1,total,percentile:100*(total-first)/total});
  }
  return ranks;
}

export function rankChange(previous:number,current:number) { return previous-current; }
