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

export function candleTimeSec(t: number): number {
  if (!Number.isFinite(t) || t <= 0) return 0;
  return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t);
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

function fitSeg(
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

function padEnd(candles: OutlineCandle[], extraBars = 10): number {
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

function channelFromSwings(
  candles: OutlineCandle[],
  highs: { idx: number; price: number }[],
  lows: { idx: number; price: number }[],
): PatternSketch | null {
  if (highs.length < 2 || lows.length < 2) return null;
  const hiPts = highs.map((h) => ({ t: candleTimeSec(candles[h.idx]!.t), p: h.price }));
  const loPts = lows.map((l) => ({ t: candleTimeSec(candles[l.idx]!.t), p: l.price }));
  const t0 = Math.min(hiPts[0]!.t, loPts[0]!.t);
  const t1 = padEnd(candles);
  const upper = fitSeg(hiPts, t0, t1);
  const lower = fitSeg(loPts, t0, t1);
  if (!upper || !lower) return null;
  return { lines: [upper, lower], fill: [upper.a, upper.b, lower.b, lower.a] };
}

function normalizeName(patternName: string): string {
  return patternName.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Fallback only: reconstruct textbook trendlines from swings on the visible series.
 * Does not invent a flag rectangle on the last 60 bars.
 */
export function buildPatternOutlineFromCandles(
  candles: OutlineCandle[],
  patternName: string,
): PatternSketch | null {
  if (candles.length < 30) return null;
  const name = normalizeName(patternName);
  const slice = candles.slice(-160);
  const lookback = name.includes("1m") ? 2 : 3;
  const { highs, lows } = findSwings(slice, lookback);

  if (name.includes("head and shoulder") || name.includes("head & shoulder")) {
    const peaks = name.includes("inverse") ? lows : highs;
    if (peaks.length < 3) return channelFromSwings(slice, highs.slice(-3), lows.slice(-3));
    const L = peaks[peaks.length - 3]!;
    const H = peaks[peaks.length - 2]!;
    const R = peaks[peaks.length - 1]!;
    const between = slice.slice(L.idx, R.idx + 1);
    const neck = name.includes("inverse")
      ? Math.max(...between.map((c) => num(c.h)))
      : Math.min(...between.map((c) => num(c.l)));
    const toT = padEnd(slice);
    return {
      lines: [
        {
          a: { time: candleTimeSec(slice[L.idx]!.t), price: L.price },
          b: { time: candleTimeSec(slice[H.idx]!.t), price: H.price },
        },
        {
          a: { time: candleTimeSec(slice[H.idx]!.t), price: H.price },
          b: { time: candleTimeSec(slice[R.idx]!.t), price: R.price },
        },
        {
          a: { time: candleTimeSec(slice[L.idx]!.t), price: neck },
          b: { time: toT, price: neck },
        },
      ],
    };
  }

  if (name.includes("double top") || name.includes("double bottom")) {
    const isTop = name.includes("double top");
    const peaks = isTop ? highs : lows;
    if (peaks.length < 2) return channelFromSwings(slice, highs.slice(-2), lows.slice(-2));
    const p1 = peaks[peaks.length - 2]!;
    const p2 = peaks[peaks.length - 1]!;
    const between = slice.slice(Math.min(p1.idx, p2.idx), Math.max(p1.idx, p2.idx) + 1);
    const neck = isTop
      ? Math.min(...between.map((c) => num(c.l)))
      : Math.max(...between.map((c) => num(c.h)));
    const toT = padEnd(slice);
    const aT = candleTimeSec(slice[p1.idx]!.t);
    const bT = candleTimeSec(slice[p2.idx]!.t);
    const midT = Math.round((aT + bT) / 2);
    return {
      lines: [
        { a: { time: aT, price: p1.price }, b: { time: midT, price: neck } },
        { a: { time: midT, price: neck }, b: { time: bT, price: p2.price } },
        { a: { time: aT, price: neck }, b: { time: toT, price: neck } },
      ],
    };
  }

  if (name.includes("flag") || name.includes("pennant")) {
    const bullish = !name.includes("bear");
    const poleLen = Math.min(20, Math.floor(slice.length / 4));
    const flagLen = Math.min(28, Math.floor(slice.length / 3));
    if (slice.length < poleLen + flagLen + 4) return channelFromSwings(slice, highs.slice(-3), lows.slice(-3));
    const pole = slice.slice(-(poleLen + flagLen), -flagLen);
    const flag = slice.slice(-flagLen);
    let startIdx = 0;
    let endIdx = pole.length - 1;
    let startP = bullish ? Infinity : -Infinity;
    let endP = bullish ? -Infinity : Infinity;
    for (let i = 0; i < pole.length; i++) {
      const lo = num(pole[i]!.l);
      const hi = num(pole[i]!.h);
      if (bullish) {
        if (lo <= startP) {
          startP = lo;
          startIdx = i;
        }
        if (hi >= endP) {
          endP = hi;
          endIdx = i;
        }
      } else {
        if (hi >= startP) {
          startP = hi;
          startIdx = i;
        }
        if (lo <= endP) {
          endP = lo;
          endIdx = i;
        }
      }
    }
    if (endIdx <= startIdx) return channelFromSwings(slice, highs.slice(-3), lows.slice(-3));
    const { highs: fh, lows: fl } = findSwings(flag, 2);
    const flagChannel = channelFromSwings(flag, fh.slice(-4), fl.slice(-4));
    const poleLine = {
      a: { time: candleTimeSec(pole[startIdx]!.t), price: startP },
      b: { time: candleTimeSec(pole[endIdx]!.t), price: endP },
    };
    if (!flagChannel) return { lines: [poleLine] };
    return { lines: [poleLine, ...flagChannel.lines], fill: flagChannel.fill };
  }

  return channelFromSwings(slice, highs.slice(-4), lows.slice(-4));
}

/** Snap times to bars without collapsing two endpoints onto the same candle. */
export function snapSketchToCandleTimes(
  sketch: PatternSketch,
  candles: OutlineCandle[],
): PatternSketch {
  const times = candles.map((c) => candleTimeSec(c.t)).filter((t) => t > 0);
  if (times.length < 2) return sketch;
  const snapOne = (t: number, minT?: number) => {
    let best = times[0]!;
    let bestD = Math.abs(t - best);
    for (const x of times) {
      if (minT != null && x < minT) continue;
      const d = Math.abs(t - x);
      if (d < bestD) {
        best = x;
        bestD = d;
      }
    }
    return best;
  };
  const snapPt = (p: PatternSketchPoint, minT?: number): PatternSketchPoint => ({
    time: snapOne(p.time, minT),
    price: p.price,
  });
  return {
    lines: sketch.lines.map((ln) => {
      const a = snapPt(ln.a);
      const b = snapPt(ln.b, a.time + 1);
      return { a, b };
    }),
    fill: sketch.fill?.map((p, i) => snapPt(p, i > 0 ? undefined : undefined)),
  };
}
