import type { HyperliquidCandle } from "./hyperliquid";
import type {
  PatternSketch,
  PatternSketchLevel,
  PatternSketchLine,
  PatternSketchPoint,
} from "@shared/pattern-sketch";

export type Swing = { idx: number; price: number };

export function candleUnixSec(c: HyperliquidCandle): number {
  const t = Number(c.t);
  if (!Number.isFinite(t) || t <= 0) return 0;
  return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t);
}

function tAt(candles: HyperliquidCandle[], idx: number): number {
  const i = Math.max(0, Math.min(candles.length - 1, idx));
  return candleUnixSec(candles[i]!);
}

function barStep(candles: HyperliquidCandle[]): number {
  if (candles.length < 2) return 60;
  const a = candleUnixSec(candles[candles.length - 1]!);
  const b = candleUnixSec(candles[candles.length - 2]!);
  return Math.max(1, a - b);
}

function extendLine(a: PatternSketchPoint, b: PatternSketchPoint, toTime: number): PatternSketchLine {
  const dt = b.time - a.time;
  if (dt === 0) return { a, b: { time: toTime, price: b.price } };
  const slope = (b.price - a.price) / dt;
  return { a, b: { time: toTime, price: a.price + slope * (toTime - a.time) } };
}

function twoTouchLine(
  candles: HyperliquidCandle[],
  i0: number,
  p0: number,
  i1: number,
  p1: number,
  extraBars = 6,
): PatternSketchLine {
  const a: PatternSketchPoint = { time: tAt(candles, i0), price: p0 };
  const b: PatternSketchPoint = { time: tAt(candles, i1), price: p1 };
  const step = barStep(candles);
  const lastT = tAt(candles, candles.length - 1);
  const live = lastT - b.time <= step * (extraBars + 6);
  const toTime = live ? lastT + step * Math.min(extraBars, 3) : b.time + step * extraBars;
  return extendLine(a, b, toTime);
}

function horizontalLine(
  candles: HyperliquidCandle[],
  i0: number,
  i1: number,
  price: number,
  extraBars = 8,
): PatternSketchLine {
  const t0 = tAt(candles, i0);
  const t1 = tAt(candles, i1) + barStep(candles) * extraBars;
  return {
    a: { time: t0, price },
    b: { time: Math.max(t1, t0 + barStep(candles)), price },
  };
}

function fillOf(upper: PatternSketchLine, lower: PatternSketchLine): PatternSketchPoint[] {
  return [upper.a, upper.b, lower.b, lower.a];
}

export function withTradeLevels(
  sketch: PatternSketch | undefined,
  opts: { stopLoss?: number; takeProfit?: number; entry?: number },
): PatternSketch | undefined {
  if (!sketch) return undefined;
  const levels: PatternSketchLevel[] = [...(sketch.levels ?? [])];
  if (opts.entry != null && Number.isFinite(opts.entry)) {
    levels.push({ price: opts.entry, label: "Entry / trigger", role: "entry" });
  }
  if (opts.stopLoss != null && Number.isFinite(opts.stopLoss)) {
    levels.push({ price: opts.stopLoss, label: "SL", role: "sl" });
  }
  if (opts.takeProfit != null && Number.isFinite(opts.takeProfit)) {
    levels.push({ price: opts.takeProfit, label: "TP (measured)", role: "tp" });
  }
  return { ...sketch, levels };
}

/** Ascending: flat resistance + rising support. Descending: falling resistance + flat support. Symmetrical: both slope in. */
export function sketchTriangle(
  candles: HyperliquidCandle[],
  highs: Swing[],
  lows: Swing[],
  kind: "ascending" | "descending" | "symmetrical",
): PatternSketch | undefined {
  if (highs.length < 2 || lows.length < 2 || candles.length === 0) return undefined;
  const h0 = highs[0]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[0]!;
  const l1 = lows[lows.length - 1]!;
  const extra = 2;
  let upper: PatternSketchLine;
  let lower: PatternSketchLine;
  if (kind === "ascending") {
    const res = Math.max(...highs.map((h) => h.price));
    upper = horizontalLine(candles, h0.idx, Math.max(h1.idx, l1.idx), res, extra);
    lower = twoTouchLine(candles, l0.idx, l0.price, l1.idx, l1.price, extra);
  } else if (kind === "descending") {
    const sup = Math.min(...lows.map((l) => l.price));
    lower = horizontalLine(candles, l0.idx, Math.max(h1.idx, l1.idx), sup, extra);
    upper = twoTouchLine(candles, h0.idx, h0.price, h1.idx, h1.price, extra);
  } else {
    upper = twoTouchLine(candles, h0.idx, h0.price, h1.idx, h1.price, extra);
    lower = twoTouchLine(candles, l0.idx, l0.price, l1.idx, l1.price, extra);
  }
  return {
    lines: [upper, lower],
    fill: fillOf(upper, lower),
    anchors: [
      ...highs.map((h) => ({ time: tAt(candles, h.idx), price: h.price })),
      ...lows.map((l) => ({ time: tAt(candles, l.idx), price: l.price })),
    ],
    label: kind === "ascending" ? "Ascending triangle" : kind === "descending" ? "Descending triangle" : "Symmetrical triangle",
  };
}

/** Rising: both up, lower steeper. Falling: both down, upper steeper. Two-touch lines, not a regression. */
export function sketchWedge(
  candles: HyperliquidCandle[],
  highs: Swing[],
  lows: Swing[],
  kind: "rising" | "falling",
): PatternSketch | undefined {
  if (highs.length < 2 || lows.length < 2) return undefined;
  const h0 = highs[0]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[0]!;
  const l1 = lows[lows.length - 1]!;
  const extra = 2;
  const upper = twoTouchLine(candles, h0.idx, h0.price, h1.idx, h1.price, extra);
  const lower = twoTouchLine(candles, l0.idx, l0.price, l1.idx, l1.price, extra);
  return {
    lines: [upper, lower],
    fill: fillOf(upper, lower),
    anchors: [
      ...highs.map((h) => ({ time: tAt(candles, h.idx), price: h.price })),
      ...lows.map((l) => ({ time: tAt(candles, l.idx), price: l.price })),
    ],
    label: kind === "rising" ? "Rising wedge" : "Falling wedge",
  };
}

function extremeBar(candles: HyperliquidCandle[], mode: "high" | "low"): Swing | null {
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
  return Number.isFinite(price) ? { idx, price } : null;
}

function fractalPivots(candles: HyperliquidCandle[], lookback = 2) {
  const highs: Swing[] = [];
  const lows: Swing[] = [];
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

/**
 * Crypto Lifer flag: the pole *ends at the flag base* (bear: bottom-left of the
 * parallelogram; bull: top-left). TP = pole height from the trigger. SL = far side of flag.
 */
export function sketchFlagChannel(
  pole: HyperliquidCandle[],
  flag: HyperliquidCandle[],
  bullish: boolean,
  trade?: { stopLoss: number; takeProfit: number; entry: number },
): PatternSketch | undefined {
  if (pole.length < 2 || flag.length < 3) return undefined;
  const poleHi = extremeBar(pole, "high");
  const poleLo = extremeBar(pole, "low");
  if (!poleHi || !poleLo) return undefined;
  const start = bullish ? poleLo : poleHi;
  const end = bullish ? poleHi : poleLo;
  if (end.idx <= start.idx) return undefined;

  const tFlag0 = tAt(flag, 0);
  const tFlagN = tAt(flag, flag.length - 1) + barStep(flag) * 1;
  const dt = Math.max(1, tFlagN - tFlag0);
  const flagHi = Math.max(...flag.map((c) => parseFloat(c.h)));
  const flagLo = Math.min(...flag.map((c) => parseFloat(c.l)));
  const height = Math.max(flagHi - flagLo, Math.abs(end.price) * 0.0012);

  const firstMid = (parseFloat(flag[0]!.h) + parseFloat(flag[0]!.l)) / 2;
  const lastMid =
    (parseFloat(flag[flag.length - 1]!.h) + parseFloat(flag[flag.length - 1]!.l)) / 2;
  let slope = (lastMid - firstMid) / dt;
  const maxSlope = (height * 0.4) / dt;
  if (slope > maxSlope) slope = maxSlope;
  if (slope < -maxSlope) slope = -maxSlope;
  if (!bullish && slope < 0) slope = 0.15 * maxSlope;
  if (bullish && slope > 0) slope = -0.15 * maxSlope;

  // Bear: pole dumps into the BOTTOM-LEFT of the flag. Bull: pole rallies into the TOP-LEFT.
  const base0 = bullish ? flagHi : flagLo;
  const far0 = bullish ? flagHi - height : flagLo + height;
  const poleLine: PatternSketchLine = {
    a: { time: tAt(pole, start.idx), price: start.price },
    b: { time: tFlag0, price: base0 },
  };
  const base: PatternSketchLine = {
    a: { time: tFlag0, price: base0 },
    b: { time: tFlagN, price: base0 + slope * dt },
  };
  const far: PatternSketchLine = {
    a: { time: tFlag0, price: far0 },
    b: { time: tFlagN, price: far0 + slope * dt },
  };
  const upper = bullish ? base : far;
  const lower = bullish ? far : base;
  const trigger = { time: tFlagN, price: base0 + slope * dt };
  const lines: PatternSketchLine[] = [poleLine, upper, lower];
  if (trade && Number.isFinite(trade.takeProfit)) {
    lines.push({
      a: trigger,
      b: { time: tFlagN + barStep(flag) * 10, price: trade.takeProfit },
    });
  }

  return withTradeLevels(
    {
      lines,
      fill: fillOf(upper, lower),
      anchors: [
        { time: tAt(pole, start.idx), price: start.price },
        { time: tFlag0, price: base0 },
        trigger,
      ],
      label: bullish ? "Bull flag" : "Bear flag",
    },
    trade ?? {},
  );
}

export function sketchHeadAndShoulders(
  candles: HyperliquidCandle[],
  left: Swing,
  head: Swing,
  right: Swing,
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
  const extra = 3;
  const neckPx = (leftTrough + rightTrough) / 2;
  const neck = horizontalLine(
    candles,
    Math.min(leftTroughIdx, rightTroughIdx),
    Math.max(right.idx, left.idx),
    neckPx,
    extra,
  );
  const p = (i: number, price: number): PatternSketchPoint => ({ time: tAt(candles, i), price });
  return {
    lines: [
      { a: p(left.idx, left.price), b: p(leftTroughIdx, leftTrough) },
      { a: p(leftTroughIdx, leftTrough), b: p(head.idx, head.price) },
      { a: p(head.idx, head.price), b: p(rightTroughIdx, rightTrough) },
      { a: p(rightTroughIdx, rightTrough), b: p(right.idx, right.price) },
      neck,
    ],
    anchors: [
      p(left.idx, left.price),
      p(head.idx, head.price),
      p(right.idx, right.price),
      p(leftTroughIdx, leftTrough),
      p(rightTroughIdx, rightTrough),
    ],
    label: inverse ? "Inverse H&S" : "Head and shoulders",
  };
}

/** Library double top/bottom: resistance (or support) across the two peaks/troughs + neckline. */
export function sketchDouble(
  candles: HyperliquidCandle[],
  p1: Swing,
  p2: Swing,
  neckline: number,
  isTop: boolean,
): PatternSketch | undefined {
  const a = candles[p1.idx];
  const b = candles[p2.idx];
  if (!a || !b) return undefined;
  const extra = 8;
  const twin = (p1.price + p2.price) / 2;
  const cap = horizontalLine(candles, p1.idx, p2.idx, twin, extra);
  const neck = horizontalLine(candles, p1.idx, p2.idx, neckline, extra + 4);
  return {
    lines: [cap, neck],
    fill: fillOf(cap, neck),
    anchors: [
      { time: tAt(candles, p1.idx), price: p1.price },
      { time: tAt(candles, p2.idx), price: p2.price },
    ],
    label: isTop ? "Double top" : "Double bottom",
  };
}

/** Back-compat: two-touch converging channel. */
export function sketchConvergingChannels(
  candles: HyperliquidCandle[],
  highs: Swing[],
  lows: Swing[],
): PatternSketch | undefined {
  return sketchTriangle(candles, highs, lows, "symmetrical");
}
