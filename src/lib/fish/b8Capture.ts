// B8 v1 is a frozen five-minute program. Matching the formula prevents an
// unrelated card from acquiring its admission rules via the id alone.
export const B8_ID = 'b8-complementary-5m-v1';
export const B8_FORMULA = `SCORE = signed_adx(H, L, C, 14, 10)
Y = signed_adx(H, L, C, 14, 5)
FONE = ln(C / prev(C, 1))
FTHREE = ln(C / prev(C, 3))
SONE = sd(FONE, 3)
STHREE = sd(FTHREE, 2.8333333333333335)
VR = if(SONE > 0, STHREE * STHREE * 33 * 36 / (34 * 3 * SONE * SONE * 35), 0)
n = 1
M = C / ago(C, n) - 1
V = avg(Q, n) / avg(Q, avgh)
A = (avg(B, n) - avg(S, n)) / avg(Q, n)
Mz = tanh(zscore(M, avgh))
Vz = tanh(zscore(V, avgh))
Vd = if(M > 0, Vz, if(M < 0, min(-Vz, 0), 0))
BSS = 0.45 * Mz + 0.25 * Vd + 0.30 * A
FAST = signed_adx(H, L, C, 5, 10)
FB = avg(FAST, 6)
FAST24 = (4 * FB + 3 * ago(FB, 6) + 2 * ago(FB, 12) + ago(FB, 18)) / 10
DB = avg(SCORE, 6)
D24 = (4 * DB + 3 * ago(DB, 6) + 2 * ago(DB, 12) + ago(DB, 18)) / 10
BB = avg(BSS, 1.5)
BSS6 = (4 * BB + 3 * ago(BB, 1.5) + 2 * ago(BB, 3) + ago(BB, 4.5)) / 10
ATRP = atr(H, L, C, 14) / C * 100
HOURQ = sum(Q, 12)
VSHORT = Q / HOURQ
VLONG = HOURQ / sum(Q, 288)
TREND = SCORE > 81 and Y >= 63 and VR >= 0.78
RAZOR = ATRP >= 0.65 and ATRP < 4 and BSS6 > -0.1 and D24 > 6 and FAST > 52 and BSS > 0.5 and FAST24 > 7
ENHANCED = Y < 64 and VLONG >= 0.20
ALLOW = BSS >= 0.68 and (Y < 68 or (Y < 70 and VLONG >= 0.20))
MAIN = if(RAZOR and prev(TREND, 1) == 0, if(VR >= 1.4 and ENHANCED == 0, 3, if(ALLOW, 1, 2)), 8)
VOLUME = BSS > 0.65 and VSHORT >= 0.40 and VLONG >= 0.15 and (RAZOR or (BSS > 0.70 and BSS6 > 0.10 and ATRP >= 0.55 and ATRP < 4))
PULSE = RAZOR and BSS > 0.60 and BSS - prev(BSS, 1) > 0.10 and BSS6 > 0.10 and D24 > 15 and ATRP >= 1
EXTRA = SCORE > 80 and Y >= 55 and VR >= 0.70 and (VOLUME or PULSE)
INDEPENDENT = BSS > 0.70 and prev(BSS, 1) > 0.60 and C > prev(C, 1) and VSHORT > 0.15 and VLONG > 0.20
STRONG = ATRP >= 0.55 and ATRP < 2.5 and FAST > 60 and C > prev(C, 12) and C / prev(C, 12) < 1.10 and VLONG < 0.30 and BSS6 > 0 and C > prev(C, 72) and C > prev(C, 288)
SIGNAL = if(TREND, MAIN, if(EXTRA, if(INDEPENDENT, 7, 4), if(INDEPENDENT, if(STRONG, 5, 6), 0)))`;

// 1/2/3 are trend candidates requiring a pin difference of -5/8/14.
// 4/7 are supplemental hits. 5/6/7 share the independent candidate pool
// before downward-wick and razor checks. 8 counts only in A45 history.
export function b8PoolMember(value?: number) {
  return value === 5 || value === 6 || value === 7;
}

export function b8Rejection(value: number, unique: boolean, pinDifference?: number) {
  if (value === 8 || value === 6) return 'B8 · 未通过分路筛选';
  if (value === 5 && !unique) return 'B8 · 同收盘独立 BSS 候选不唯一或扫描未完成';
  if (value === 2 || value === 3) {
    const min = value === 2 ? 8 : 14;
    if (pinDifference == null || !(pinDifference >= min)) return 'B8 · 趋势线插针差值须 ≥ ' + min;
  } else if (value !== 1 && value !== 4 && value !== 5 && value !== 7) return 'B8 · 未知通道';
}
