/**
 * 币安数值字符串转普通小数写法。
 *
 * 【用户要求】2026-12-07 当前委托里 AKEUSDT 的触发条件显示「--」，右侧止盈/止损也是「– / –」。
 * 低于 0.001 的价格，币安条件委托接口可能按科学计数法返回（如 "4.87E-4"），
 * 原来的校验只认 "0.000487" 这种写法，于是触发价被丢掉。这里逐字转换，不经过浮点，保证与币安原值一致。
 * 不是非负数值（空、负数、NaN、乱码）时返回 undefined。
 */
export function plainDecimal(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return;
  const text = String(value).trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return text;
  const match = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d{1,3})$/.exec(text);
  if (!match) return;
  const [, whole, fraction = '', exponentText] = match;
  const digits = whole + fraction;
  const exponent = Number(exponentText);
  const point = whole.length + exponent; // 小数点在 digits 中的位置
  let out: string;
  if (point <= 0) out = '0.' + '0'.repeat(-point) + digits;
  else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
  else out = digits.slice(0, point) + '.' + digits.slice(point);
  if (out.includes('.')) out = out.replace(/0+$/, '').replace(/\.$/, '');
  out = out.replace(/^0+(?=\d)/, '');
  return out || '0';
}
