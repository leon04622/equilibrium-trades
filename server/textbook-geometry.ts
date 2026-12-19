/** Price-only geometry shared by the scanner and the chart. All times are Unix seconds. */
import type { HyperliquidCandle } from "./hyperliquid";
import type { PatternSketch, PatternSketchLine, PatternSketchPoint } from "@shared/pattern-sketch";
import type { DetectedPattern, PatternName } from "./sma-detection";
import { candleUnixSec, flagGeometry, medianRange, sketchConvergence, type ChannelKind } from "./pattern-sketch";

export type Pivot = { idx: number; price: number; kind: "H" | "L" };
type Fit = { sketch: PatternSketch; entry: number; stopLoss: number; takeProfit: number; confidence: number };

// Look back far enough to include the pool *before* the whole consolidation.
// Limits are in candles, minimum impulse in percent of the origin price.
const WINDOWS: Record<string, { lookback: number; pole: number; coil: number; minPct: number }> = {
  "1m":  { lookback: 320, pole: 90, coil: 260, minPct: 0.18 },
  "3m":  { lookback: 320, pole: 64, coil: 300, minPct: 0.20 },
  "5m":  { lookback: 320, pole: 56, coil: 250, minPct: 0.22 },
  "15m": { lookback: 200, pole: 48, coil: 120, minPct: 0.22 },
  "30m": { lookback: 180, pole: 40, coil: 96,  minPct: 0.30 },
  "1h":  { lookback: 140, pole: 32, coil: 72,  minPct: 0.70 },
  "2h":  { lookback: 120, pole: 28, coil: 60,  minPct: 0.70 },
  "4h":  { lookback: 110, pole: 24, coil: 52,  minPct: 1.15 },
  "1d":  { lookback: 80,  pole: 18, coil: 38,  minPct: 1.60 },
};

export function supportsReversals(tf: string): boolean {
  return ["30m", "1h", "2h", "4h", "1d"].includes(tf);
}

function point(candles: HyperliquidCandle[], idx: number, price: number): PatternSketchPoint {
  return { time: candleUnixSec(candles[idx]!), price };
}

/** Alternating wick pivots. A single large candle is not two sequential swings. */
export function buildZigZag(candles: HyperliquidCandle[]): Pivot[] {
  if (candles.length < 8) return [];
  const minMove = Math.max(medianRange(candles) * 1.45, Number(candles.at(-1)!.c) * 0.00055);
  let dir = 0;
  let high: Pivot = { idx: 0, price: Number(candles[0]!.h), kind: "H" };
  let low: Pivot = { idx: 0, price: Number(candles[0]!.l), kind: "L" };
  const out: Pivot[] = [];
  for (let i = 1; i < candles.length; i++) {
    const h = Number(candles[i]!.h);
    const l = Number(candles[i]!.l);
    if (dir >= 0 && h > high.price) high = { idx: i, price: h, kind: "H" };
    if (dir <= 0 && l < low.price) low = { idx: i, price: l, kind: "L" };
    if (dir >= 0 && high.idx < i && high.price - l >= minMove) {
      out.push(high);
      dir = -1;
      low = { idx: i, price: l, kind: "L" };
    } else if (dir <= 0 && low.idx < i && h - low.price >= minMove) {
      out.push(low);
      dir = 1;
      high = { idx: i, price: h, kind: "H" };
    }
  }
  if (dir) out.push(dir > 0 ? high : low);
  return out;
}

/** Mirror bear prices so both directions use the same chronological impulse
 * checks. An arbitrary window high minus low can include a dump before a rally
 * or swallow half the coil. Only compare heights of valid pool → peak legs. */
function fitFlag(candles: HyperliquidCandle[], bullish: boolean, tf: string): Fit | null {
  const limits = WINDOWS[tf]!;
  const sign = bullish ? 1 : -1;
  const high = candles.map((c) => sign * Number(bullish ? c.h : c.l));
  const low = candles.map((c) => sign * Number(bullish ? c.l : c.h));
  const close = candles.map((c) => sign * Number(c.c));
  const n = candles.length;
  const typical = medianRange(candles);
  let best: Fit | null = null;
  let bestHeight = 0;
  for (let end = Math.max(2, n - 1 - limits.coil); end <= n - 13; end++) {
    const peak = high[end]!;
    if (peak <= high[end - 1]! || peak < high[end + 1]! || peak < high[end + 2]!) continue;
    const floor = Math.min(...low.slice(end + 1));
    const ceiling = Math.max(...high.slice(end + 1, -2));
    let minLow = low[end]!;
    let minClose = close[end]!;
    let drawdown = 0;
    let travelled = 0;
    for (let start = end - 1; start >= Math.max(0, end - limits.pole); start--) {
      if (high[start]! >= peak) break;
      travelled += Math.abs(close[start + 1]! - close[start]!);
      drawdown = Math.max(drawdown, close[start]! - minClose);
      minClose = Math.min(minClose, close[start]!);
      const origin = low[start]!;
      if (origin >= minLow) continue;
      minLow = origin;
      if (start > 0 && low[start - 1]! < origin) continue;
      const height = peak - origin;
      if (height <= bestHeight || height < Math.max(typical * 4, Math.abs(origin) * limits.minPct / 100)) continue;
      if (peak - floor > height * 0.65 || ceiling - floor > height * 0.7 || ceiling - peak > height * 0.23) continue;
      if (drawdown > height * 0.32 || close[end]! - close[start]! < Math.max(height * 0.48, travelled * 0.35)) continue;
      // A preliminary spike that returns to the pool before the pump is not
      // part of the pole. The second half must have cleared that base.
      const middle = Math.ceil((start + end) / 2);
      if (Math.min(...close.slice(middle, end + 1)) - origin < height * 0.22) continue;
      // Require progress at both ends. A later wick just above the first top
      // doesn't turn all the intervening consolidation into a taller pole.
      const third = Math.ceil((end - start) / 3);
      if (Math.max(...high.slice(start, start + third + 1)) - origin < height * 0.18) continue;
      if (peak - Math.max(...high.slice(start, end - third + 1)) < height * 0.12) continue;
      const geometry = flagGeometry(candles.slice(start, end + 1), candles.slice(end + 1), bullish);
      if (!geometry) continue;
      bestHeight = height;
      best = { ...geometry, confidence: 70 };
    }
  }
  return best;
}

/** A measured move is projected from the actual trigger, never the last
 * *touch* of an old line. The arrowhead and price level are the same price. */
function measuredFit(
  candles: HyperliquidCandle[],
  sketch: PatternSketch,
  entry: number,
  stopLoss: number,
  takeProfit: number,
  confidence: number,
): Fit | null {
  if (!(takeProfit > 0 && stopLoss > 0 && (entry - stopLoss) * (takeProfit - entry) > 0)) return null;
  const now = candleUnixSec(candles.at(-1)!);
  const step = now - candleUnixSec(candles.at(-2)!);
  sketch.lines.push({
    a: { time: now, price: entry },
    b: { time: now + step * 8, price: takeProfit },
    role: "target",
  });
  sketch.levels = [
    { price: entry, label: "Trigger", role: "entry" },
    { price: stopLoss, label: "SL", role: "sl" },
    { price: takeProfit, label: "TP", role: "tp" },
  ];
  return { sketch, entry, stopLoss, takeProfit, confidence };
}

function boundaryAt(rail: PatternSketchLine, time: number): number {
  const { a, b } = rail;
  if (b.time <= a.time) return b.price;
  return b.price + (b.price - a.price) * (time - b.time) / (b.time - a.time);
}

/** Try older pairs as well as the last two pivots: the last two can be
 * micro-swings inside a much larger channel. Prefer the widest valid span. */
function fitChannel(
  candles: HyperliquidCandle[],
  pivots: Pivot[],
  kind: ChannelKind,
  closed: HyperliquidCandle,
): Fit | null {
  const end = candles.length - 1;
  const recent = pivots.filter((p) => p.idx >= end - 56);
  const right = recent.filter((p) => p.idx >= end - 14).reverse();
  const typical = medianRange(candles);
  let newlyFormed: Fit | null = null;
  for (let i = 0; i < recent.length - 3; i++) {
    const first = recent[i]!;
    if (end - first.idx < 14) break;
    for (const second of recent.slice(i + 1, i + 5)) {
      if (first.kind === second.kind) continue;
      const h0 = first.kind === "H" ? first : second;
      const l0 = first.kind === "L" ? first : second;
      for (const h1 of right) {
        if (h1.kind !== "H" || h1.idx <= second.idx) continue;
        for (const l1 of right) {
          if (l1.kind !== "L" || l1.idx <= second.idx) continue;
          // A final touch can complete a new channel, but must not redraw
          // an established rail through the breakout or its live retest.
          const freshTouch = Math.max(h1.idx, l1.idx) >= end - 1;
          if (freshTouch && newlyFormed) continue;
          const sketch = sketchConvergence(candles, [h0, h1], [l0, l1], kind, typical);
          if (!sketch) continue;
          const [upper, lower] = sketch.lines;
          const height = upper!.a.price - lower!.a.price;
          let up = kind !== "descending" && kind !== "rising";
          if (kind === "symmetrical") {
            // An open retest must not flip a confirmed downside break back to bullish.
            const time = candleUnixSec(closed);
            const close = Number(closed.c);
            if (close < boundaryAt(lower!, time)) up = false;
            else if (close <= boundaryAt(upper!, time)) up = Number(candles[end]!.c) >= lower!.b.price;
          }
          const entry = up ? upper!.b.price : lower!.b.price;
          const sl = up ? Math.min(lower!.a.price, lower!.b.price) * 0.998
                        : Math.max(upper!.a.price, upper!.b.price) * 1.002;
          const fit = measuredFit(candles, sketch, entry, sl, entry + (up ? height : -height), 66);
          if (!fit) continue;
          if (!freshTouch) return fit;
          newlyFormed = fit;
        }
      }
    }
  }
  return newlyFormed;
}

/** Reversal structures need an approach from the opposite side, not the
 * middle of a trend or a head assembled from the last few noisy candles. */
function hasApproach(candles: HyperliquidCandle[], first: Pivot, extreme: Pivot, height: number): boolean {
  if (first.idx < 12) return false;
  const before = candles.slice(Math.max(0, first.idx - 32), first.idx);
  const sign = first.kind === "H" ? 1 : -1;
  const prior = before.map((c) => sign * Number(c.c));
  const advance = sign * first.price - Math.min(...prior);
  return advance >= Math.max(height * 0.65, first.price * 0.007)
    && Math.max(...prior) <= sign * extreme.price + height * 0.08
    && sign * first.price - prior[0]! >= height * 0.25;
}

function fitHs(candles: HyperliquidCandle[], pivots: Pivot[], inverse: boolean): Fit | null {
  const sign = inverse ? -1 : 1;
  const end = candles.length - 1;
  const typical = medianRange(candles);
  for (let i = pivots.length - 5; i >= 0; i--) {
    const seq = pivots.slice(i, i + 5);
    const [a, b, head, d, e] = seq;
    if (end - e.idx > 10) break;
    if (a.kind !== (inverse ? "L" : "H") || e.idx === end) continue;
    if (seq.some((p, j) => j > 0 && p.idx - seq[j - 1]!.idx < 3)) continue;
    const left = head.idx - a.idx;
    const right = e.idx - head.idx;
    if (left + right < 16 || left + right > 72 || Math.max(left, right) > 2.2 * Math.min(left, right)) continue;
    const neckAt = (idx: number) => b.price + (d.price - b.price) * (idx - b.idx) / (d.idx - b.idx);
    const height = sign * (head.price - neckAt(head.idx));
    if (height < Math.max(typical * 3, head.price * 0.008)) continue;
    if (Math.abs(b.price - d.price) > height * 0.23) continue;
    if (Math.abs(a.price - e.price) > Math.min(height * 0.2, head.price * 0.007)) continue;
    const shoulders = [a, e];
    if (shoulders.some((s) => sign * (head.price - s.price) < Math.max(height * 0.2, typical)
      || sign * (s.price - neckAt(s.idx)) < height * 0.28)) continue;
    if (!hasApproach(candles, a, head, height)) continue;
    const entry = neckAt(end);
    const last = Number(candles[end]!.c);
    if (sign * (e.price - last) < typical * 0.5 || sign * (entry - last) > height * 0.6) continue;
    const anchors = seq.map((p) => point(candles, p.idx, p.price));
    const lines: PatternSketchLine[] = anchors.slice(1).map((p, j) => ({ a: anchors[j]!, b: p, role: "channel" }));
    lines.push({ a: anchors[1]!, b: point(candles, end, entry), role: "neck" });
    return measuredFit(candles, { lines, anchors, label: inverse ? "Inverse H&S" : "Head and shoulders" },
      entry, head.price * (1 + sign * 0.003), entry - sign * height, 62);
  }
  return null;
}

function fitDouble(candles: HyperliquidCandle[], pivots: Pivot[], isTop: boolean): Fit | null {
  const sign = isTop ? 1 : -1;
  const end = candles.length - 1;
  const typical = medianRange(candles);
  for (let i = pivots.length - 3; i >= 0; i--) {
    const a = pivots[i]!;
    const mid = pivots[i + 1]!;
    const b = pivots[i + 2]!;
    if (end - b.idx > 10) break;
    if (a.kind !== (isTop ? "H" : "L") || b.idx === end) continue;
    if (b.idx - a.idx < 12 || b.idx - a.idx > 56 || Math.min(mid.idx - a.idx, b.idx - mid.idx) < 4) continue;
    const height = sign * ((a.price + b.price) / 2 - mid.price);
    if (height < Math.max(typical * 2.5, a.price * 0.006)) continue;
    if (Math.abs(a.price - b.price) > Math.min(height * 0.2, a.price * 0.003)) continue;
    if (!hasApproach(candles, a, a, height)) continue;
    const last = Number(candles[end]!.c);
    if (sign * (b.price - last) < height * 0.15 || sign * (mid.price - last) > height * 0.6) continue;
    const anchors = [a, mid, b].map((p) => point(candles, p.idx, p.price));
    const lines: PatternSketchLine[] = [
      { a: anchors[0]!, b: anchors[1]!, role: "channel" },
      { a: anchors[1]!, b: anchors[2]!, role: "channel" },
      { a: anchors[1]!, b: point(candles, end, mid.price), role: "neck" },
    ];
    const sl = isTop ? Math.max(a.price, b.price) * 1.002 : Math.min(a.price, b.price) * 0.998;
    return measuredFit(candles, { lines, anchors, label: isTop ? "Double top" : "Double bottom" },
      mid.price, sl, mid.price - sign * height, 58);
  }
  return null;
}

const DISPLAY: Partial<Record<PatternName, string>> = {
  bull_flag: "Bull Flag",
  bear_flag: "Bear Flag",
  ascending_triangle: "Ascending Triangle",
  descending_triangle: "Descending Triangle",
  symmetrical_triangle: "Symmetrical Triangle",
  rising_wedge: "Rising Wedge (Bearish)",
  falling_wedge: "Falling Wedge (Bullish)",
  head_and_shoulders: "Head and Shoulders",
  inverse_head_and_shoulders: "Inverse Head and Shoulders",
  double_top: "Double Top",
  double_bottom: "Double Bottom",
};

/** Binance's last kline normally represents a still-open bar. Its running
 * price can test the trigger, but only a completed close can confirm it. */
function breakoutStatus(
  fit: Fit,
  latest: HyperliquidCandle,
  closed: HyperliquidCandle,
): DetectedPattern["status"] {
  const sign = fit.takeProfit > fit.entry ? 1 : -1;
  const boundary = fit.sketch.lines.find((l) =>
    (l.role === "channel" || l.role === "neck") && l.b.price === fit.entry);
  const time = candleUnixSec(closed);
  const entry = boundary ? boundaryAt(boundary, time) : fit.entry;
  if (sign * (Number(closed.c) - entry) > 0) {
    // For a sloping boundary the price on the closed candle is the trigger.
    // Keep the measured move, labels and scanner prices tied to that point.
    const arrow = fit.sketch.lines.find((l) => l.role === "target");
    if (arrow && closed !== latest) {
      fit.takeProfit += entry - fit.entry;
      fit.entry = entry;
      arrow.a = { time, price: entry };
      arrow.b.price = fit.takeProfit;
      for (const level of fit.sketch.levels ?? []) {
        if (level.role === "entry") level.price = entry;
        if (level.role === "tp") level.price = fit.takeProfit;
      }
    }
    return "breakout_confirmed";
  }
  return sign * (Number(latest.c) - fit.entry) > 0 ? "breakout_pending" : "forming";
}

/** Fit once per name, including for secondary detectors and all lifecycle stages. */
export function detectTextbookPatterns(
  candles: HyperliquidCandle[],
  timeframe: string,
  nowMs = Date.now(),
): DetectedPattern[] {
  const limits = WINDOWS[timeframe];
  if (!limits || candles.length < 14) return [];
  const slice = candles.slice(-limits.lookback);
  const pivots = buildZigZag(slice);
  const latest = slice.at(-1)!;
  const currentPrice = Number(latest.c);
  const intervalSec = parseInt(timeframe, 10) * (timeframe.endsWith("m") ? 60 : timeframe.endsWith("h") ? 3600 : 86400);
  const closed = (candleUnixSec(latest) + intervalSec) * 1000 <= nowMs ? latest : slice.at(-2)!;
  const out: DetectedPattern[] = [];
  const add = (name: PatternName, fit: Fit | null) => {
    if (!fit) return;
    const status = breakoutStatus(fit, latest, closed);
    out.push({
      name,
      displayName: DISPLAY[name] ?? name,
      status,
      entryPrice: fit.entry,
      stopLoss: fit.stopLoss,
      takeProfit: fit.takeProfit,
      breakoutLevel: fit.entry,
      currentPrice,
      confidence: status === "forming" ? fit.confidence + 8 : fit.confidence,
      sketch: fit.sketch,
    });
  };
  // Flags don't require four zigzag pivots. A clean pole and shallow coil
  // often have fewer swings than a scanner tuned for reversals will return.
  add("bull_flag", fitFlag(slice, true, timeframe));
  add("bear_flag", fitFlag(slice, false, timeframe));
  add("ascending_triangle", fitChannel(slice, pivots, "ascending", closed));
  add("descending_triangle", fitChannel(slice, pivots, "descending", closed));
  add("symmetrical_triangle", fitChannel(slice, pivots, "symmetrical", closed));
  add("rising_wedge", fitChannel(slice, pivots, "rising", closed));
  add("falling_wedge", fitChannel(slice, pivots, "falling", closed));
  if (supportsReversals(timeframe)) {
    add("head_and_shoulders", fitHs(slice, pivots, false));
    add("inverse_head_and_shoulders", fitHs(slice, pivots, true));
    add("double_top", fitDouble(slice, pivots, true));
    add("double_bottom", fitDouble(slice, pivots, false));
  }
  return out;
}

/** Secondary detectors may improve confidence, never supply unverified lines,
 * stale levels, or a different lifecycle stage for the same geometry. */
export function refineWithTextbook(
  candles: HyperliquidCandle[],
  pattern: DetectedPattern,
  timeframe: string,
  fitted = detectTextbookPatterns(candles, timeframe),
): DetectedPattern | null {
  const name = pattern.name === "bullish_pennant" ? "bull_flag"
    : pattern.name === "bearish_pennant" ? "bear_flag" : pattern.name;
  const fit = fitted.find((p) => p.name === name);
  return fit ? { ...fit, confidence: Math.max(fit.confidence, pattern.confidence) } : null;
}
