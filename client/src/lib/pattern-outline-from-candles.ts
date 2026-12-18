import type { PatternSketch, PatternSketchLine, PatternSketchPoint } from "@shared/pattern-sketch";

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

function tAt(c: OutlineCandle): number {
  return candleTimeSec(c.t);
}

function barStep(candles: OutlineCandle[]): number {
  if (candles.length < 2) return 60;
  return Math.max(1, tAt(candles[candles.length - 1]!) - tAt(candles[candles.length - 2]!));
}

function extendTwo(
  a: PatternSketchPoint,
  b: PatternSketchPoint,
  toTime: number,
): PatternSketchLine {
  const dt = b.time - a.time;
  if (dt === 0) return { a, b: { time: toTime, price: b.price } };
  const slope = (b.price - a.price) / dt;
  return { a, b: { time: toTime, price: a.price + slope * (toTime - a.time) } };
}

function horizontal(t0: number, t1: number, price: number): PatternSketchLine {
  return { a: { time: t0, price }, b: { time: t1, price } };
}

function findSwings(candles: OutlineCandle[], lookback = 4) {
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

function normalizeName(patternName: string): string {
  return patternName.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Textbook two-touch reconstruction if the API sketch is missing. */
export function buildPatternOutlineFromCandles(
  candles: OutlineCandle[],
  patternName: string,
): PatternSketch | null {
  if (candles.length < 30) return null;
  const name = normalizeName(patternName);
  const slice = candles.slice(-140);
  const { highs, lows } = findSwings(slice, 4);
  if (highs.length < 2 || lows.length < 2) return null;
  const h0 = highs[Math.max(0, highs.length - 3)]!;
  const h1 = highs[highs.length - 1]!;
  const l0 = lows[Math.max(0, lows.length - 3)]!;
  const l1 = lows[lows.length - 1]!;
  const tEnd = tAt(slice[slice.length - 1]!) + barStep(slice) * 6;

  if (name.includes("double top")) {
    const p1 = highs[highs.length - 2]!;
    const p2 = highs[highs.length - 1]!;
    const between = slice.slice(p1.idx, p2.idx + 1);
    const neck = Math.min(...between.map((c) => num(c.l)));
    const twin = (p1.price + p2.price) / 2;
    const t0 = tAt(slice[p1.idx]!);
    return {
      lines: [horizontal(t0, tEnd, twin), horizontal(t0, tEnd, neck)],
      anchors: [
        { time: tAt(slice[p1.idx]!), price: p1.price },
        { time: tAt(slice[p2.idx]!), price: p2.price },
      ],
      label: "Double top",
    };
  }
  if (name.includes("double bottom")) {
    const p1 = lows[lows.length - 2]!;
    const p2 = lows[lows.length - 1]!;
    const between = slice.slice(p1.idx, p2.idx + 1);
    const neck = Math.max(...between.map((c) => num(c.h)));
    const twin = (p1.price + p2.price) / 2;
    const t0 = tAt(slice[p1.idx]!);
    return {
      lines: [horizontal(t0, tEnd, twin), horizontal(t0, tEnd, neck)],
      anchors: [
        { time: tAt(slice[p1.idx]!), price: p1.price },
        { time: tAt(slice[p2.idx]!), price: p2.price },
      ],
      label: "Double bottom",
    };
  }

  if (name.includes("ascending triangle")) {
    const res = Math.max(h0.price, h1.price);
    const upper = horizontal(tAt(slice[h0.idx]!), tEnd, res);
    const lower = extendTwo(
      { time: tAt(slice[l0.idx]!), price: l0.price },
      { time: tAt(slice[l1.idx]!), price: l1.price },
      tEnd,
    );
    return { lines: [upper, lower], fill: [upper.a, upper.b, lower.b, lower.a], label: "Ascending triangle" };
  }
  if (name.includes("descending triangle")) {
    const sup = Math.min(l0.price, l1.price);
    const lower = horizontal(tAt(slice[l0.idx]!), tEnd, sup);
    const upper = extendTwo(
      { time: tAt(slice[h0.idx]!), price: h0.price },
      { time: tAt(slice[h1.idx]!), price: h1.price },
      tEnd,
    );
    return { lines: [upper, lower], fill: [upper.a, upper.b, lower.b, lower.a], label: "Descending triangle" };
  }

  const upper = extendTwo(
    { time: tAt(slice[h0.idx]!), price: h0.price },
    { time: tAt(slice[h1.idx]!), price: h1.price },
    tEnd,
  );
  const lower = extendTwo(
    { time: tAt(slice[l0.idx]!), price: l0.price },
    { time: tAt(slice[l1.idx]!), price: l1.price },
    tEnd,
  );
  return {
    lines: [upper, lower],
    fill: [upper.a, upper.b, lower.b, lower.a],
    anchors: [
      { time: tAt(slice[h0.idx]!), price: h0.price },
      { time: tAt(slice[h1.idx]!), price: h1.price },
      { time: tAt(slice[l0.idx]!), price: l0.price },
      { time: tAt(slice[l1.idx]!), price: l1.price },
    ],
  };
}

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
    ...sketch,
    lines: sketch.lines.map((ln) => {
      const a = snapPt(ln.a);
      const b = snapPt(ln.b, a.time + 1);
      return { a, b };
    }),
    fill: sketch.fill?.map((p) => snapPt(p)),
    anchors: sketch.anchors?.map((p) => snapPt(p)),
  };
}
