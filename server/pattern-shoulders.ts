import type { HyperliquidCandle } from "./hyperliquid";
import type { DetectedPattern } from "./sma-detection";
import { sketchHeadAndShoulders, withTradeLevels } from "./pattern-sketch";

/** Pivot highs / lows (fractal) — H&S and market-bias copy. */
export function findPivotHighsLows(
  candles: HyperliquidCandle[],
  lookback: number,
): { highs: { price: number; idx: number }[]; lows: { price: number; idx: number }[] } {
  const highs: { price: number; idx: number }[] = [];
  const lows: { price: number; idx: number }[] = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const h = parseFloat(candles[i].h);
    const l = parseFloat(candles[i].l);
    let isH = true;
    let isL = true;
    for (let j = 1; j <= lookback; j++) {
      if (parseFloat(candles[i - j].h) >= h || parseFloat(candles[i + j].h) >= h) isH = false;
      if (parseFloat(candles[i - j].l) <= l || parseFloat(candles[i + j].l) <= l) isL = false;
    }
    if (isH) highs.push({ price: h, idx: i });
    if (isL) lows.push({ price: l, idx: i });
  }
  return { highs, lows };
}

function shoulderEvenPct(n: number): number {
  // 5m bounce "shoulders" were ~1–3% apart — that is not H&S. Keep shoulders tight.
  if (n < 120) return 0.45;
  return 0.7;
}

function headClearancePct(n: number): number {
  return n < 120 ? 0.35 : 0.5;
}

/**
 * StockCharts / Investopedia H&S: prior advance, left shoulder, higher head,
 * right shoulder ~even with left, neckline through the two troughs.
 * Last-three-highs on a dump bounce is not a head and shoulders.
 */
export function detectHeadAndShoulders(candles: HyperliquidCandle[], timeframe?: string): DetectedPattern | null {
  if (timeframe === "1m" || timeframe === "3m" || timeframe === "5m" || timeframe === "15m" || timeframe === "30m") return null;
  if (candles.length < 80) return null;
  const slice = candles.slice(-Math.min(220, candles.length));
  const { highs, lows } = findPivotHighsLows(slice, 4);
  if (highs.length < 3) return null;
  const rangeHigh = Math.max(...slice.map((c) => parseFloat(c.h)));
  const evenPct = shoulderEvenPct(slice.length);
  const headPct = headClearancePct(slice.length);
  const currentPrice = parseFloat(slice[slice.length - 1]!.c);

  let best: DetectedPattern | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < highs.length - 2; i++) {
    for (let j = i + 1; j < highs.length - 1; j++) {
      for (let k = j + 1; k < highs.length; k++) {
        const L = highs[i]!;
        const H = highs[j]!;
        const R = highs[k]!;
        if (!(L.idx < H.idx && H.idx < R.idx)) continue;
        if (!(H.price > L.price && H.price > R.price)) continue;
        if (H.price < L.price * (1 + headPct / 100)) continue;
        if (H.price < R.price * (1 + headPct / 100)) continue;
        const midSh = (L.price + R.price) / 2;
        if ((Math.abs(L.price - R.price) / midSh) * 100 > evenPct) continue;
        if (H.price < rangeHigh * 0.996) continue;
        if (L.idx < 16) continue;
        if (R.idx < slice.length - 12) continue;

        const troughs = lows.filter((l) => l.idx > L.idx && l.idx < R.idx);
        const leftT = troughs.filter((l) => l.idx > L.idx && l.idx < H.idx);
        const rightT = troughs.filter((l) => l.idx > H.idx && l.idx < R.idx);
        if (leftT.length === 0 || rightT.length === 0) continue;
        const tL = leftT.reduce((a, b) => (a.price < b.price ? a : b));
        const tR = rightT.reduce((a, b) => (a.price < b.price ? a : b));
        const neckline = (tL.price + tR.price) / 2;
        if (neckline >= H.price * 0.992) continue;

        const pre = slice.slice(0, L.idx);
        const preHigh = Math.max(...pre.map((c) => parseFloat(c.h)));
        const preLow = Math.min(...pre.map((c) => parseFloat(c.l)));
        const rise = ((L.price - preLow) / Math.max(preLow, 1e-12)) * 100;
        const dump = ((preHigh - preLow) / Math.max(preHigh, 1e-12)) * 100;
        if (rise < 0.7) continue;
        if (preHigh > L.price * 1.008 && dump > rise) continue;

        const height = H.price - neckline;
        let status: DetectedPattern["status"] = "forming";
        if (currentPrice < neckline * 0.997) status = "breakout_confirmed";
        else if (currentPrice < neckline) status = "breakout_pending";
        if (currentPrice < neckline * 0.96) continue;

        const score =
          (status === "forming" ? 30 : 10) +
          height / Math.max(H.price, 1) * 1000 -
          Math.abs(L.price - R.price) / midSh * 200;
        if (score <= bestScore) continue;
        bestScore = score;
        best = {
          name: "head_and_shoulders",
          displayName: "Head and Shoulders",
          status,
          entryPrice: currentPrice,
          stopLoss: H.price * 1.005,
          takeProfit: neckline - height,
          breakoutLevel: neckline,
          currentPrice,
          confidence: status === "breakout_confirmed" ? 76 : status === "breakout_pending" ? 62 : 48,
          sketch: withTradeLevels(sketchHeadAndShoulders(slice, L, H, R, neckline, false), {
            stopLoss: H.price * 1.005,
            takeProfit: neckline - height,
            entry: neckline,
          }),
        };
      }
    }
  }
  return best;
}

export function detectInverseHeadAndShoulders(candles: HyperliquidCandle[], timeframe?: string): DetectedPattern | null {
  if (timeframe === "1m" || timeframe === "3m" || timeframe === "5m" || timeframe === "15m" || timeframe === "30m") return null;
  if (candles.length < 80) return null;
  const slice = candles.slice(-Math.min(220, candles.length));
  const { highs, lows } = findPivotHighsLows(slice, 4);
  if (lows.length < 3) return null;
  const rangeLow = Math.min(...slice.map((c) => parseFloat(c.l)));
  const evenPct = shoulderEvenPct(slice.length);
  const headPct = headClearancePct(slice.length);
  const currentPrice = parseFloat(slice[slice.length - 1]!.c);

  let best: DetectedPattern | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < lows.length - 2; i++) {
    for (let j = i + 1; j < lows.length - 1; j++) {
      for (let k = j + 1; k < lows.length; k++) {
        const L = lows[i]!;
        const H = lows[j]!;
        const R = lows[k]!;
        if (!(L.idx < H.idx && H.idx < R.idx)) continue;
        if (!(H.price < L.price && H.price < R.price)) continue;
        if (H.price > L.price * (1 - headPct / 100)) continue;
        if (H.price > R.price * (1 - headPct / 100)) continue;
        const midSh = (L.price + R.price) / 2;
        if ((Math.abs(L.price - R.price) / midSh) * 100 > evenPct) continue;
        if (H.price > rangeLow * 1.004) continue;
        if (L.idx < 16) continue;
        if (R.idx < slice.length - 12) continue;

        const peaks = highs.filter((h) => h.idx > L.idx && h.idx < R.idx);
        const leftP = peaks.filter((h) => h.idx > L.idx && h.idx < H.idx);
        const rightP = peaks.filter((h) => h.idx > H.idx && h.idx < R.idx);
        if (leftP.length === 0 || rightP.length === 0) continue;
        const tL = leftP.reduce((a, b) => (a.price > b.price ? a : b));
        const tR = rightP.reduce((a, b) => (a.price > b.price ? a : b));
        const neckline = (tL.price + tR.price) / 2;
        if (neckline <= H.price * 1.008) continue;

        const pre = slice.slice(0, L.idx);
        const preHigh = Math.max(...pre.map((c) => parseFloat(c.h)));
        const preLow = Math.min(...pre.map((c) => parseFloat(c.l)));
        const drop = ((preHigh - L.price) / Math.max(preHigh, 1e-12)) * 100;
        const rally = ((preHigh - preLow) / Math.max(preLow, 1e-12)) * 100;
        if (drop < 0.7) continue;
        if (preLow < L.price * 0.992 && rally > drop) continue;

        const height = neckline - H.price;
        if (height / Math.max(neckline, 1e-12) < 0.008) continue;
        if (drop > (height / neckline) * 100 * 5) continue;
        if (R.idx < slice.length - 28) continue;
        let status: DetectedPattern["status"] = "forming";
        if (currentPrice > neckline * 1.003) status = "breakout_confirmed";
        else if (currentPrice > neckline) status = "breakout_pending";
        if (currentPrice > neckline * 1.04) continue;

        const score =
          (status === "forming" ? 30 : 10) +
          height / Math.max(neckline, 1) * 1000 -
          Math.abs(L.price - R.price) / midSh * 200;
        if (score <= bestScore) continue;
        bestScore = score;
        best = {
          name: "inverse_head_and_shoulders",
          displayName: "Inverse Head and Shoulders",
          status,
          entryPrice: currentPrice,
          stopLoss: H.price * 0.995,
          takeProfit: neckline + height,
          breakoutLevel: neckline,
          currentPrice,
          confidence: status === "breakout_confirmed" ? 76 : status === "breakout_pending" ? 62 : 48,
          sketch: withTradeLevels(sketchHeadAndShoulders(slice, L, H, R, neckline, true), {
            stopLoss: H.price * 0.995,
            takeProfit: neckline + height,
            entry: neckline,
          }),
        };
      }
    }
  }
  return best;
}
