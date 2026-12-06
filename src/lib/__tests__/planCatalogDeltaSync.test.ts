import { beforeEach, expect, it, vi } from 'vitest';
import { __resetSimStateSyncForTests, pushSimStateImmediately } from '@/lib/simStateSync';
import { batchBySize, localWins, remoteNewer, syncPlanCatalogDelta } from '@/lib/planCatalogDeltaSync';
import { mergeQualityPlanCatalogValues } from '@/lib/qualityPlanCatalogMerge';

type Entry = { id: string; updatedAt: number; deleted?: boolean; name?: string; plan?: unknown };
const cloud = vi.hoisted(() => ({
  value: undefined as Entry[] | undefined, updatedAt: '2026-11-24T02:42:23.972Z', missing: false,
  calls: [] as { name: string; args: Record<string, unknown> }[], fullWrites: 0,
}));
vi.mock('@/integrations/supabase/client', () => {
  const done = <T>(value: T) => { const promise = Promise.resolve(value); return Object.assign(promise, { abortSignal: () => promise }); };
  return { supabase: {
    rpc(name: string, args: Record<string, unknown>) {
      cloud.calls.push({ name, args });
      if (cloud.missing) return done({ error: { code: 'PGRST202', message: 'Could not find the function' }, data: null });
      if (name === 'quality_plan_catalog_index_v1') return done({ error: null, data: cloud.value ? {
        updated_at: cloud.updatedAt, items: cloud.value.map(e => ({ id: e.id, updatedAt: e.updatedAt, deleted: e.deleted === true })) } : null });
      if (name === 'quality_plan_catalog_items_v1') return done({ error: null, data: (cloud.value ?? []).filter(e => (args.ids as string[]).includes(e.id)) });
      // The server applies the same rule as mergeQualityPlanCatalogValues(submitted, cloud).
      const merged = mergeQualityPlanCatalogValues(args.items, cloud.value ?? []) as Entry[];
      cloud.value = merged; cloud.updatedAt = new Date(Date.parse(cloud.updatedAt) + 1).toISOString();
      return done({ error: null, data: { updated_at: cloud.updatedAt, changed: true } });
    },
    from() {
      cloud.fullWrites++;
      const query: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'update', 'upsert', 'abortSignal']) query[method] = () => query;
      query.maybeSingle = async () => ({ error: null, data: cloud.value ? { value: cloud.value, updated_at: cloud.updatedAt } : null });
      return query;
    },
  } };
});

const big = 'x'.repeat(70 * 1024);
const template = (id: string, updatedAt: number, extra: Partial<Entry> = {}): Entry => ({ id, name: id, updatedAt, plan: { big }, ...extra });
beforeEach(() => {
  localStorage.clear(); __resetSimStateSyncForTests();
  cloud.value = undefined; cloud.missing = false; cloud.calls = []; cloud.fullWrites = 0;
  localStorage.setItem('sb-test-auth-token', JSON.stringify({ user: { id: 'owner-1' } }));
});

it('keeps the catalog tie rules of the full merge', () => {
  expect(localWins({ id: 'a', updatedAt: 2 }, { id: 'a', updatedAt: 1, deleted: false })).toBe(true);
  expect(localWins({ id: 'a', updatedAt: 1 }, { id: 'a', updatedAt: 1, deleted: false })).toBe(false);
  expect(localWins({ id: 'a', updatedAt: 1, deleted: true }, { id: 'a', updatedAt: 1, deleted: false })).toBe(true);
  expect(localWins({ id: 'a', updatedAt: 1 }, undefined)).toBe(true);
  expect(remoteNewer({ id: 'a', updatedAt: 1, deleted: true }, { id: 'a', updatedAt: 1 })).toBe(true);
  expect(remoteNewer({ id: 'a', updatedAt: 1, deleted: false }, { id: 'a', updatedAt: 1 })).toBe(false);
});

it('splits uploads into bounded batches and never drops an oversized single template', () => {
  const items = Array.from({ length: 30 }, (_, i) => template('t' + i, i));
  const batches = batchBySize(items);
  expect(batches.flat()).toEqual(items);
  for (const batch of batches) expect(JSON.stringify(batch).length).toBeLessThanOrEqual(768 * 1024);
  expect(batchBySize([template('huge', 1, { plan: { big: 'y'.repeat(900 * 1024) } })])).toHaveLength(1);
});

it('uploads only templates the cloud lacks or has older, and pulls only newer cloud templates', async () => {
  const shared = Array.from({ length: 140 }, (_, i) => template('shared' + i, 10));
  const remoteOnly = template('from-other-device', 20);
  cloud.value = [...shared, template('edited', 1), remoteOnly];
  const local = [...shared, template('edited', 5, { name: '改过' }), ...Array.from({ length: 90 }, (_, i) => template('new' + i, 30))];
  const result = await syncPlanCatalogDelta('quality_plan_templates_v1', local, () => true);
  expect(result).toMatchObject({ error: null });
  const uploads = cloud.calls.filter(c => c.name === 'merge_quality_plan_catalog_v1');
  const uploaded = uploads.flatMap(c => (c.args.items as Entry[]).map(e => e.id));
  expect(uploaded.sort()).toEqual(['edited', ...Array.from({ length: 90 }, (_, i) => 'new' + i)].sort());
  expect(uploads.length).toBeGreaterThan(1);
  const fetched = cloud.calls.filter(c => c.name === 'quality_plan_catalog_items_v1').flatMap(c => c.args.ids as string[]);
  expect(fetched).toEqual(['from-other-device']);
  expect(cloud.value).toHaveLength(140 + 1 + 1 + 90);
  expect(cloud.value!.find(e => e.id === 'edited')?.name).toBe('改过');
  const value = (result as { data: { value: Entry[] } }).data.value;
  expect(value.map(e => e.id).sort()).toEqual(cloud.value!.map(e => e.id).sort());
});

it('reports the database function as unavailable so the caller keeps the whole-row sync', async () => {
  cloud.missing = true;
  expect(await syncPlanCatalogDelta('quality_plan_templates_v1', [template('a', 1)], () => true)).toBe('unavailable');
});

it('routes a template catalog above 1 MB through the delta functions instead of rewriting the whole row', async () => {
  cloud.value = [template('old', 1)];
  const local = [template('old', 1), ...Array.from({ length: 20 }, (_, i) => template('n' + i, 2))];
  vi.useFakeTimers();
  try {
    const saved = pushSimStateImmediately('owner-1', 'quality_plan_templates_v1', local, { preference: true, waitForRetry: true });
    await vi.runAllTimersAsync();
    expect(await saved).toBe(true);
  } finally { vi.useRealTimers(); }
  expect(cloud.fullWrites).toBe(0);
  expect(cloud.value).toHaveLength(21);
});
