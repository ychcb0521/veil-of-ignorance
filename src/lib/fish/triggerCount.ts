export const COUNT_VERSION = 'independent-trigger-v1';
export interface Counted { triggerCount?: { version: typeof COUNT_VERSION; n: number } }

export function requiredCount(rule: Counted): number {
  const c = rule.triggerCount;
  if (c === undefined) return 1;
  if (c?.version !== COUNT_VERSION || !Number.isSafeInteger(c.n) || c.n < 2)
    throw Error('触发次数或计数版本无效');
  return c.n;
}

export function triggerFields(value?: string): Counted {
  if (value === undefined || Number(value) === 1) return {};
  const rule = { triggerCount: { version: COUNT_VERSION, n: Number(value) } } as const;
  requiredCount(rule);
  return rule;
}

type Reading = {at: number; hits: number; active: boolean};
export type TriggerState = Record<string, Reading>;

// Persist only transitions up to the actual settlement boundary. A competing
// exit or addition can shorten the window after an indicator has been scanned.
export class TriggerCounts {
  private readonly changes = new Map<string, Reading[]>();
  constructor(private readonly prior: TriggerState = {}) {}
  met(rule: Counted, key: string, at: number, active: boolean): boolean {
    const n = requiredCount(rule);
    if (n === 1) return active;
    const history = this.changes.get(key) ?? [];
    const last = history.at(-1) ?? this.prior[key];
    if (last && at <= last.at) return last.active && last.hits >= n;
    const hits = (last?.hits ?? 0) + Number(active && !last?.active);
    if (active !== (last?.active ?? false)) {
      history.push({at,hits,active});
      this.changes.set(key,history);
    }
    return active && hits >= n;
  }
  snapshot(end: number): {triggerCounts?: TriggerState} {
    const result = {...this.prior};
    for (const [key, readings] of this.changes) {
      for (const reading of readings) if (reading.at <= end) result[key] = reading;
    }
    return Object.keys(result).length ? {triggerCounts: result} : {};
  }
}
