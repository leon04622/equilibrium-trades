import type { PatternSketch, PatternSketchPoint } from "@shared/pattern-sketch";
import type { IChartApi, Logical, Time } from "lightweight-charts";

export type OutlineCandle = {
  t: number;
  h: number | string;
  l: number | string;
  c?: number | string;
};

export function candleTimeSec(t: number): number {
  if (!Number.isFinite(t) || t <= 0) return 0;
  return t > 1e12 ? Math.floor(t / 1000) : Math.floor(t);
}

/** The server owns pattern identity and geometry. A missing sketch (including
 * an SMA crossover) is not evidence of a channel in the last 140 bars. */
export function buildPatternOutlineFromCandles(
  candles: OutlineCandle[],
  patternName: string,
  sketch?: PatternSketch | null,
): PatternSketch | null {
  if (!sketch || sketch.lines.length < 2 || /crossover/i.test(patternName)) return null;
  return snapSketchToCandleTimes(sketch, candles);
}

export function snapSketchToCandleTimes(
  sketch: PatternSketch,
  candles: OutlineCandle[],
): PatternSketch {
  const times = candles.map((c) => candleTimeSec(c.t)).filter((t) => t > 0);
  const last = times.at(-1) ?? 0;
  const snap = (p: PatternSketchPoint): PatternSketchPoint => {
    const time = candleTimeSec(p.time);
    if (time >= last || times.length < 2) return { ...p, time };
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (times[mid]! < time) lo = mid + 1;
      else hi = mid;
    }
    const nearest = lo > 0 && time - times[lo - 1]! <= times[lo]! - time ? lo - 1 : lo;
    return { ...p, time: times[nearest]! };
  };
  return {
    ...sketch,
    lines: sketch.lines.map((line) => ({ ...line, a: snap(line.a), b: snap(line.b) })),
    fill: sketch.fill?.map(snap),
    anchors: sketch.anchors?.map(snap),
  };
}

/** Lightweight Charts has no timestamp entries in the blank future margin.
 * Project from the final logical index so zoom/pan preserve the arrow's span. */
export function sketchTimeCoordinate(
  scale: Pick<ReturnType<IChartApi["timeScale"]>, "timeToCoordinate" | "timeToIndex" | "logicalToCoordinate">,
  time: number,
  candles: OutlineCandle[],
): number | null {
  const last = candleTimeSec(candles.at(-1)?.t ?? 0);
  if (time <= last || candles.length < 2) return scale.timeToCoordinate(time as Time);
  const step = last - candleTimeSec(candles.at(-2)!.t);
  const index = scale.timeToIndex(last as Time);
  if (index == null || step <= 0) return null;
  return scale.logicalToCoordinate((index + (time - last) / step) as Logical);
}
