import { readPersistedStateRaw } from '@/lib/persistedStateStorage';
import { getUserPrefix } from '@/lib/userStoragePrefix';
import { fishBase } from './exchanges';

export const FISH_CAPTURE_BLACKLIST_KEY = 'fish-capture-blacklist.v1';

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

type CaptureSymbol = { symbol: string; binanceSymbol?: string | null; market?: string };

/** Resolve the exchange symbol and Binance alias using the same rules as imported coins. */
export function captureSymbolAllowed(source: CaptureSymbol, blocked: readonly string[]): boolean {
  if (source.market === 'us_stock' || blocked.length === 0) return true;
  return ![source.symbol, source.binanceSymbol].some(symbol =>
    symbol && blocked.includes(fishBase(symbol.trim().normalize('NFKC').toUpperCase().replace(/(?:[-_/]?USDT(?:-SWAP)?)$/, ''))));
}

/** Only new entries use this guard. An unreadable account list must never authorize an entry. */
export function accountCaptureAllows(owner: string | undefined, source: CaptureSymbol): boolean {
  const raw = readPersistedStateRaw(getUserPrefix(owner ?? null) + FISH_CAPTURE_BLACKLIST_KEY);
  if (owner && raw === null) return false;
  try { return captureSymbolAllowed(source, decodeCaptureBlacklist(raw)); }
  catch { return false; }
}

export function readCaptureBlacklist(prefix = getUserPrefix()): string[] {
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
