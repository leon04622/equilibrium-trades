import type { PatternSketch, PatternSketchPoint } from "@shared/pattern-sketch";

export type OutlineCandle = {
  t: number;
  h: number | string;
  l: number | string;
  c?: number | string;
};

function num(v: number | string | undefined): number {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : 0;
}

/** Same units as lightweight-charts on this page (`candle.t / 1000`). */
export function candleTimeSec(t: number): number {
  if (!Number.isFinite(t) || t <= 0) return 0;
  return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t);
}

function pt(c: OutlineCandle, price: number): PatternSketchPoint {
  return { time: candleTimeSec(c.t), price };
}

function extendTo(a: PatternSketchPoint, b: PatternSketchPoint, toTime: number): PatternSketchPoint {
  const dt = b.time - a.time;
  if (dt === 0) return { time: toTime, price: b.price };
  const slope = (b.price - a.price) / dt;
  return { time: toTime, price: b.price + slope * (toTime - b.time) };
}

function padEnd(candles: OutlineCandle[], extraBars = 8): number {
  if (candles.length === 0) return 0;
  const last = candleTimeSec(candles[candles.length - 1]!.t);
  if (candles.length < 2) return last;
  const prev = candleTimeSec(candles[candles.length - 2]!.t);
  const step = Math.max(1, last - prev);
  return last + step * extraBars;
}

function findSwings(candles: OutlineCandle[], lookback = 3) {
  const highs: { idx: number; price: number }[] = [];
  const lows: { idx: number; price: number }[] = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const h = num(candles[i]!.h);
    const l = num(candles[i]!.l);
    let isH = true;
    let isL = true;
    for (let j = 1; j <= lookback; j++) {
      if (num(candles[i - j]!.h) >= h || num(candles[i + j]!.h) >= h) isH = false;
      if (num(candles[i - j]!.l) <= l || num(candles[i + j]!.l) <= l) isL = false;
    }
    if (isH) highs.push({ idx: i, price: h });
    if (isL) lows.push({ idx: i, price: l });
  }
  return { highs, lows };
}

function twoLineSketch(
  candles: OutlineCandle[],
  highs: { idx: number; price: number }[],
  lows: { idx: number; price: number }[],
): PatternSketch | null {
  if (highs.length < 2 || lows.length < 2) return null;
  const h0 = highs[0]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[0]!;
  const l1 = lows[lows.length - 1]!;
  const toT = padEnd(candles);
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

function flagSketch(candles: OutlineCandle[], bullish: boolean): PatternSketch | null {
  if (candles.length < 40) return null;
  const window = candles.slice(-60);
  const pole = window.slice(0, Math.min(25, Math.floor(window.length * 0.42)));
  const flag = window.slice(pole.length, Math.min(window.length, pole.length + 28));
  if (pole.length < 4 || flag.length < 4) return null;
  const poleStart = pole[0]!;
  const poleEnd = pole[pole.length - 1]!;
  const poleA = bullish ? num(poleStart.l) : num(poleStart.h);
  const poleB = bullish ? Math.max(...pole.map((c) => num(c.h))) : Math.min(...pole.map((c) => num(c.l)));
  const toT = padEnd(flag, 6);
  const f0 = flag[0]!;
  const fN = flag[flag.length - 1]!;
  const aHi = pt(f0, num(f0.h));
  const aLo = pt(f0, num(f0.l));
  const bHi = extendTo(aHi, pt(fN, num(fN.h)), toT);
  const bLo = extendTo(aLo, pt(fN, num(fN.l)), toT);
  return {
    lines: [
      { a: pt(poleStart, poleA), b: pt(poleEnd, poleB) },
      { a: aHi, b: bHi },
      { a: aLo, b: bLo },
    ],
    fill: [aHi, bHi, bLo, aLo],
  };
}

function hsSketch(candles: OutlineCandle[], inverse: boolean): PatternSketch | null {
  const slice = candles.slice(-120);
  const { highs, lows } = findSwings(slice, 3);
  const peaks = inverse ? lows : highs;
  if (peaks.length < 3) return twoLineSketch(slice, highs.slice(-3), lows.slice(-3));
  const L = peaks[peaks.length - 3]!;
  const H = peaks[peaks.length - 2]!;
  const R = peaks[peaks.length - 1]!;
  const between = slice.slice(L.idx, R.idx + 1);
  const neckline = inverse
    ? Math.max(...between.map((c) => num(c.h)))
    : Math.min(...between.map((c) => num(c.l)));
  const toT = padEnd(slice, 6);
  const pL = pt(slice[L.idx]!, L.price);
  const pH = pt(slice[H.idx]!, H.price);
  const pR = pt(slice[R.idx]!, R.price);
  return {
    lines: [
      { a: pL, b: pH },
      { a: pH, b: pR },
      { a: { time: pL.time, price: neckline }, b: { time: toT, price: neckline } },
    ],
  };
}

function doubleSketch(candles: OutlineCandle[], isTop: boolean): PatternSketch | null {
  const slice = candles.slice(-120);
  const { highs, lows } = findSwings(slice, 4);
  const peaks = isTop ? highs : lows;
  if (peaks.length < 2) return twoLineSketch(slice, highs.slice(-2), lows.slice(-2));
  const p1 = peaks[peaks.length - 2]!;
  const p2 = peaks[peaks.length - 1]!;
  const between = slice.slice(Math.min(p1.idx, p2.idx), Math.max(p1.idx, p2.idx) + 1);
  const neck = isTop
    ? Math.min(...between.map((c) => num(c.l)))
    : Math.max(...between.map((c) => num(c.h)));
  const toT = padEnd(slice, 6);
  const a = pt(slice[p1.idx]!, p1.price);
  const b = pt(slice[p2.idx]!, p2.price);
  const mid = pt(slice[Math.round((p1.idx + p2.idx) / 2)]!, neck);
  return {
    lines: [
      { a, b: mid },
      { a: mid, b },
      { a: { time: a.time, price: neck }, b: { time: toT, price: neck } },
    ],
  };
}

function normalizeName(patternName: string): string {
  return patternName.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Draw the named pattern on the same candles the AI chart is showing.
 * Used so an outline always appears even if the API sketch is missing or mistimed.
 */
export function buildPatternOutlineFromCandles(
  candles: OutlineCandle[],
  patternName: string,
): PatternSketch | null {
  if (candles.length < 20) return null;
  const name = normalizeName(patternName);
  const slice = candles.slice(-100);
  const { highs, lows } = findSwings(slice, 3);
  const recentH = highs.slice(-3);
  const recentL = lows.slice(-3);

  if (name.includes("head and shoulder") || name.includes("head & shoulder")) {
    return hsSketch(candles, name.includes("inverse"));
  }
  if (name.includes("double top")) return doubleSketch(candles, true);
  if (name.includes("double bottom")) return doubleSketch(candles, false);
  if (name.includes("flag") || name.includes("pennant")) {
    return flagSketch(candles, !name.includes("bear"));
  }
  const channel = twoLineSketch(slice, recentH.length >= 2 ? recentH : highs.slice(-2), recentL.length >= 2 ? recentL : lows.slice(-2));
  if (channel) return channel;
  if (highs.length >= 2 && lows.length >= 2) {
    return twoLineSketch(slice, highs.slice(-2), lows.slice(-2));
  }
  return null;
}

export function snapSketchToCandleTimes(
  sketch: PatternSketch,
  candles: OutlineCandle[],
): PatternSketch {
  const times = candles.map((c) => candleTimeSec(c.t)).filter((t) => t > 0);
  if (times.length === 0) return sketch;
  const snap = (t: number) => {
    let best = times[0]!;
    let bestD = Math.abs(t - best);
    for (const x of times) {
      const d = Math.abs(t - x);
      if (d < bestD) {
        best = x;
        bestD = d;
      }
    }
    return best;
  };
  const snapPt = (p: PatternSketchPoint): PatternSketchPoint => ({ time: snap(p.time), price: p.price });
  return {
    lines: sketch.lines.map((ln) => ({ a: snapPt(ln.a), b: snapPt(ln.b) })),
    fill: sketch.fill?.map(snapPt),
  };
}
