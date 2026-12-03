import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('only reloads previously healthy site tabs with no renderer and limits repeated attempts', async () => {
  const code = await readFile(new URL('./chrome-page-recovery/worker.js', import.meta.url), 'utf8');
  const events = { addListener() {} };
  const tab = { id: 23, url: 'https://veil-of-ignorance-ten.vercel.app/journal/campaigns', status: 'complete' };
  const stored = {};
  let reloads = 0, current;
  const chrome = {
    runtime: { onInstalled: events, onStartup: events }, alarms: { onAlarm: events },
    tabs: { onUpdated: events, onRemoved: events, query: async () => [tab], get: async () => current ?? tab,
      reload: async id => { assert.equal(id, tab.id); reloads++; } },
    storage: { session: { get: async () => stored, set: async values => Object.assign(stored, values) } },
  };
  const inspect = vm.runInNewContext(code + '\ninspect', { chrome, setTimeout: callback => callback() });
  tab.status = 'unloaded';
  await inspect(); // Restored tabs with no observed document are left alone.
  tab.status = 'complete';
  await inspect();
  tab.status = 'unloaded';
  for (const patch of [{ frozen: true }, { discarded: true }, { status: 'loading' }, { incognito: true },
    { pendingUrl: tab.url + '?navigate' }, { url: 'https://example.org/' }, { url: tab.url + '?different' }]) {
    const before = { ...tab };
    Object.assign(tab, patch);
    await inspect();
    for (const key of Object.keys(patch)) delete tab[key];
    Object.assign(tab, before);
  }
  current = { ...tab, status: 'complete' };
  await inspect();
  assert.equal(reloads, 0);
  current = undefined;
  for (let i = 0; i < 4; i++) await inspect();
  assert.equal(reloads, 2);
});
