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

function extendTo(a: PatternSketchPoint, b: PatternSketchPoint, toTime: number): PatternSketchPoint {
  const dt = b.time - a.time;
  if (dt === 0) return { time: toTime, price: b.price };
  const slope = (b.price - a.price) / dt;
  return { time: toTime, price: b.price + slope * (toTime - b.time) };
}

function padEndTime(candles: HyperliquidCandle[], extraBars = 6): number {
  if (candles.length === 0) return 0;
  const last = candleUnixSec(candles[candles.length - 1]!);
  if (candles.length < 2) return last;
  const prev = candleUnixSec(candles[candles.length - 2]!);
  const step = Math.max(1, last - prev);
  return last + step * extraBars;
}

export function sketchConvergingChannels(
  candles: HyperliquidCandle[],
  highs: { idx: number; price: number }[],
  lows: { idx: number; price: number }[],
): PatternSketch | undefined {
  if (highs.length < 2 || lows.length < 2 || candles.length === 0) return undefined;
  const h0 = highs[0]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[0]!;
  const l1 = lows[lows.length - 1]!;
  if (h0.idx < 0 || h1.idx >= candles.length || l0.idx < 0 || l1.idx >= candles.length) return undefined;
  const toT = padEndTime(candles);
  const aH = pt(candles[h0.idx]!, h0.price);
  const bH = extendTo(aH, pt(candles[h1.idx]!, h1.price), toT);
  const aL = pt(candles[l0.idx]!, l0.price);
  const bL = extendTo(aL, pt(candles[l1.idx]!, l1.price), toT);
  return {
    lines: [
      { a: aH, b: bH },
      { a: aL, b: bL },
    ],
    fill: [aH, bH, bL, aL],
  };
}

export function sketchFlagChannel(
  pole: HyperliquidCandle[],
  flag: HyperliquidCandle[],
  bullish: boolean,
): PatternSketch | undefined {
  if (pole.length < 2 || flag.length < 2) return undefined;
  const poleStart = pole[0]!;
  const poleEnd = pole[pole.length - 1]!;
  const polePriceA = bullish ? parseFloat(poleStart.l) : parseFloat(poleStart.h);
  const polePriceB = bullish ? parseFloat(poleEnd.h) : parseFloat(poleEnd.l);
  const flag0 = flag[0]!;
  const flagN = flag[flag.length - 1]!;
  const toT = padEndTime(flag, 4);
  const aHi = pt(flag0, parseFloat(flag0.h));
  const aLo = pt(flag0, parseFloat(flag0.l));
  const bHi = extendTo(aHi, pt(flagN, parseFloat(flagN.h)), toT);
  const bLo = extendTo(aLo, pt(flagN, parseFloat(flagN.l)), toT);
  return {
    lines: [
      { a: pt(poleStart, polePriceA), b: pt(poleEnd, polePriceB) },
      { a: aHi, b: bHi },
      { a: aLo, b: bLo },
    ],
    fill: [aHi, bHi, bLo, aLo],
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
  const toT = padEndTime(candles, 4);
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
  const toT = padEndTime(candles, 4);
  const midIdx = Math.round((p1.idx + p2.idx) / 2);
  const mid = candles[Math.min(candles.length - 1, Math.max(0, midIdx))]!;
  return {
    lines: [
      { a: pt(a, p1.price), b: pt(mid, neckline) },
      { a: pt(mid, neckline), b: pt(b, p2.price) },
      { a: { time: candleUnixSec(a), price: neckline }, b: { time: toT, price: neckline } },
    ],
  };
}
