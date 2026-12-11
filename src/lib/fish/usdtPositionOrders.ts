import Decimal from 'decimal.js-light';
import type { UsdtMirrorFill } from './usdtPositionMirror';

// Exchange quantities and prices can each contain 30 integer and 18 decimal digits.
const Amount = Decimal.clone({ precision: 110 });
const positiveDecimal = /^\d{1,30}(?:\.\d{1,18})?$/;

export function positionOrderRows(fills: readonly UsdtMirrorFill[], mirrorFills: ReadonlyMap<string, number>) {
  const groups = new Map<string, UsdtMirrorFill[]>();
  const seen = new Set<string>();
  for (const fill of fills) {
    if (seen.has(fill.id)) continue;
    seen.add(fill.id);
    const key = fill.orderId ? 'order:' + fill.orderId : 'trade:' + fill.id;
    const group = groups.get(key);
    if (group) group.push(fill);
    else groups.set(key, [fill]);
  }

  return Array.from(groups, ([key, group]) => {
    const first = group[0];
    let firstAt = first.at, lastAt = first.at, confirmedMirrors = 0, priceDecimals = 8;
    let quantity = new Amount(0), value = new Amount(0), valid = true;
    for (const fill of group) {
      firstAt = Math.min(firstAt, fill.at);
      lastAt = Math.max(lastAt, fill.at);
      if (mirrorFills.has(fill.id)) confirmedMirrors++;
      // A reversing fill may contribute only part of its quantity to this position.
      if (!positiveDecimal.test(fill.positionQuantity) || !positiveDecimal.test(fill.price)) {
        valid = false;
        continue;
      }
      const part = new Amount(fill.positionQuantity);
      const price = new Amount(fill.price);
      if (!part.isPositive() || !price.isPositive()) valid = false;
      quantity = quantity.plus(part);
      value = value.plus(part.times(price));
      priceDecimals = Math.max(priceDecimals, price.decimalPlaces());
    }
    const action = confirmedMirrors === group.length ? '镜像减仓' : confirmedMirrors ? '减仓（部分镜像已核实）'
      : (group.some(fill => fill.action === 'open') || first.action === 'add' && !!first.orderId && first.orderId === fills[0]?.orderId) ? '开仓' : first.action === 'add' ? '加仓' : '减仓';
    return {
      key, orderId: first.orderId, side: first.side, firstAt, lastAt, count: group.length, action,
      quantity: valid ? quantity.toFixed() : '—', value: valid ? value.toFixed() : '—',
      price: valid ? value.div(quantity).toDecimalPlaces(priceDecimals, Amount.ROUND_HALF_UP).toFixed() : '—',
    };
  }).sort((a, b) => a.firstAt - b.firstAt);
}
