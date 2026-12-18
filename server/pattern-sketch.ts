import type { HyperliquidCandle } from "./hyperliquid";
import type { PatternSketch, PatternSketchPoint } from "@shared/pattern-sketch";

export function candleUnixSec(c: HyperliquidCandle): number {
  const t = Number(c.t);
  if (!Number.isFinite(t) || t <= 0) return 0;
  return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t);
}

function pt(c: HyperliquidCandle, price: number): PatternSketchPoint {
  return { time: candleUnixSec(c), price };
}

function leastSquares(points: { t: number; p: number }[]): { slope: number; intercept: number } | null {
  if (points.length < 2) return null;
  const n = points.length;
  let sumT = 0;
  let sumP = 0;
  let sumTT = 0;
  let sumTP = 0;
  for (const x of points) {
    sumT += x.t;
    sumP += x.p;
    sumTT += x.t * x.t;
    sumTP += x.t * x.p;
  }
  const den = n * sumTT - sumT * sumT;
  if (Math.abs(den) < 1e-12) return { slope: 0, intercept: sumP / n };
  const slope = (n * sumTP - sumT * sumP) / den;
  const intercept = (sumP - slope * sumT) / n;
  return { slope, intercept };
}

function evalFit(fit: { slope: number; intercept: number }, t: number): number {
  return fit.intercept + fit.slope * t;
}

function fitSegment(
  points: { t: number; p: number }[],
  t0: number,
  t1: number,
): { a: PatternSketchPoint; b: PatternSketchPoint } | null {
  const fit = leastSquares(points);
  if (!fit || t1 <= t0) return null;
  return {
    a: { time: t0, price: evalFit(fit, t0) },
    b: { time: t1, price: evalFit(fit, t1) },
  };
}

function padEndTime(candles: HyperliquidCandle[], extraBars = 8): number {
  if (candles.length === 0) return 0;
  const last = candleUnixSec(candles[candles.length - 1]!);
  if (candles.length < 2) return last;
  const prev = candleUnixSec(candles[candles.length - 2]!);
  const step = Math.max(1, last - prev);
  return last + step * extraBars;
}

function fractalPivots(candles: HyperliquidCandle[], lookback = 2) {
  const highs: { idx: number; price: number }[] = [];
  const lows: { idx: number; price: number }[] = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const h = parseFloat(candles[i]!.h);
    const l = parseFloat(candles[i]!.l);
    let isH = true;
    let isL = true;
    for (let j = 1; j <= lookback; j++) {
      if (parseFloat(candles[i - j]!.h) >= h || parseFloat(candles[i + j]!.h) >= h) isH = false;
      if (parseFloat(candles[i - j]!.l) <= l || parseFloat(candles[i + j]!.l) <= l) isL = false;
    }
    if (isH) highs.push({ idx: i, price: h });
    if (isL) lows.push({ idx: i, price: l });
  }
  return { highs, lows };
}

function extremeBar(candles: HyperliquidCandle[], mode: "high" | "low"): { idx: number; price: number } | null {
  if (candles.length === 0) return null;
  let idx = 0;
  let price = mode === "high" ? -Infinity : Infinity;
  for (let i = 0; i < candles.length; i++) {
    const v = mode === "high" ? parseFloat(candles[i]!.h) : parseFloat(candles[i]!.l);
    if (mode === "high" ? v >= price : v <= price) {
      price = v;
      idx = i;
    }
  }
  if (!Number.isFinite(price)) return null;
  return { idx, price };
}

/** Two trendlines fitted through the actual swing highs / lows (TV-style triangle / wedge). */
export function sketchConvergingChannels(
  candles: HyperliquidCandle[],
  highs: { idx: number; price: number }[],
  lows: { idx: number; price: number }[],
): PatternSketch | undefined {
  if (highs.length < 2 || lows.length < 2 || candles.length === 0) return undefined;
  const hiPts = highs
    .filter((h) => h.idx >= 0 && h.idx < candles.length)
    .map((h) => ({ t: candleUnixSec(candles[h.idx]!), p: h.price }));
  const loPts = lows
    .filter((l) => l.idx >= 0 && l.idx < candles.length)
    .map((l) => ({ t: candleUnixSec(candles[l.idx]!), p: l.price }));
  if (hiPts.length < 2 || loPts.length < 2) return undefined;
  const tStart = Math.min(hiPts[0]!.t, loPts[0]!.t);
  const tEnd = padEndTime(candles, 10);
  const upper = fitSegment(hiPts, tStart, tEnd);
  const lower = fitSegment(loPts, tStart, tEnd);
  if (!upper || !lower) return undefined;
  return {
    lines: [upper, lower],
    fill: [upper.a, upper.b, lower.b, lower.a],
  };
}

/**
 * Textbook flag: pole from impulse extreme → impulse extreme, then a channel through
 * flag-period pivot highs and pivot lows (not first/last candle wicks).
 */
export function sketchFlagChannel(
  pole: HyperliquidCandle[],
  flag: HyperliquidCandle[],
  bullish: boolean,
): PatternSketch | undefined {
  if (pole.length < 2 || flag.length < 2) return undefined;
  const poleHi = extremeBar(pole, "high");
  const poleLo = extremeBar(pole, "low");
  if (!poleHi || !poleLo) return undefined;

  const start = bullish ? poleLo : poleHi;
  const end = bullish ? poleHi : poleLo;
  if (end.idx < start.idx) return undefined;

  const poleLine = {
    a: pt(pole[start.idx]!, start.price),
    b: pt(pole[end.idx]!, end.price),
  };

  const { highs, lows } = fractalPivots(flag, flag.length >= 10 ? 2 : 1);
  const hiSrc = highs.length >= 2 ? highs : flag.map((c, idx) => ({ idx, price: parseFloat(c.h) }));
  const loSrc = lows.length >= 2 ? lows : flag.map((c, idx) => ({ idx, price: parseFloat(c.l) }));
  const hiPts = hiSrc.map((h) => ({ t: candleUnixSec(flag[h.idx]!), p: h.price }));
  const loPts = loSrc.map((l) => ({ t: candleUnixSec(flag[l.idx]!), p: l.price }));
  const t0 = candleUnixSec(flag[0]!);
  const t1 = padEndTime(flag, 6);
  const upper = fitSegment(hiPts, t0, t1);
  const lower = fitSegment(loPts, t0, t1);
  if (!upper || !lower) return { lines: [poleLine] };

  return {
    lines: [poleLine, upper, lower],
    fill: [upper.a, upper.b, lower.b, lower.a],
  };
}

export function sketchHeadAndShoulders(
  candles: HyperliquidCandle[],
  left: { idx: number; price: number },
  head: { idx: number; price: number },
  right: { idx: number; price: number },
  neckline: number,
  inverse: boolean,
): PatternSketch | undefined {
  if (candles.length === 0) return undefined;
  const L = candles[left.idx];
  const Hd = candles[head.idx];
  const R = candles[right.idx];
  if (!L || !Hd || !R) return undefined;
  let leftTroughIdx = left.idx;
  let rightTroughIdx = head.idx;
  let leftTrough = inverse ? -Infinity : Infinity;
  let rightTrough = inverse ? -Infinity : Infinity;
  for (let i = left.idx; i <= head.idx; i++) {
    const p = inverse ? parseFloat(candles[i]!.h) : parseFloat(candles[i]!.l);
    if (inverse ? p > leftTrough : p < leftTrough) {
      leftTrough = p;
      leftTroughIdx = i;
    }
  }
  for (let i = head.idx; i <= right.idx; i++) {
    const p = inverse ? parseFloat(candles[i]!.h) : parseFloat(candles[i]!.l);
    if (inverse ? p > rightTrough : p < rightTrough) {
      rightTrough = p;
      rightTroughIdx = i;
    }
  }
  const tL = candles[leftTroughIdx]!;
  const tR = candles[rightTroughIdx]!;
  const toT = padEndTime(candles, 6);
  const neckA: PatternSketchPoint = { time: candleUnixSec(L), price: neckline };
  const neckB: PatternSketchPoint = { time: toT, price: neckline };
  return {
    lines: [
      { a: pt(L, left.price), b: pt(tL, leftTrough) },
      { a: pt(tL, leftTrough), b: pt(Hd, head.price) },
      { a: pt(Hd, head.price), b: pt(tR, rightTrough) },
      { a: pt(tR, rightTrough), b: pt(R, right.price) },
      { a: neckA, b: neckB },
    ],
  };
}

export function sketchDouble(
  candles: HyperliquidCandle[],
  p1: { idx: number; price: number },
  p2: { idx: number; price: number },
  neckline: number,
): PatternSketch | undefined {
  const a = candles[p1.idx];
  const b = candles[p2.idx];
  if (!a || !b) return undefined;
  const toT = padEndTime(candles, 6);
  let valleyIdx = p1.idx;
  let valley = Infinity;
  const lo = Math.min(p1.idx, p2.idx);
  const hi = Math.max(p1.idx, p2.idx);
  for (let i = lo; i <= hi; i++) {
    const l = parseFloat(candles[i]!.l);
    const h = parseFloat(candles[i]!.h);
    const dist = Math.abs(((l + h) / 2) - neckline);
    if (Math.abs(l - neckline) < Math.abs(valley - neckline) || dist < Math.abs(valley - neckline)) {
      valley = l;
      valleyIdx = i;
    }
  }
  const mid = candles[valleyIdx]!;
  return {
    lines: [
      { a: pt(a, p1.price), b: pt(mid, neckline) },
      { a: pt(mid, neckline), b: pt(b, p2.price) },
      { a: { time: candleUnixSec(a), price: neckline }, b: { time: toT, price: neckline } },
    ],
  };
}
