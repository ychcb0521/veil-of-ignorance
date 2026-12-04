import { readPersistedStateRaw, subscribePersistedStateHydration } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { readFishPreferences, writeFishPreference } from './fishPreferencesDb';
import { fishBase } from './exchanges';

export const FISH_CAPTURE_BLACKLIST_KEY = 'fish-capture-blacklist.v1';

export const FISH_CAPTURE_BLACKLIST_MODE_KEY = 'fish-capture-blacklist-mode.v1';

// This device's pre-cloud switch is the fallback until the account has a saved choice.
const toggleKey = (prefix: string) => 'veil.capture-blacklist.mode.v1:' + prefix;
const modeEvent = 'veil-capture-blacklist-mode';
const confirmedMode = new Map<string, string>();

const storedModes = new Map<string, string | undefined>();
const modeReads = new Map<string, Promise<void>>();
let modeChannel: BroadcastChannel | undefined;
const hasModeDb = () => typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
const notifyMode = () => window.dispatchEvent(new Event(modeEvent));

function legacyMode(prefix: string): string {
  try { return localStorage.getItem(toggleKey(prefix)) ?? 'default'; }
  catch { return 'default'; }
}

function watchModeChanges() {
  if (modeChannel || typeof BroadcastChannel === 'undefined') return;
  modeChannel = new BroadcastChannel(modeEvent);
  modeChannel.onmessage = ({ data }) => {
    if (typeof data !== 'string' || !storedModes.has(data) && !modeReads.has(data)) return;
    storedModes.delete(data);
    modeReads.delete(data);
    void loadCaptureBlacklistMode(data);
    notifyMode();
  };
}

export function loadCaptureBlacklistMode(prefix: string): Promise<void> {
  if (!hasModeDb() || storedModes.has(prefix)) return Promise.resolve();
  const pending = modeReads.get(prefix);
  if (pending) return pending;
  watchModeChanges();
  const read = readFishPreferences<string>([toggleKey(prefix)])
    .then(([value]) => value, () => undefined)
    .then(value => {
      if (modeReads.get(prefix) !== read) return;
      modeReads.delete(prefix);
      storedModes.set(prefix, value);
      notifyMode();
    });
  modeReads.set(prefix, read);
  return read;
}

export function captureBlacklistMode(prefix: string): string {
  const raw = readPersistedStateRaw(prefix + FISH_CAPTURE_BLACKLIST_MODE_KEY);
  if (raw !== null) {
    try { const saved: unknown = JSON.parse(raw); if (typeof saved === 'string' && saved) return saved; } catch { /* Use the last local choice. */ }
  }
  if (!hasModeDb()) return legacyMode(prefix);
  if (storedModes.has(prefix)) return storedModes.get(prefix) ?? legacyMode(prefix);
  void loadCaptureBlacklistMode(prefix);
  return 'loading';
}

export async function setCaptureBlacklistEnabled(prefix: string, enabled: boolean, mode = enabled ? crypto.randomUUID() : 'off') {
  const key = toggleKey(prefix);
  if (hasModeDb()) {
    watchModeChanges();
    // IndexedDB commits independently of the much smaller localStorage quota.
    await writeFishPreference(key, mode);
    modeReads.delete(prefix);
    storedModes.set(prefix, mode);
    try { localStorage.setItem(key, mode); }
    catch { /* An older tab should fail closed if its outdated opt-out cannot be replaced. */
      if (enabled) { try { localStorage.removeItem(key); } catch { /* Storage unavailable. */ } }
    }
    modeChannel?.postMessage(prefix);
  } else {
    localStorage.setItem(key, mode);
  }
  notifyMode();
  return mode;
}

export function subscribeCaptureBlacklistMode(update: () => void, prefix = getUserPrefix()) {
  const unsubscribe = subscribePersistedStateHydration(prefix + FISH_CAPTURE_BLACKLIST_MODE_KEY, update);
  window.addEventListener(modeEvent, update);
  window.addEventListener('storage', update);
  return () => {
    unsubscribe();
    window.removeEventListener(modeEvent, update);
    window.removeEventListener('storage', update);
  };
}

export function confirmCaptureBlacklistMode(prefix: string, mode: string) {
  confirmedMode.set(prefix, mode);
}

export function captureBlacklistNeedsConfirmation(prefix: string) {
  const mode = captureBlacklistMode(prefix);
  return mode !== 'off' && mode !== 'default' && confirmedMode.get(prefix) !== mode;
}

export function captureBlacklistAvailable(owner: string) {
  const prefix = getUserPrefix(owner);
  return captureBlacklistMode(prefix) === 'off' ||
    (!captureBlacklistNeedsConfirmation(prefix) && readPersistedStateRaw(prefix + FISH_CAPTURE_BLACKLIST_KEY) !== null);
}

function blacklistBase(token: string): string {
  const symbol = token.trim().normalize('NFKC').toUpperCase();
  const base = symbol.replace(/(?:[-_/]?USDT(?:-SWAP)?)$/, '');
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*$/u.test(base)) {
    throw new Error('无效币种「' + token.slice(0, 60) + '」，请填写币名或 USDT 交易对');
  }
  return fishBase(base);
}

export function parseBlacklistText(text: string): string[] {
  const tokens = text.trim().split(/[\s,，;；、]+/u).filter(Boolean);
  return [...new Set(tokens.map(blacklistBase))];
}

// Consume quoted fields as a whole so commas and newlines in other columns
// of an exported ranking cannot become symbols.
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/gy;
  while (cell.lastIndex < text.length) {
    const match = cell.exec(text);
    if (!match) throw new Error('CSV 引号或分隔符无效');
    row.push((match[1]?.replace(/""/g, '"') ?? match[2]).trim());
    if (match[3] !== ',') {
      if (row.some(Boolean)) rows.push(row);
      row = [];
    }
  }
  if (row.length) rows.push([...row, '']);
  return rows;
}

export function importBlacklistFile(text: string, filename: string): string[] {
  let bases: string[];
  if (/\.csv$/i.test(filename)) {
    const [first = [], ...body] = csvRows(text.replace(/^\uFEFF/, ''));
    const column = first.findIndex(cell => /^(?:symbol|币种(?:[（(]USDT交易对[)）])?|交易对|标的)$/i.test(cell));
    if (column < 0 && [first, ...body].some(row => row.length > 1)) {
      throw new Error('多列 CSV 需要「币种」「交易对」「标的」或 symbol 列');
    }
    const rows = column < 0 ? [first, ...body] : body;
    bases = [...new Set(rows.map(row => row[Math.max(0, column)] ?? '').filter(Boolean).map(blacklistBase))];
  } else {
    bases = parseBlacklistText(text);
  }
  if (!bases.length) throw new Error('文件中没有可导入的币种');
  return bases;
}

export type CaptureSymbol = { base?: string; symbol: string; binanceSymbol?: string | null; market?: string };

/** Resolve the exchange symbol and Binance alias using the same rules as imported coins. */
export function captureSymbolAllowed(source: CaptureSymbol, blocked: readonly string[]): boolean {
  if (source.market === 'us_stock' || blocked.length === 0) return true;
  return ![source.base, source.symbol, source.binanceSymbol].some(symbol =>
    symbol && blocked.includes(fishBase(symbol.trim().normalize('NFKC').toUpperCase().replace(/(?:[-_/]?USDT(?:-SWAP)?)$/, ''))));
}

/** Only new entries use this guard. An unreadable account list must never authorize an entry. */
export function accountCaptureAllows(owner: string | undefined, source: CaptureSymbol): boolean {
  const prefix = getUserPrefix(owner ?? null);
  if (source.market === 'us_stock' || captureBlacklistMode(prefix) === 'off') return true;
  if (owner && captureBlacklistNeedsConfirmation(prefix)) return false;
  const raw = readPersistedStateRaw(prefix + FISH_CAPTURE_BLACKLIST_KEY);
  if (owner && raw === null) return false;
  try { return captureSymbolAllowed(source, decodeCaptureBlacklist(raw)); }
  catch { return false; }
}

export function readCaptureBlacklist(prefix = getUserPrefix()): string[] {
  if (captureBlacklistMode(prefix) === 'off') return [];
  const raw = readPersistedStateRaw(prefix + FISH_CAPTURE_BLACKLIST_KEY);
  return decodeCaptureBlacklist(raw);
}

export function decodeCaptureBlacklist(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value) && value.every(base => typeof base === 'string')) return [...new Set(value.map(blacklistBase))];
  } catch { /* Report malformed storage to both the editor and the scanner. */ }
  throw new Error('已保存的捕捞黑名单格式无效，请重新导入');
}
