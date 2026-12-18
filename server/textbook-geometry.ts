/**
 * Textbook pattern geometry from zigzag swings — drawings follow the actual
 * pole / channel / neckline touches instead of a min-max box on a fixed window.
 */
import type { HyperliquidCandle } from "./hyperliquid";
import type { PatternSketch, PatternSketchLine, PatternSketchPoint } from "@shared/pattern-sketch";
import type { DetectedPattern, PatternName } from "./sma-detection";
import { candleUnixSec } from "./pattern-sketch";

export type Pivot = { idx: number; price: number; kind: "H" | "L" };

function px(c: HyperliquidCandle, field: "h" | "l" | "c"): number {
  return parseFloat(c[field]);
}

function tOf(candles: HyperliquidCandle[], idx: number): number {
  const i = Math.max(0, Math.min(candles.length - 1, idx));
  return candleUnixSec(candles[i]!);
}

function barSec(candles: HyperliquidCandle[]): number {
  if (candles.length < 2) return 60;
  return Math.max(1, tOf(candles, candles.length - 1) - tOf(candles, candles.length - 2));
}

function medianRange(candles: HyperliquidCandle[], look = 48): number {
  const slice = candles.slice(-Math.min(look, candles.length));
  const rs = slice.map((c) => Math.max(1e-12, px(c, "h") - px(c, "l"))).sort((a, b) => a - b);
  return rs[Math.floor(rs.length / 2)] ?? 0;
}

/** Zigzag in price units (≈ 2.3× typical candle range). */
export function buildZigZag(candles: HyperliquidCandle[]): Pivot[] {
  if (candles.length < 8) return [];
  const atr = medianRange(candles);
  const last = px(candles[candles.length - 1]!, "c");
  const minMove = Math.max(atr * 2.3, last * 0.0009);
  const n = candles.length;
  let dir = 0;
  let extIdx = 0;
  let extPrice = px(candles[0]!, "h");
  const out: Pivot[] = [];

  for (let i = 1; i < n; i++) {
    const h = px(candles[i]!, "h");
    const l = px(candles[i]!, "l");
    if (dir === 0) {
      const up = h - px(candles[0]!, "l");
      const dn = px(candles[0]!, "h") - l;
      if (up >= minMove && up >= dn) {
        dir = 1;
        extIdx = i;
        extPrice = h;
      } else if (dn >= minMove) {
        dir = -1;
        extIdx = i;
        extPrice = l;
      }
      continue;
    }
    if (dir === 1) {
      if (h >= extPrice) {
        extPrice = h;
        extIdx = i;
      }
      if (extPrice - l >= minMove) {
        out.push({ idx: extIdx, price: extPrice, kind: "H" });
        dir = -1;
        extIdx = i;
        extPrice = l;
      }
    } else {
      if (l <= extPrice) {
        extPrice = l;
        extIdx = i;
      }
      if (h - extPrice >= minMove) {
        out.push({ idx: extIdx, price: extPrice, kind: "L" });
        dir = 1;
        extIdx = i;
        extPrice = h;
      }
    }
  }
  const lastIdx = out[out.length - 1]?.idx ?? -1;
  if (extIdx > lastIdx && dir !== 0) {
    out.push({ idx: extIdx, price: extPrice, kind: dir === 1 ? "H" : "L" });
  }
  return out;
}

function pt(candles: HyperliquidCandle[], idx: number, price: number): PatternSketchPoint {
  return { time: tOf(candles, idx), price };
}

function line(
  candles: HyperliquidCandle[],
  i0: number,
  p0: number,
  i1: number,
  p1: number,
  extraBars: number,
  role: PatternSketchLine["role"],
): PatternSketchLine {
  const a = pt(candles, i0, p0);
  const b0 = pt(candles, i1, p1);
  const toT = tOf(candles, candles.length - 1) + barSec(candles) * extraBars;
  const dt = b0.time - a.time;
  const b =
    dt === 0
      ? { time: toT, price: p1 }
      : { time: toT, price: a.price + ((p1 - p0) / dt) * (toT - a.time) };
  return { a, b, role };
}

function parallelThrough(
  upper: PatternSketchLine,
  through: PatternSketchPoint,
  role: PatternSketchLine["role"],
): PatternSketchLine {
  const dt = upper.b.time - upper.a.time;
  const slope = dt === 0 ? 0 : (upper.b.price - upper.a.price) / dt;
  return {
    a: { time: through.time, price: through.price },
    b: { time: upper.b.time, price: through.price + slope * (upper.b.time - through.time) },
    role,
  };
}

function levelsOf(entry: number, sl: number, tp: number) {
  return [
    { price: entry, label: "Trigger", role: "entry" as const },
    { price: sl, label: "SL", role: "sl" as const },
    { price: tp, label: "TP", role: "tp" as const },
  ];
}

function lastPrice(candles: HyperliquidCandle[]): number {
  return px(candles[candles.length - 1]!, "c");
}

type Fit = { sketch: PatternSketch; entry: number; stopLoss: number; takeProfit: number; confidence: number };

function fitBearFlag(candles: HyperliquidCandle[], pivots: Pivot[]): Fit | null {
  const recent = pivots.slice(-10);
  const lows = recent.filter((p) => p.kind === "L");
  const highs = recent.filter((p) => p.kind === "H");
  if (lows.length < 2 || highs.length < 2) return null;
  const poleLow = lows.reduce((a, b) => (a.price <= b.price ? a : b));
  const lastLow = lows[lows.length - 1]!;
  if (poleLow.idx === lastLow.idx) return null;
  const poleHighs = highs.filter((h) => h.idx < poleLow.idx);
  const flagHighs = highs.filter((h) => h.idx > poleLow.idx);
  if (poleHighs.length < 1 || flagHighs.length < 2) return null;
  const poleHigh = poleHighs.reduce((a, b) => (a.price >= b.price ? a : b));
  const h0 = flagHighs[0]!;
  const h1 = flagHighs[flagHighs.length - 1]!;
  const poleH = poleHigh.price - poleLow.price;
  if (poleH <= 0) return null;
  const polePct = (poleH / poleHigh.price) * 100;
  if (polePct < 0.22) return null;
  if (lastLow.price < poleLow.price * 0.998) return null;
  if (h1.price < h0.price * 0.985) return null;
  if ((h1.price - poleLow.price) / poleH > 0.62) return null;
  const extra = 2;
  const upper = line(candles, h0.idx, h0.price, h1.idx, h1.price, extra, "channel");
  const lower = parallelThrough(upper, pt(candles, poleLow.idx, poleLow.price), "channel");
  const pole: PatternSketchLine = {
    a: pt(candles, poleHigh.idx, poleHigh.price),
    b: pt(candles, poleLow.idx, poleLow.price),
    role: "pole",
  };
  const entry = Math.min(lower.b.price, lastLow.price);
  const sl = Math.max(h0.price, h1.price) * 1.0015;
  const tp = entry - poleH;
  const trigger: PatternSketchLine = {
    a: { time: lower.b.time, price: entry },
    b: { time: lower.b.time + barSec(candles) * 8, price: tp },
    role: "target",
  };
  return {
    confidence: 62,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [pole, upper, lower, trigger],
      fill: [upper.a, upper.b, lower.b, lower.a],
      anchors: [pole.a, pole.b, upper.a, upper.b, lower.a],
      label: "Bear flag",
      levels: levelsOf(entry, sl, tp),
    },
  };
}

function fitBullFlag(candles: HyperliquidCandle[], pivots: Pivot[]): Fit | null {
  const recent = pivots.slice(-10);
  const highs = recent.filter((p) => p.kind === "H");
  const lows = recent.filter((p) => p.kind === "L");
  if (highs.length < 2 || lows.length < 2) return null;
  const poleHigh = highs.reduce((a, b) => (a.price >= b.price ? a : b));
  const lastHigh = highs[highs.length - 1]!;
  if (poleHigh.idx === lastHigh.idx) return null;
  const poleLows = lows.filter((l) => l.idx < poleHigh.idx);
  const flagLows = lows.filter((l) => l.idx > poleHigh.idx);
  if (poleLows.length < 1 || flagLows.length < 2) return null;
  const poleLow = poleLows.reduce((a, b) => (a.price <= b.price ? a : b));
  const l0 = flagLows[0]!;
  const l1 = flagLows[flagLows.length - 1]!;
  const poleH = poleHigh.price - poleLow.price;
  if (poleH <= 0) return null;
  if ((poleH / poleLow.price) * 100 < 0.22) return null;
  if (lastHigh.price > poleHigh.price * 1.002) return null;
  if (l1.price > l0.price * 1.015) return null;
  if ((poleHigh.price - l1.price) / poleH > 0.62) return null;
  const extra = 2;
  const lower = line(candles, l0.idx, l0.price, l1.idx, l1.price, extra, "channel");
  const upper = parallelThrough(lower, pt(candles, poleHigh.idx, poleHigh.price), "channel");
  const pole: PatternSketchLine = {
    a: pt(candles, poleLow.idx, poleLow.price),
    b: pt(candles, poleHigh.idx, poleHigh.price),
    role: "pole",
  };
  const entry = Math.max(upper.b.price, lastHigh.price);
  const sl = Math.min(l0.price, l1.price) * 0.9985;
  const tp = entry + poleH;
  const trigger: PatternSketchLine = {
    a: { time: upper.b.time, price: entry },
    b: { time: upper.b.time + barSec(candles) * 8, price: tp },
    role: "target",
  };
  return {
    confidence: 62,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [pole, upper, lower, trigger],
      fill: [upper.a, upper.b, lower.b, lower.a],
      anchors: [pole.a, pole.b, lower.a, lower.b, upper.a],
      label: "Bull flag",
      levels: levelsOf(entry, sl, tp),
    },
  };
}

function fitTriangle(
  candles: HyperliquidCandle[],
  pivots: Pivot[],
  kind: "ascending" | "descending" | "symmetrical",
): Fit | null {
  const highs = pivots.filter((p) => p.kind === "H").slice(-3);
  const lows = pivots.filter((p) => p.kind === "L").slice(-3);
  if (highs.length < 2 || lows.length < 2) return null;
  const h0 = highs[highs.length - 2]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[lows.length - 2]!;
  const l1 = lows[lows.length - 1]!;
  if (h1.idx === h0.idx || l1.idx === l0.idx) return null;
  const highFlat = Math.abs(h1.price - h0.price) / h0.price < 0.003;
  const lowFlat = Math.abs(l1.price - l0.price) / l0.price < 0.003;
  const highsDown = h1.price < h0.price * 0.997;
  const lowsUp = l1.price > l0.price * 1.003;
  if (kind === "ascending" && !(highFlat && lowsUp)) return null;
  if (kind === "descending" && !(lowFlat && highsDown)) return null;
  if (kind === "symmetrical" && !(highsDown && lowsUp)) return null;
  if (l1.price >= Math.min(h0.price, h1.price)) return null;
  const extra = 1;
  const res = Math.max(h0.price, h1.price);
  const sup = Math.min(l0.price, l1.price);
  const upper =
    kind === "ascending"
      ? line(candles, h0.idx, res, h1.idx, res, extra, "channel")
      : line(candles, h0.idx, h0.price, h1.idx, h1.price, extra, "channel");
  const lower =
    kind === "descending"
      ? line(candles, l0.idx, sup, l1.idx, sup, extra, "channel")
      : line(candles, l0.idx, l0.price, l1.idx, l1.price, extra, "channel");
  if (kind !== "descending" && lower.b.price >= upper.b.price) return null;
  const height = res - sup;
  let entry: number;
  let sl: number;
  let tp: number;
  if (kind === "descending") {
    entry = sup;
    sl = res * 1.002;
    tp = entry - height;
  } else {
    entry = kind === "ascending" ? res : Math.max(h0.price, h1.price);
    sl = sup * 0.998;
    tp = entry + height;
  }
  return {
    confidence: 58,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [upper, lower],
      fill: [upper.a, upper.b, lower.b, lower.a],
      anchors: [pt(candles, h0.idx, h0.price), pt(candles, h1.idx, h1.price), pt(candles, l0.idx, l0.price), pt(candles, l1.idx, l1.price)],
      label:
        kind === "ascending"
          ? "Ascending triangle"
          : kind === "descending"
            ? "Descending triangle"
            : "Symmetrical triangle",
      levels: levelsOf(entry, sl, tp),
    },
  };
}

function fitHs(candles: HyperliquidCandle[], pivots: Pivot[], inverse: boolean): Fit | null {
  if (pivots.length < 5) return null;
  const seq = pivots.slice(-7);
  for (let i = 0; i <= seq.length - 5; i++) {
    const a = seq[i]!;
    const b = seq[i + 1]!;
    const c = seq[i + 2]!;
    const d = seq[i + 3]!;
    const e = seq[i + 4]!;
    if (inverse) {
      if (!(a.kind === "L" && b.kind === "H" && c.kind === "L" && d.kind === "H" && e.kind === "L")) continue;
      if (!(c.price < a.price && c.price < e.price)) continue;
      if (Math.abs(a.price - e.price) / ((a.price + e.price) / 2) > 0.012) continue;
      if (c.price > a.price * 0.996) continue;
      const neck = (b.price + d.price) / 2;
      const height = neck - c.price;
      if (height / neck < 0.003) continue;
      const entry = neck;
      const sl = c.price * 0.997;
      const tp = neck + height;
      const neckLn = line(candles, b.idx, b.price, d.idx, d.price, 3, "neck");
      return {
        confidence: 60,
        entry,
        stopLoss: sl,
        takeProfit: tp,
        sketch: {
          lines: [
            { a: pt(candles, a.idx, a.price), b: pt(candles, b.idx, b.price), role: "channel" },
            { a: pt(candles, b.idx, b.price), b: pt(candles, c.idx, c.price), role: "channel" },
            { a: pt(candles, c.idx, c.price), b: pt(candles, d.idx, d.price), role: "channel" },
            { a: pt(candles, d.idx, d.price), b: pt(candles, e.idx, e.price), role: "channel" },
            neckLn,
            {
              a: { time: neckLn.b.time, price: entry },
              b: { time: neckLn.b.time + barSec(candles) * 8, price: tp },
              role: "target",
            },
          ],
          anchors: [pt(candles, a.idx, a.price), pt(candles, c.idx, c.price), pt(candles, e.idx, e.price), pt(candles, b.idx, b.price), pt(candles, d.idx, d.price)],
          label: "Inverse H&S",
          levels: levelsOf(entry, sl, tp),
        },
      };
    }
    if (!(a.kind === "H" && b.kind === "L" && c.kind === "H" && d.kind === "L" && e.kind === "H")) continue;
    if (!(c.price > a.price && c.price > e.price)) continue;
    if (Math.abs(a.price - e.price) / ((a.price + e.price) / 2) > 0.012) continue;
    if (c.price < a.price * 1.004) continue;
    const neck = (b.price + d.price) / 2;
    const height = c.price - neck;
    if (height / c.price < 0.003) continue;
    const entry = neck;
    const sl = c.price * 1.003;
    const tp = neck - height;
    const neckLn = line(candles, b.idx, b.price, d.idx, d.price, 3, "neck");
    return {
      confidence: 60,
      entry,
      stopLoss: sl,
      takeProfit: tp,
      sketch: {
        lines: [
          { a: pt(candles, a.idx, a.price), b: pt(candles, b.idx, b.price), role: "channel" },
          { a: pt(candles, b.idx, b.price), b: pt(candles, c.idx, c.price), role: "channel" },
          { a: pt(candles, c.idx, c.price), b: pt(candles, d.idx, d.price), role: "channel" },
          { a: pt(candles, d.idx, d.price), b: pt(candles, e.idx, e.price), role: "channel" },
          neckLn,
          {
            a: { time: neckLn.b.time, price: entry },
            b: { time: neckLn.b.time + barSec(candles) * 8, price: tp },
            role: "target",
          },
        ],
        anchors: [pt(candles, a.idx, a.price), pt(candles, c.idx, c.price), pt(candles, e.idx, e.price), pt(candles, b.idx, b.price), pt(candles, d.idx, d.price)],
        label: "Head and shoulders",
        levels: levelsOf(entry, sl, tp),
      },
    };
  }
  return null;
}

function fitDouble(candles: HyperliquidCandle[], pivots: Pivot[], isTop: boolean): Fit | null {
  const peaks = pivots.filter((p) => p.kind === (isTop ? "H" : "L")).slice(-4);
  if (peaks.length < 2) return null;
  const p1 = peaks[peaks.length - 2]!;
  const p2 = peaks[peaks.length - 1]!;
  const mid = (p1.price + p2.price) / 2;
  if (Math.abs(p1.price - p2.price) / mid > 0.0045) return null;
  if (p2.idx - p1.idx < 6) return null;
  const between = candles.slice(p1.idx, p2.idx + 1);
  const neck = isTop
    ? Math.min(...between.map((c) => px(c, "l")))
    : Math.max(...between.map((c) => px(c, "h")));
  const height = Math.abs(mid - neck);
  if (height / mid < 0.002) return null;
  const extra = 4;
  const cap = line(candles, p1.idx, mid, p2.idx, mid, extra, "channel");
  const neckLn = line(candles, p1.idx, neck, p2.idx, neck, extra + 2, "neck");
  const entry = neck;
  const sl = isTop ? mid * 1.003 : mid * 0.997;
  const tp = isTop ? neck - height : neck + height;
  return {
    confidence: 58,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [
        cap,
        neckLn,
        {
          a: { time: neckLn.b.time, price: entry },
          b: { time: neckLn.b.time + barSec(candles) * 8, price: tp },
          role: "target",
        },
      ],
      fill: [cap.a, cap.b, neckLn.b, neckLn.a],
      anchors: [pt(candles, p1.idx, p1.price), pt(candles, p2.idx, p2.price)],
      label: isTop ? "Double top" : "Double bottom",
      levels: levelsOf(entry, sl, tp),
    },
  };
}

function fitWedge(candles: HyperliquidCandle[], pivots: Pivot[], rising: boolean): Fit | null {
  const highs = pivots.filter((p) => p.kind === "H").slice(-3);
  const lows = pivots.filter((p) => p.kind === "L").slice(-3);
  if (highs.length < 2 || lows.length < 2) return null;
  const h0 = highs[highs.length - 2]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[lows.length - 2]!;
  const l1 = lows[lows.length - 1]!;
  const highUp = h1.price > h0.price * 1.002;
  const highDn = h1.price < h0.price * 0.998;
  const lowUp = l1.price > l0.price * 1.002;
  const lowDn = l1.price < l0.price * 0.998;
  if (rising && !(highUp && lowUp && l1.price - l0.price > h1.price - h0.price)) return null;
  if (!rising && !(highDn && lowDn && h0.price - h1.price > l0.price - l1.price)) return null;
  const extra = 1;
  const upper = line(candles, h0.idx, h0.price, h1.idx, h1.price, extra, "channel");
  const lower = line(candles, l0.idx, l0.price, l1.idx, l1.price, extra, "channel");
  if (rising && lower.b.price >= upper.b.price) return null;
  if (!rising && lower.b.price >= upper.b.price) return null;
  const height = Math.abs(h0.price - l0.price);
  const entry = rising ? lower.b.price : upper.b.price;
  const sl = rising ? Math.max(h0.price, h1.price) * 1.002 : Math.min(l0.price, l1.price) * 0.998;
  const tp = rising ? entry - height : entry + height;
  return {
    confidence: 55,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [upper, lower],
      fill: [upper.a, upper.b, lower.b, lower.a],
      anchors: [pt(candles, h0.idx, h0.price), pt(candles, h1.idx, h1.price), pt(candles, l0.idx, l0.price), pt(candles, l1.idx, l1.price)],
      label: rising ? "Rising wedge" : "Falling wedge",
      levels: levelsOf(entry, sl, tp),
    },
  };
}

function fitForName(candles: HyperliquidCandle[], name: PatternName): Fit | null {
  const pivots = buildZigZag(candles);
  if (pivots.length < 4) return null;
  switch (name) {
    case "bear_flag":
    case "bearish_pennant":
      return fitBearFlag(candles, pivots);
    case "bull_flag":
    case "bullish_pennant":
      return fitBullFlag(candles, pivots);
    case "ascending_triangle":
      return fitTriangle(candles, pivots, "ascending");
    case "descending_triangle":
      return fitTriangle(candles, pivots, "descending");
    case "symmetrical_triangle":
      return fitTriangle(candles, pivots, "symmetrical");
    case "head_and_shoulders":
      return fitHs(candles, pivots, false);
    case "inverse_head_and_shoulders":
      return fitHs(candles, pivots, true);
    case "double_top":
      return fitDouble(candles, pivots, true);
    case "double_bottom":
      return fitDouble(candles, pivots, false);
    case "rising_wedge":
      return fitWedge(candles, pivots, true);
    case "falling_wedge":
      return fitWedge(candles, pivots, false);
    default:
      return null;
  }
}

function statusFromFit(candles: HyperliquidCandle[], name: PatternName, fit: Fit): DetectedPattern["status"] {
  const price = lastPrice(candles);
  if (name === "bear_flag" || name === "descending_triangle" || name === "head_and_shoulders" || name === "double_top" || name === "rising_wedge") {
    if (price < fit.entry * 0.9975) return "breakout_confirmed";
    if (price < fit.entry) return "breakout_pending";
    return "forming";
  }
  if (price > fit.entry * 1.0025) return "breakout_confirmed";
  if (price > fit.entry) return "breakout_pending";
  return "forming";
}

const DISPLAY: Record<string, string> = {
  bull_flag: "Bull Flag",
  bear_flag: "Bear Flag",
  ascending_triangle: "Ascending Triangle",
  descending_triangle: "Descending Triangle",
  symmetrical_triangle: "Symmetrical Triangle",
  head_and_shoulders: "Head and Shoulders",
  inverse_head_and_shoulders: "Inverse Head and Shoulders",
  double_top: "Double Top",
  double_bottom: "Double Bottom",
  rising_wedge: "Rising Wedge (Bearish)",
  falling_wedge: "Falling Wedge (Bullish)",
  bullish_pennant: "Bull Pennant",
  bearish_pennant: "Bear Pennant",
};

/** Primary detections that already look like the drawing. */
export function detectTextbookPatterns(candles: HyperliquidCandle[], timeframe: string): DetectedPattern[] {
  const slice = candles.slice(-Math.min(candles.length, 160));
  const names: PatternName[] = ["bear_flag", "bull_flag", "ascending_triangle", "descending_triangle", "symmetrical_triangle"];
  if (timeframe !== "1m" && timeframe !== "3m" && timeframe !== "5m") {
    names.push("head_and_shoulders", "inverse_head_and_shoulders", "double_top", "double_bottom", "rising_wedge", "falling_wedge");
  }
  const out: DetectedPattern[] = [];
  const price = lastPrice(slice);
  for (const name of names) {
    const fit = fitForName(slice, name);
    if (!fit) continue;
    const status = statusFromFit(slice, name, fit);
    out.push({
      name,
      displayName: DISPLAY[name] ?? name,
      status,
      entryPrice: fit.entry,
      stopLoss: fit.stopLoss,
      takeProfit: fit.takeProfit,
      breakoutLevel: fit.entry,
      currentPrice: price,
      confidence: status === "forming" ? fit.confidence : fit.confidence + 12,
      sketch: fit.sketch,
    });
  }
  return out;
}

/**
 * Rebuild the outline from zigzag swings. If the labeled pattern cannot be drawn
 * from real pivots, return null so we do not paint a fake box.
 */
export function refineWithTextbook(
  candles: HyperliquidCandle[],
  pattern: DetectedPattern,
  timeframe: string,
): DetectedPattern | null {
  if (timeframe === "1m" || timeframe === "3m" || timeframe === "5m") {
    if (pattern.name === "head_and_shoulders" || pattern.name === "inverse_head_and_shoulders") {
      return null;
    }
  }
  const slice = candles.slice(-Math.min(candles.length, 160));
  const fit = fitForName(slice, pattern.name);
  if (!fit) return null;
  const status = statusFromFit(slice, pattern.name, fit);
  return {
    ...pattern,
    status,
    entryPrice: fit.entry,
    stopLoss: fit.stopLoss,
    takeProfit: fit.takeProfit,
    breakoutLevel: fit.entry,
    sketch: fit.sketch,
    confidence: Math.max(pattern.confidence, fit.confidence),
  };
}
