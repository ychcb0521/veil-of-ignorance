import type { FishMemberResult } from './intersection';
import type { FishWickRejection } from './downwardWick';

/** Market order follows first result, not first wick. A retry can replace a member. */
export class WickProgress {
  private readonly rank = new Map<string, number>();
  private readonly rejected = new Set<string>();
  private readonly evidence = new Map<number, FishWickRejection>();
  private readonly ordered: number[] = [];
  private readonly snapshot: FishWickRejection[] = [];

  update(key: string, members: ReadonlyMap<number, FishMemberResult>, single = false) {
    const index = this.rank.get(key) ?? this.rank.size;
    this.rank.set(key, index);
    let wick = false, detail: FishWickRejection | undefined;
    for (const result of members.values()) {
      if (result.outcome === 'wick') wick = true;
      if (single || result.outcome === 'wick') detail ??= result.wick;
      if (detail) break;
    }
    if (wick) this.rejected.add(key);
    else this.rejected.delete(key);
    if (this.evidence.get(index) === detail) return;
    // Binary insertion also handles late evidence and overwriting a prior result.
    let lo=0, hi=this.ordered.length;
    while (lo<hi) {
      const mid=Math.floor((lo+hi)/2);
      if (this.ordered[mid]<index) lo=mid+1;
      else hi=mid;
    }
    if (detail) {
      if (this.ordered[lo]!==index) {
        this.ordered.splice(lo,0,index);
        this.snapshot.splice(lo,0,detail);
      } else this.snapshot[lo]=detail;
      this.evidence.set(index,detail);
    } else {
      this.evidence.delete(index);
      this.ordered.splice(lo,1);
      this.snapshot.splice(lo,1);
    }
  }

  get count() { return this.rejected.size; }
  get details() { return this.snapshot.slice(); }
}
