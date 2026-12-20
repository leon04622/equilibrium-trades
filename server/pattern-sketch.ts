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

/** Offline/metadata-outage fallback only. Ignore padded zeros and floating
 * point residue; the exchange's PRICE_FILTER takes precedence when available. */
export function observedPriceTick(candles: HyperliquidCandle[]): number {
  let decimals = 0;
  for (const c of candles.slice(-64)) {
    for (const raw of [c.o, c.h, c.l, c.c]) {
      const [value, exponent] = Number(Number(raw).toPrecision(10)).toString().split("e");
      decimals = Math.max(decimals, (value!.split(".")[1]?.length ?? 0) - Number(exponent ?? 0));
    }
  }
  return 10 ** -decimals;
}

/** Crypto Lifer: the stop is one tick past the wick that kills the idea
 * (flag = pole origin / pool; wedge = last extreme; triangle = opposite touch). */
export function structuralStop(wick: number, long: boolean, tick: number): number {
  return Number((wick + (long ? -tick : tick)).toPrecision(14));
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

export type ChannelKind = "ascending" | "descending" | "symmetrical" | "rising" | "falling";
export const MAX_CHANNEL_BARS = 80;

/** Both edges must describe the same recent stretch of candles. Compare gaps
 * at common x coordinates, not high and low prices from different bars. */
export function sketchConvergence(
  candles: HyperliquidCandle[],
  highs: Swing[],
  lows: Swing[],
  kind: ChannelKind,
  typicalRange: number,
): PatternSketch | undefined {
  if (highs.length < 2 || lows.length < 2 || candles.length === 0) return undefined;
  const h0 = highs[0]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[0]!;
  const l1 = lows[lows.length - 1]!;
  const end = candles.length - 1;
  const start = Math.min(h0.idx, l0.idx);
  const span = end - start;
  const wedge = kind === "rising" || kind === "falling";
  if (span < (wedge ? 12 : 10) || span > MAX_CHANNEL_BARS) return undefined;
  // H-L-L-H can just be a dump and recovery. Require a complete return
  // to each rail in turn (H-L-H-L or its mirror), with both rails current.
  if ((h0.idx - l0.idx) * (h1.idx - l1.idx) <= 0 || Math.abs(h0.idx - l0.idx) > span * 0.38) return undefined;
  if (Math.min(h1.idx - h0.idx, l1.idx - l0.idx) < Math.max(wedge ? 7 : 5, span * 0.32)) return undefined;
  if (end - Math.max(h1.idx, l1.idx) > Math.min(10, span * 0.35)
    || end - Math.min(h1.idx, l1.idx) > Math.min(16, span * 0.48)) return undefined;
  if (Math.min(h1.idx, l1.idx) <= Math.max(h0.idx, l0.idx)) return undefined;

  const dh = h1.price - h0.price;
  const dl = l1.price - l0.price;
  const scale = (h0.price + l0.price) / 2;
  const tilt = Math.max(typicalRange, scale * (wedge ? 0.0018 : 0.0008));
  const flat = Math.max(typicalRange * 0.5, scale * 0.00045);
  if (kind === "rising" && (dh < tilt || dl < tilt)) return undefined;
  if (kind === "falling" && (dh > -tilt || dl > -tilt)) return undefined;
  if (kind === "ascending" && (Math.abs(dh) > flat || dl < tilt)) return undefined;
  if (kind === "descending" && (Math.abs(dl) > flat || dh > -tilt)) return undefined;
  if (kind === "symmetrical" && (dh > -tilt || dl < tilt)) return undefined;

  const slopeH = kind === "ascending" ? 0 : dh / (h1.idx - h0.idx);
  const slopeL = kind === "descending" ? 0 : dl / (l1.idx - l0.idx);
  if (slopeL <= slopeH) return undefined;
  const top = (i: number) => h0.price + (kind === "ascending" ? dh / 2 : slopeH * (i - h0.idx));
  const bottom = (i: number) => l0.price + (kind === "descending" ? dl / 2 : slopeL * (i - l0.idx));
  const width = top(start) - bottom(start);
  const remaining = top(end) - bottom(end);
  if (width < Math.max(typicalRange * 2.4, scale * (wedge ? 0.003 : 0.0015))) return undefined;
  if (remaining < Math.max(typicalRange * 0.55, width * 0.15) || remaining > width * 0.88) return undefined;
  if (wedge && Math.min(Math.abs(dh), Math.abs(dl)) < width * 0.14) return undefined;

  // A couple of wicks can probe the rails. Don't draw through bodies or a
  // previous dump. Only the final two candles can be breaking the structure.
  const tolerance = Math.max(typicalRange * 0.35, width * 0.035);
  let probes = 0;
  for (let i = start; i <= end; i++) {
    const bar = candles[i]!;
    const hi = top(i);
    const lo = bottom(i);
    const close = Number(bar.c);
    const above = close > hi + tolerance;
    const below = close < lo - tolerance;
    if (above || below) {
      if (i < end - 1 || Math.max(close - hi, lo - close) > width * 0.5) return undefined;
      if (above && (kind === "rising" || kind === "descending")) return undefined;
      if (below && (kind === "falling" || kind === "ascending")) return undefined;
    }
    if (i < end - 1) {
      const pierce = Math.max(Number(bar.h) - hi, lo - Number(bar.l));
      if (pierce > tolerance * 3 || (pierce > tolerance && ++probes > span * 0.12)) return undefined;
    }
  }
  const edge = (price: (i: number) => number): PatternSketchLine => ({
    a: { time: tAt(candles, start), price: price(start) },
    b: { time: tAt(candles, end), price: price(end) },
    role: "channel",
  });
  return {
    lines: [edge(top), edge(bottom)],
    anchors: [h0, h1, l0, l1].map(({ idx, price }) => ({ time: tAt(candles, idx), price })),
    label: `${kind[0]!.toUpperCase()}${kind.slice(1)} ${wedge ? "wedge" : "triangle"}`,
  };
}

export function medianRange(candles: HyperliquidCandle[], look = 48): number {
  const ranges = candles.slice(-look).map((c) => Number(c.h) - Number(c.l)).sort((a, b) => a - b);
  return ranges[Math.floor(ranges.length / 2)] ?? 0;
}

export function sketchTriangle(
  candles: HyperliquidCandle[],
  highs: Swing[],
  lows: Swing[],
  kind: "ascending" | "descending" | "symmetrical",
): PatternSketch | undefined {
  return sketchConvergence(candles, highs, lows, kind, medianRange(candles));
}

export function sketchWedge(
  candles: HyperliquidCandle[],
  highs: Swing[],
  lows: Swing[],
  kind: "rising" | "falling",
): PatternSketch | undefined {
  return sketchConvergence(candles, highs, lows, kind, medianRange(candles));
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

/** Draw the whole coil, including any consolidation the candidate detector
 * grouped with the pole. The last two closes may be testing/breaking the cap. */
export function flagGeometry(
  pole: HyperliquidCandle[],
  flag: HyperliquidCandle[],
  bullish: boolean,
  options: { minCoil?: number; tick?: number; live?: boolean } = {},
): { sketch: PatternSketch; entry: number; stopLoss: number; takeProfit: number } | undefined {
  if (pole.length < 2) return undefined;
  const poleHi = extremeBar(pole, "high");
  const poleLo = extremeBar(pole, "low");
  if (!poleHi || !poleLo) return undefined;
  const start = bullish ? poleLo : poleHi;
  const end = bullish ? poleHi : poleLo;
  if (end.idx <= start.idx) return undefined;

  const coil = pole.slice(end.idx + 1).concat(flag);
  // A textbook flag can start coiling on the first 4 bars after the pole.
  // Waiting for 8–12 bars hides the live setup after a single impulse candle.
  if (coil.length < Math.max(4, options.minCoil ?? 4)) return undefined;
  const body = coil.slice(0, -2);
  if (body.length < 2) return undefined;
  const width = extremeBar(body, "high")!.price - extremeBar(body, "low")!.price;
  const height = poleHi.price - poleLo.price;
  const typical = Math.min(medianRange(pole), medianRange(body));
  const minWidth = Math.max(height * 0.03, typical * 0.55);
  if (width <= 0 || width < minWidth || width > height * 0.72) return undefined;
  const t0 = tAt(pole, end.idx);
  const step = barStep(coil);
  const t1 = tAt(coil, coil.length - 1);
  const left = Math.ceil(body.length * 0.4);
  const right = body.length - left;
  const sideChange = (upper: boolean) => {
    const side = upper ? "high" : "low";
    const first = extremeBar(body.slice(0, left), side)!;
    const last = extremeBar(body.slice(right), side)!;
    return last.price - first.price;
  };
  const pennant = bullish
    ? sideChange(true) < -width * 0.04 && sideChange(false) > width * 0.04
    : sideChange(true) < -width * 0.04 && sideChange(false) > width * 0.04;
  const rail = (upper: boolean): PatternSketchLine => {
    const side = upper ? "high" : "low";
    const sign = upper ? 1 : -1;
    const first = extremeBar(body.slice(0, left), side)!;
    const last = extremeBar(body.slice(right), side)!;
    const change = last.price - first.price;
    const flat = !pennant && upper === bullish && sign * change >= -width * 0.22;
    const slope = flat ? 0 : change / Math.max(1, right + last.idx - first.idx);
    const intercepts = body.map((c, i) => sign * (Number(upper ? c.h : c.l) - slope * (i + 1)));
    intercepts.sort((a, b) => b - a);
    const intercept = sign * Math.max(
      intercepts[Math.floor(body.length * 0.04)]!,
      ...body.map((c, i) => sign * (Number(c.c) - slope * (i + 1))),
    );
    return {
      a: { time: t0, price: intercept },
      b: { time: t1, price: intercept + slope * coil.length },
      role: "channel",
    };
  };
  const boxHigh = extremeBar(body, "high")!.price;
  const boxLow = extremeBar(body, "low")!.price;
  const candidates: { upper: PatternSketchLine; lower: PatternSketchLine }[] = [
    { upper: rail(true), lower: rail(false) },
    {
      upper: { a: { time: t0, price: boxHigh }, b: { time: t1, price: boxHigh }, role: "channel" },
      lower: { a: { time: t0, price: boxLow }, b: { time: t1, price: boxLow }, role: "channel" },
    },
  ];
  const tick = options.tick ?? observedPriceTick(pole.concat(coil));
  const stopLoss = structuralStop(start.price, bullish, tick);
  const lastClose = Number(coil[coil.length - 1]!.c);
  const closed = Number(coil.at(options.live ? -2 : -1)!.c);
  const tolerance = Math.max(width * 0.1, typical * 0.45);
  for (const { upper, lower } of candidates) {
    const opening = upper.a.price - lower.a.price;
    const closing = upper.b.price - lower.b.price;
    // A bull pennant may close almost to a point. Reject only an expanding coil
    // or a negative/crossed channel. TP is still one pole height from the trigger.
    if (opening < width * 0.35 || opening > width * 1.55 || closing < 0 || closing > opening * 1.08) continue;
    const trigger = bullish ? upper.b : lower.b;
    const entry = trigger.price;
    const takeProfit = entry + (bullish ? height : -height);
    if (!(stopLoss > 0 && takeProfit > 0 && (entry - stopLoss) * (takeProfit - entry) > 0)) continue;
    if (bullish ? lastClose <= stopLoss || lastClose >= takeProfit
                : lastClose >= stopLoss || lastClose <= takeProfit) continue;
    // A temporary probe through the other rail is not a completed channel
    // failure. The educational stop stays at the impulse origin in either case.
    const opposite = bullish ? lower : upper;
    const railAtClose = opposite.b.price - (options.live ? (opposite.b.price - opposite.a.price) / coil.length : 0);
    if (bullish ? closed < railAtClose - tolerance : closed > railAtClose + tolerance) continue;
    const sketch: PatternSketch = {
      lines: [
        { a: { time: tAt(pole, start.idx), price: start.price }, b: { time: t0, price: end.price }, role: "pole" },
        upper,
        lower,
        { a: trigger, b: { time: t1 + step * 8, price: takeProfit }, role: "target" },
      ],
      label: bullish ? "Bull flag" : "Bear flag",
      levels: [
        { price: entry, label: "Trigger", role: "entry" },
        { price: stopLoss, label: "SL", role: "sl" },
        { price: takeProfit, label: "TP", role: "tp" },
      ],
    };
    return { sketch, entry, stopLoss, takeProfit };
  }
  return undefined;
}

export function sketchFlagChannel(
  pole: HyperliquidCandle[],
  flag: HyperliquidCandle[],
  bullish: boolean,
  _trade?: { stopLoss: number; takeProfit: number; entry: number },
): PatternSketch | undefined {
  return flagGeometry(pole, flag, bullish)?.sketch;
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
