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
  const minMove = Math.max(atr * 1.45, last * 0.00055);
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

/** Two-touch S/R: first wick → second wick, plus a few bars — never a line across the whole chart. */
function line(
  candles: HyperliquidCandle[],
  i0: number,
  p0: number,
  i1: number,
  p1: number,
  extraBars: number,
  role: PatternSketchLine["role"],
): PatternSketchLine {
  const a = pt(candles, Math.min(i0, i1), i0 <= i1 ? p0 : p1);
  const bTouch = pt(candles, Math.max(i0, i1), i0 <= i1 ? p1 : p0);
  const step = barSec(candles);
  const lastT = tOf(candles, candles.length - 1);
  const live = lastT - bTouch.time <= step * (extraBars + 6);
  const toT = live
    ? lastT + step * Math.min(extraBars, 3)
    : bTouch.time + step * extraBars;
  const dt = bTouch.time - a.time;
  const b =
    dt === 0
      ? { time: toT, price: bTouch.price }
      : { time: toT, price: a.price + ((bTouch.price - a.price) / dt) * (toT - a.time) };
  return { a, b, role };
}

function horizontalSR(
  candles: HyperliquidCandle[],
  i0: number,
  i1: number,
  price: number,
  extraBars: number,
  role: PatternSketchLine["role"],
): PatternSketchLine {
  return line(candles, i0, price, i1, price, extraBars, role);
}

/** Measured move from the right of resistance/support — same as the 1m example. */
function measuredMove(from: PatternSketchPoint, height: number, up: boolean, step: number): PatternSketchLine {
  return {
    a: { time: from.time, price: from.price },
    b: { time: from.time + step * 8, price: from.price + (up ? height : -height) },
    role: "target",
  };
}

function nearlyFlat(a: number, b: number, pct = 0.0035): boolean {
  return Math.abs(a - b) / Math.max(Math.abs(a), 1e-12) < pct;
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

function isHtf(tf: string): boolean {
  return tf === "1h" || tf === "2h" || tf === "4h" || tf === "1d";
}

function windowBars(tf: string): number {
  if (tf === "1m") return 360;
  if (tf === "3m") return 260;
  if (tf === "5m") return 240;
  if (tf === "15m") return 200;
  if (tf === "30m") return 180;
  if (tf === "1h") return 140;
  if (tf === "2h") return 120;
  if (tf === "4h") return 110;
  if (tf === "1d") return 80;
  return 180;
}

function maxPoleBars(tf: string): number {
  if (tf === "1m") return 64;
  if (tf === "3m" || tf === "5m") return 56;
  if (tf === "15m") return 48;
  if (tf === "30m") return 40;
  if (tf === "1d") return 18;
  if (tf === "4h") return 22;
  if (tf === "1h" || tf === "2h") return 28;
  return 40;
}

function maxFlagBars(tf: string): number {
  if (tf === "1m") return 90;
  if (tf === "3m" || tf === "5m") return 80;
  if (tf === "15m") return 64;
  if (tf === "30m") return 52;
  if (tf === "1d") return 20;
  if (tf === "4h") return 28;
  if (tf === "1h" || tf === "2h") return 36;
  return 48;
}

function minPolePct(tf: string): number {
  if (tf === "1d") return 1.6;
  if (tf === "4h") return 1.15;
  if (tf === "1h" || tf === "2h") return 0.7;
  return 0.22;
}

function flagLookbackBars(tf: string): number {
  if (tf === "1d") return 48;
  if (tf === "4h") return 70;
  if (tf === "1h" || tf === "2h") return 90;
  if (tf === "1m") return 280;
  return 180;
}

type FlagPick = {
  poleHigh: Pivot;
  poleLow: Pivot;
  h0: Pivot;
  h1: Pivot;
  l0: Pivot;
  l1: Pivot;
  poleH: number;
};

function sketchFlagFit(
  candles: HyperliquidCandle[],
  pick: FlagPick,
  bullish: boolean,
  tf: string,
): Fit {
  const extra = isHtf(tf) ? 3 : 5;
  const { poleHigh, poleLow, h0, h1, l0, l1, poleH } = pick;
  const upper = nearlyFlat(h0.price, h1.price, 0.003)
    ? horizontalSR(candles, h0.idx, h1.idx, Math.min(h0.price, h1.price), extra, "channel")
    : line(candles, h0.idx, h0.price, h1.idx, h1.price, extra, "channel");
  const lower = nearlyFlat(l0.price, l1.price, 0.003)
    ? horizontalSR(candles, l0.idx, l1.idx, Math.max(l0.price, l1.price), extra, "channel")
    : line(candles, l0.idx, l0.price, l1.idx, l1.price, extra, "channel");
  const entry = bullish ? upper.b.price : lower.b.price;
  const sl = bullish ? poleLow.price * 0.9975 : poleHigh.price * 1.0015;
  const tp = bullish ? entry + poleH : entry - poleH;
  const from = bullish ? upper.b : lower.b;
  return {
    confidence: 68,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [upper, lower, measuredMove(from, poleH, bullish, barSec(candles))],
      fill: [upper.a, upper.b, lower.b, lower.a],
      anchors: [
        pt(candles, poleLow.idx, poleLow.price),
        pt(candles, poleHigh.idx, poleHigh.price),
        pt(candles, h0.idx, h0.price),
        pt(candles, h1.idx, h1.price),
        pt(candles, l0.idx, l0.price),
        pt(candles, l1.idx, l1.price),
      ],
      label: bullish ? "Bull flag" : "Bear flag",
      levels: levelsOf(entry, sl, tp),
    },
  };
}

function fitBearFlag(candles: HyperliquidCandle[], pivots: Pivot[], tf = "5m"): Fit | null {
  const n = candles.length;
  const recent = pivots.filter((p) => p.idx >= n - flagLookbackBars(tf));
  const lows = recent.filter((p) => p.kind === "L");
  const highs = recent.filter((p) => p.kind === "H");
  if (lows.length < 3 || highs.length < 3) return fitRightEdgeFlag(candles, false, tf);

  let chosen: FlagPick | null = null;
  let bestScore = -1;

  for (let i = lows.length - 1; i >= 0; i--) {
    const poleLow = lows[i]!;
    const flagLen = n - 1 - poleLow.idx;
    if (flagLen < 8 || flagLen > maxFlagBars(tf)) continue;
    const poleHighs = highs.filter(
      (h) => h.idx < poleLow.idx && poleLow.idx - h.idx <= maxPoleBars(tf) && poleLow.idx - h.idx >= 3,
    );
    if (poleHighs.length === 0) continue;
    const poleHigh = poleHighs.reduce((a, b) => (a.price >= b.price ? a : b));
    const flagHighs = highs.filter((h) => h.idx > poleLow.idx && h.idx < n - 1);
    const flagLows = lows.filter((l) => l.idx > poleLow.idx);
    if (flagHighs.length < 2 || flagLows.length < 2) continue;
    const h1 = flagHighs[flagHighs.length - 1]!;
    if (h1.idx < n - 18) continue;
    const h0 = flagHighs[0]!;
    const l0 = flagLows[0]!;
    const l1 = flagLows[flagLows.length - 1]!;
    const poleH = poleHigh.price - poleLow.price;
    if (poleH <= 0) continue;
    if ((poleH / poleHigh.price) * 100 < minPolePct(tf)) continue;
    if (h1.price > poleHigh.price * 1.004) continue;
    const retr = (Math.max(...flagHighs.map((h) => h.price)) - poleLow.price) / poleH;
    if (retr < 0.12 || retr > 0.62) continue;
    if (l1.price > h1.price) continue;
    const score = (poleH / poleHigh.price) * 100 + flagLen * 0.12;
    if (score <= bestScore) continue;
    bestScore = score;
    chosen = { poleHigh, poleLow, h0, h1, l0, l1, poleH };
  }
  if (!chosen) return fitRightEdgeFlag(candles, false, tf);
  return sketchFlagFit(candles, chosen, false, tf);
}

function extremeIdx(
  bars: HyperliquidCandle[],
  offset: number,
  field: "h" | "l",
  wantMax: boolean,
): { idx: number; price: number } {
  let idx = offset;
  let price = px(bars[0]!, field);
  for (let i = 0; i < bars.length; i++) {
    const v = px(bars[i]!, field);
    if (wantMax ? v >= price : v <= price) {
      price = v;
      idx = offset + i;
    }
  }
  return { idx, price };
}

function fitRightEdgeFlag(candles: HyperliquidCandle[], bullish: boolean, tf: string): Fit | null {
  const n = candles.length;
  if (n < 24) return null;
  let best: Fit | null = null;
  let bestSc = -1;
  const maxP = maxPoleBars(tf);
  const maxF = maxFlagBars(tf);
  const minF = Math.max(12, Math.floor(maxF * 0.28));
  for (let flagLen = maxF; flagLen >= minF; flagLen -= 2) {
    for (let poleLen = maxP; poleLen >= 6; poleLen -= 2) {
      if (n < poleLen + flagLen) continue;
      const iFlag0 = n - flagLen;
      const pole = candles.slice(iFlag0 - poleLen, iFlag0);
      const flag = candles.slice(iFlag0, n - 1);
      if (flag.length < 8) continue;
      const poleTop = Math.max(...pole.map((c) => px(c, "h")));
      const poleBot = Math.min(...pole.map((c) => px(c, "l")));
      const poleH = poleTop - poleBot;
      if (poleH <= 0) continue;
      const polePct = (poleH / (bullish ? poleBot : poleTop)) * 100;
      if (polePct < minPolePct(tf) * 0.85) continue;
      const p0 = px(pole[0]!, "c");
      const p1 = px(pole[pole.length - 1]!, "c");
      if (bullish && p1 <= p0) continue;
      if (!bullish && p1 >= p0) continue;
      const flagHi = Math.max(...flag.map((c) => px(c, "h")));
      const flagLo = Math.min(...flag.map((c) => px(c, "l")));
      const flagRange = flagHi - flagLo;
      if (flagRange / poleH > 0.62) continue;
      if (bullish) {
        if (flagLo < poleBot * 0.998) continue;
        if ((poleTop - flagLo) / poleH > 0.62) continue;
      } else {
        if (flagHi > poleTop * 1.002) continue;
        if ((flagHi - poleBot) / poleH > 0.62) continue;
      }
      const third = Math.max(3, Math.floor(flag.length / 3));
      const left = flag.slice(0, third);
      const right = flag.slice(-third);
      const h0 = extremeIdx(left, iFlag0, "h", true);
      const h1 = extremeIdx(right, n - 1 - flag.length + (flag.length - third), "h", true);
      const l0 = extremeIdx(left, iFlag0, "l", false);
      const l1 = extremeIdx(right, n - 1 - flag.length + (flag.length - third), "l", false);
      const extra = isHtf(tf) ? 3 : 5;
      const upper = nearlyFlat(h0.price, h1.price, 0.003)
        ? horizontalSR(candles, h0.idx, h1.idx, Math.min(h0.price, h1.price), extra, "channel")
        : line(candles, h0.idx, h0.price, h1.idx, h1.price, extra, "channel");
      const lower = nearlyFlat(l0.price, l1.price, 0.003)
        ? horizontalSR(candles, l0.idx, l1.idx, Math.max(l0.price, l1.price), extra, "channel")
        : line(candles, l0.idx, l0.price, l1.idx, l1.price, extra, "channel");
      if (lower.b.price >= upper.b.price) continue;
      const entry = bullish ? upper.b.price : lower.b.price;
      const sl = bullish ? poleBot * 0.9975 : poleTop * 1.0025;
      const tp = bullish ? entry + poleH : entry - poleH;
      const sc = polePct * 3 + flagLen * 0.2;
      if (sc <= bestSc) continue;
      bestSc = sc;
      const from = bullish ? upper.b : lower.b;
      best = {
        confidence: 63,
        entry,
        stopLoss: sl,
        takeProfit: tp,
        sketch: {
          lines: [upper, lower, measuredMove(from, poleH, bullish, barSec(candles))],
          fill: [upper.a, upper.b, lower.b, lower.a],
          anchors: [
            pt(candles, h0.idx, h0.price),
            pt(candles, h1.idx, h1.price),
            pt(candles, l0.idx, l0.price),
            pt(candles, l1.idx, l1.price),
          ],
          label: bullish ? "Bull flag" : "Bear flag",
          levels: levelsOf(entry, sl, tp),
        },
      };
    }
  }
  return best;
}

function fitBullFlag(candles: HyperliquidCandle[], pivots: Pivot[], tf = "5m"): Fit | null {
  const n = candles.length;
  const recent = pivots.filter((p) => p.idx >= n - flagLookbackBars(tf));
  const highs = recent.filter((p) => p.kind === "H");
  const lows = recent.filter((p) => p.kind === "L");
  if (highs.length < 3 || lows.length < 3) return fitRightEdgeFlag(candles, true, tf);

  let chosen: FlagPick | null = null;
  let bestScore = -1;

  for (let i = highs.length - 1; i >= 0; i--) {
    const poleHigh = highs[i]!;
    const flagLen = n - 1 - poleHigh.idx;
    if (flagLen < 8 || flagLen > maxFlagBars(tf)) continue;
    const poleLows = lows.filter(
      (l) => l.idx < poleHigh.idx && poleHigh.idx - l.idx <= maxPoleBars(tf) && poleHigh.idx - l.idx >= 3,
    );
    if (poleLows.length === 0) continue;
    const poleLow = poleLows.reduce((a, b) => (a.price <= b.price ? a : b));
    const flagLows = lows.filter((l) => l.idx > poleHigh.idx);
    const flagHighs = highs.filter((h) => h.idx >= poleHigh.idx && h.idx < n - 1);
    if (flagLows.length < 2 || flagHighs.length < 2) continue;
    const l1 = flagLows[flagLows.length - 1]!;
    const l0 = flagLows[0]!;
    const h0 = flagHighs[0]!;
    const h1 = flagHighs[flagHighs.length - 1]!;
    if (h1.idx < n - 18) continue;
    const poleH = poleHigh.price - poleLow.price;
    if (poleH <= 0) continue;
    if ((poleH / poleLow.price) * 100 < minPolePct(tf)) continue;
    if (h1.price > poleHigh.price * 1.006) continue;
    const retr = (poleHigh.price - Math.min(...flagLows.map((l) => l.price))) / poleH;
    if (retr < 0.12 || retr > 0.62) continue;
    if (l1.price >= h1.price) continue;
    const score = (poleH / poleLow.price) * 100 + flagLen * 0.12;
    if (score <= bestScore) continue;
    bestScore = score;
    chosen = { poleHigh, poleLow, h0, h1, l0, l1, poleH };
  }
  if (!chosen) return fitRightEdgeFlag(candles, true, tf);
  return sketchFlagFit(candles, chosen, true, tf);
}

function precedingImpulse(
  candles: HyperliquidCandle[],
  startIdx: number,
  tf: string,
): "up" | "down" | null {
  const look = Math.min(startIdx, maxPoleBars(tf));
  if (look < 6) return null;
  const slice = candles.slice(startIdx - look, startIdx);
  const hi = Math.max(...slice.map((c) => px(c, "h")));
  const lo = Math.min(...slice.map((c) => px(c, "l")));
  const pct = ((hi - lo) / Math.max(hi, 1e-12)) * 100;
  if (pct < minPolePct(tf) * 1.15) return null;
  const first = px(slice[0]!, "c");
  const last = px(slice[slice.length - 1]!, "c");
  return last >= first ? "up" : "down";
}

function fitTriangle(
  candles: HyperliquidCandle[],
  pivots: Pivot[],
  kind: "ascending" | "descending" | "symmetrical",
  tf = "5m",
): Fit | null {
  const highs = pivots.filter((p) => p.kind === "H").slice(-4);
  const lows = pivots.filter((p) => p.kind === "L").slice(-4);
  if (highs.length < 2 || lows.length < 2) return null;
  const h0 = highs[highs.length - 2]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[lows.length - 2]!;
  const l1 = lows[lows.length - 1]!;
  if (h1.idx - h0.idx < 5 || l1.idx - l0.idx < 5) return null;
  const start = Math.min(h0.idx, l0.idx);
  const end = Math.max(h1.idx, l1.idx);
  if (end - start < 10) return null;
  if (end < candles.length - 14) return null;
  const highFlat = Math.abs(h1.price - h0.price) / h0.price < 0.0028;
  const lowFlat = Math.abs(l1.price - l0.price) / l0.price < 0.0028;
  const highDrop = (h0.price - h1.price) / h0.price;
  const lowRise = (l1.price - l0.price) / l0.price;
  const highsDown = highDrop > 0.0045;
  const lowsUp = lowRise > 0.0045;
  if (kind === "ascending" && !(highFlat && lowsUp)) return null;
  if (kind === "descending" && !(lowFlat && highsDown)) return null;
  if (kind === "symmetrical") {
    if (!highsDown || !lowsUp) return null;
    const impulse = precedingImpulse(candles, start, tf);
    if (impulse) return null;
    const slopeH = (h1.price - h0.price) / Math.max(h1.idx - h0.idx, 1);
    const slopeL = (l1.price - l0.price) / Math.max(l1.idx - l0.idx, 1);
    if (slopeH >= 0 || slopeL <= 0) return null;
    const apexBars =
      (l0.price - h0.price - slopeL * l0.idx + slopeH * h0.idx) / (slopeH - slopeL);
    if (!Number.isFinite(apexBars) || apexBars <= end + 2 || apexBars > candles.length + 80) return null;
  }
  if (l1.price >= Math.min(h0.price, h1.price)) return null;
  const extra = 4;
  const res = Math.min(h0.price, h1.price);
  const upper =
    kind === "ascending"
      ? horizontalSR(candles, h0.idx, h1.idx, res, extra, "channel")
      : line(candles, h0.idx, h0.price, h1.idx, h1.price, extra, "channel");
  const lower =
    kind === "descending"
      ? horizontalSR(candles, l0.idx, l1.idx, Math.min(l0.price, l1.price), extra, "channel")
      : line(candles, l0.idx, l0.price, l1.idx, l1.price, extra, "channel");
  if (lower.b.price >= upper.b.price) return null;
  const height = Math.abs(res - l0.price);
  const up = kind !== "descending";
  const entry = up ? upper.b.price : lower.b.price;
  const sl = up ? Math.min(l0.price, l1.price) * 0.998 : Math.max(h0.price, h1.price) * 1.002;
  const tp = up ? entry + height : entry - height;
  const from = up ? upper.b : lower.b;
  return {
    confidence: 66,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [upper, lower, measuredMove(from, height, up, barSec(candles))],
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
  const n = candles.length;
  const seq = pivots.slice(-9);
  const last = lastPrice(candles);
  for (let i = 0; i <= seq.length - 5; i++) {
    const a = seq[i]!;
    const b = seq[i + 1]!;
    const c = seq[i + 2]!;
    const d = seq[i + 3]!;
    const e = seq[i + 4]!;
    if (n - 1 - e.idx > 10) continue;
    if (inverse) {
      if (!(a.kind === "L" && b.kind === "H" && c.kind === "L" && d.kind === "H" && e.kind === "L")) continue;
      if (!(c.price < a.price && c.price < e.price)) continue;
      if (Math.abs(a.price - e.price) / ((a.price + e.price) / 2) > 0.01) continue;
      if (c.price > a.price * 0.992) continue;
      if (last < c.price * 1.002) continue;
      const neck = (b.price + d.price) / 2;
      const height = neck - c.price;
      if (height / neck < 0.006) continue;
      const entry = neck;
      const sl = c.price * 0.997;
      const tp = neck + height;
      const neckLn = line(candles, b.idx, b.price, d.idx, d.price, 2, "neck");
      return {
        confidence: 62,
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
              b: { time: neckLn.b.time + barSec(candles) * 6, price: tp },
              role: "target",
            },
          ],
          anchors: [
            pt(candles, a.idx, a.price),
            pt(candles, c.idx, c.price),
            pt(candles, e.idx, e.price),
            pt(candles, b.idx, b.price),
            pt(candles, d.idx, d.price),
          ],
          label: "Inverse H&S",
          levels: levelsOf(entry, sl, tp),
        },
      };
    }
    if (!(a.kind === "H" && b.kind === "L" && c.kind === "H" && d.kind === "L" && e.kind === "H")) continue;
    if (!(c.price > a.price && c.price > e.price)) continue;
    if (Math.abs(a.price - e.price) / ((a.price + e.price) / 2) > 0.01) continue;
    if (c.price < a.price * 1.008) continue;
    if (e.price > a.price * 1.006) continue;
    if (last > e.price * 1.002) continue;
    const neck = (b.price + d.price) / 2;
    const height = c.price - neck;
    if (height / c.price < 0.006) continue;
    const entry = neck;
    const sl = c.price * 1.003;
    const tp = neck - height;
    const neckLn = line(candles, b.idx, b.price, d.idx, d.price, 2, "neck");
    return {
      confidence: 62,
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
            b: { time: neckLn.b.time + barSec(candles) * 6, price: tp },
            role: "target",
          },
        ],
        anchors: [
          pt(candles, a.idx, a.price),
          pt(candles, c.idx, c.price),
          pt(candles, e.idx, e.price),
          pt(candles, b.idx, b.price),
          pt(candles, d.idx, d.price),
        ],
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
  if (Math.abs(p1.price - p2.price) / mid > 0.003) return null;
  if (p2.idx - p1.idx < 12) return null;
  if (p1.idx < 24) return null;
  if (isTop && p2.price > p1.price * 1.0018) return null;
  if (!isTop && p2.price < p1.price * 0.9982) return null;

  const rangeHigh = Math.max(...candles.map((c) => px(c, "h")));
  const rangeLow = Math.min(...candles.map((c) => px(c, "l")));
  if (isTop && Math.max(p1.price, p2.price) < rangeHigh * 0.997) return null;
  if (!isTop && Math.min(p1.price, p2.price) > rangeLow * 1.003) return null;

  const pre = candles.slice(0, p1.idx);
  if (pre.length < 16) return null;
  const preHigh = Math.max(...pre.map((c) => px(c, "h")));
  const preLow = Math.min(...pre.map((c) => px(c, "l")));
  if (isTop) {
    const rise = ((p1.price - preLow) / Math.max(preLow, 1e-12)) * 100;
    const dump = ((preHigh - preLow) / Math.max(preHigh, 1e-12)) * 100;
    if (rise < 1.1) return null;
    if (preHigh > p1.price * 1.004 && dump > rise * 0.85) return null;
  } else {
    const drop = ((preHigh - p1.price) / Math.max(preHigh, 1e-12)) * 100;
    const rally = ((preHigh - preLow) / Math.max(preLow, 1e-12)) * 100;
    if (drop < 1.1) return null;
    if (preLow < p1.price * 0.996 && rally > drop * 0.85) return null;
  }

  const between = candles.slice(p1.idx, p2.idx + 1);
  const neck = isTop
    ? Math.min(...between.map((c) => px(c, "l")))
    : Math.max(...between.map((c) => px(c, "h")));
  const capPx = Math.min(p1.price, p2.price);
  const height = Math.abs(capPx - neck);
  if (height / mid < 0.006) return null;
  const extra = 4;
  const cap = horizontalSR(candles, p1.idx, p2.idx, capPx, extra, "channel");
  const neckLn = horizontalSR(candles, p1.idx, p2.idx, neck, extra + 2, "neck");
  const entry = neck;
  const sl = isTop ? Math.max(p1.price, p2.price) * 1.002 : Math.min(p1.price, p2.price) * 0.998;
  const tp = isTop ? neck - height : neck + height;
  return {
    confidence: 58,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [cap, neckLn, measuredMove(neckLn.b, height, !isTop, barSec(candles))],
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
  const extra = 4;
  const upper = line(candles, h0.idx, h0.price, h1.idx, h1.price, extra, "channel");
  const lower = line(candles, l0.idx, l0.price, l1.idx, l1.price, extra, "channel");
  if (lower.b.price >= upper.b.price) return null;
  const height = Math.abs(h0.price - l0.price);
  const entry = rising ? lower.b.price : upper.b.price;
  const sl = rising ? Math.max(h0.price, h1.price) * 1.002 : Math.min(l0.price, l1.price) * 0.998;
  const tp = rising ? entry - height : entry + height;
  const from = rising ? lower.b : upper.b;
  return {
    confidence: 55,
    entry,
    stopLoss: sl,
    takeProfit: tp,
    sketch: {
      lines: [upper, lower, measuredMove(from, height, !rising, barSec(candles))],
      fill: [upper.a, upper.b, lower.b, lower.a],
      anchors: [pt(candles, h0.idx, h0.price), pt(candles, h1.idx, h1.price), pt(candles, l0.idx, l0.price), pt(candles, l1.idx, l1.price)],
      label: rising ? "Rising wedge" : "Falling wedge",
      levels: levelsOf(entry, sl, tp),
    },
  };
}

function fitForName(candles: HyperliquidCandle[], name: PatternName, timeframe = "5m"): Fit | null {
  const pivots = buildZigZag(candles);
  if (pivots.length < 4) return null;
  switch (name) {
    case "bear_flag":
    case "bearish_pennant":
      return fitBearFlag(candles, pivots, timeframe);
    case "bull_flag":
    case "bullish_pennant":
      return fitBullFlag(candles, pivots, timeframe);
    case "ascending_triangle":
      return fitTriangle(candles, pivots, "ascending", timeframe);
    case "descending_triangle":
      return fitTriangle(candles, pivots, "descending", timeframe);
    case "symmetrical_triangle":
      return fitTriangle(candles, pivots, "symmetrical", timeframe);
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

function lastTwoCloses(candles: HyperliquidCandle[]): [number, number] {
  const a = px(candles[candles.length - 1]!, "c");
  const b = px(candles[Math.max(0, candles.length - 2)]!, "c");
  return [a, b];
}

function statusFromFit(candles: HyperliquidCandle[], name: PatternName, fit: Fit): DetectedPattern["status"] {
  const price = lastPrice(candles);
  const flag =
    name === "bull_flag" ||
    name === "bear_flag" ||
    name === "bullish_pennant" ||
    name === "bearish_pennant";
  const [c0, c1] = lastTwoCloses(candles);
  if (name === "bear_flag" || name === "bearish_pennant" || name === "descending_triangle" || name === "head_and_shoulders" || name === "double_top" || name === "rising_wedge") {
    if (flag) {
      if (c0 < fit.entry * 0.996 && c1 < fit.entry * 0.996) return "breakout_confirmed";
      if (price < fit.entry) return "breakout_pending";
      return "forming";
    }
    if (price < fit.entry * 0.9975) return "breakout_confirmed";
    if (price < fit.entry) return "breakout_pending";
    return "forming";
  }
  if (flag) {
    if (c0 > fit.entry * 1.004 && c1 > fit.entry * 1.004) return "breakout_confirmed";
    if (price > fit.entry) return "breakout_pending";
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
  const slice = candles.slice(-Math.min(candles.length, windowBars(timeframe)));
  const names: PatternName[] = ["bear_flag", "bull_flag", "ascending_triangle", "descending_triangle", "symmetrical_triangle"];
  if (timeframe === "1h" || timeframe === "2h" || timeframe === "4h" || timeframe === "1d") {
    names.push("head_and_shoulders", "inverse_head_and_shoulders", "rising_wedge", "falling_wedge");
  }
  if (timeframe === "1h" || timeframe === "2h" || timeframe === "4h" || timeframe === "1d") {
    names.push("double_top", "double_bottom");
  }
  const out: DetectedPattern[] = [];
  const price = lastPrice(slice);
  for (const name of names) {
    const fit = fitForName(slice, name, timeframe);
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
      confidence: status === "forming" ? fit.confidence + 8 : fit.confidence,
      sketch: fit.sketch,
    });
    if (
      (name === "bull_flag" || name === "bear_flag") &&
      status !== "forming"
    ) {
      out.push({
        name,
        displayName: DISPLAY[name] ?? name,
        status: "forming",
        entryPrice: fit.entry,
        stopLoss: fit.stopLoss,
        takeProfit: fit.takeProfit,
        breakoutLevel: fit.entry,
        currentPrice: price,
        confidence: fit.confidence + 10,
        sketch: fit.sketch,
      });
    }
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
  const scalp = timeframe === "1m" || timeframe === "3m" || timeframe === "5m" || timeframe === "15m";
  if (scalp) {
    if (
      pattern.name === "head_and_shoulders" ||
      pattern.name === "inverse_head_and_shoulders" ||
      pattern.name === "double_top" ||
      pattern.name === "double_bottom"
    ) {
      return null;
    }
  }
  const slice = candles.slice(-Math.min(candles.length, windowBars(timeframe)));
  const fit = fitForName(slice, pattern.name, timeframe);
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
