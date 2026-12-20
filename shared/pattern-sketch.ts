/** Unix seconds — same units as lightweight-charts `Time`. */
export type PatternSketchPoint = { time: number; price: number };

export type PatternSketchLine = {
  a: PatternSketchPoint;
  b: PatternSketchPoint;
  /** Pole, channel and neckline are price geometry; target is the measured move. */
  role?: "pole" | "channel" | "neck" | "target";
};

export type PatternSketchLevel = {
  price: number;
  label: string;
  role: "tp" | "sl" | "entry";
};

/** Geometry from the detector so the AI chart can outline the same pattern as Signals. */
export type PatternSketch = {
  lines: PatternSketchLine[];
  fill?: PatternSketchPoint[];
  /** Pivot dots (pattern touches). */
  anchors?: PatternSketchPoint[];
  label?: string;
  levels?: PatternSketchLevel[];
};

/** Identical price precision in the scanner explanation and on the chart,
 * including low-priced markets where two decimals would show only zeros. */
export function formatPatternPrice(price: number): string {
  return price.toLocaleString("en-US", { maximumSignificantDigits: 9 });
}

type TrendCandle = { l: number | string; h: number | string; c: number | string };

export function patternTrendContext(
  sma21: number,
  sma200: number,
  candles: readonly TrendCandle[] = [],
) {
  const bias = sma21 > sma200 ? "bullish" : sma21 < sma200 ? "bearish" : "neutral_choppy";
  const candle = candles.at(-1);
  const touch = !!candle && Number(candle.l) <= sma21 && Number(candle.h) >= sma21;
  // Normalize the gap by this market's recent volatility, not a fixed percent.
  // One and four average true ranges are display heuristics, not entry rules.
  const recent = candles.slice(-22);
  let range = 0;
  for (let i = 1; i < recent.length; i++) {
    const prev = Number(recent[i - 1]!.c);
    range += Math.max(Number(recent[i]!.h), prev) - Math.min(Number(recent[i]!.l), prev);
  }
  const atr = recent.length === 22 ? range / 21 : 0;
  const gap = Math.abs(sma21 - sma200);
  const tight = atr > 0 && gap <= atr;
  const stretched = atr > 0 && gap >= atr * 4;
  const label = bias === "neutral_choppy"
    ? "Binance USDT: 21 and 200 SMA are level. No clear trend."
    : `Binance USDT: 21 SMA ${bias === "bullish" ? "above" : "below"} 200 SMA — ${bias}.` +
      (tight ? " The averages are tight. Watch for a coil in the trend direction."
        : stretched ? " The averages are stretched. Watch for a return toward the 200 SMA." : "") +
      (touch ? " Price is testing the 21 SMA for continuation. A touch alone is not an entry." : "");
  return { bias, touch, tight, stretched, label } as const;
}

type RankedPattern = {
  sma21: number;
  sma200: number | null;
  bias: "bullish" | "bearish" | "neutral";
  patternStatus: "forming" | "developed" | "breakout_watch";
  patternName: string;
};

/** Crypto Lifer: 21 vs 200 sets direction. Continuation in that direction
 * outranks a counter-trend coil. Missing 200 SMA must not prefer "Bear Flag"
 * alphabetically over a bull flag on the same window. */
export function trendAlignmentScore(s: RankedPattern): number {
  if (s.bias === "neutral") return 0;
  if (s.sma200 != null && s.sma21 !== s.sma200) {
    return (s.sma21 > s.sma200) === (s.bias === "bullish") ? 1 : -1;
  }
  if (/flag|pennant/i.test(s.patternName)) return s.bias === "bullish" ? 0.5 : -0.5;
  return 0;
}

export function comparePatternPriority(a: RankedPattern, b: RankedPattern): number {
  const stage = { forming: 2, breakout_watch: 1, developed: 0 };
  const family = (name: string) => /flag|pennant/i.test(name) ? 4 : /triangle/i.test(name) ? 3
    : /wedge/i.test(name) ? 2 : /head|double/i.test(name) ? 1 : 0;
  return trendAlignmentScore(b) - trendAlignmentScore(a)
    || stage[b.patternStatus] - stage[a.patternStatus]
    || family(b.patternName) - family(a.patternName)
    || Number(b.bias === "bullish") - Number(a.bias === "bullish")
    || a.patternName.localeCompare(b.patternName);
}

/** Chart overlay: one pattern for this coin × timeframe. Never stack a second sketch.
 * If any setup is strictly 21/200-aligned, ignore counter-trend sketches. */
export function pickFeaturedChartSignals<T extends RankedPattern>(signals: T[]): T[] {
  if (!signals.length) return [];
  const aligned = signals.filter((s) => trendAlignmentScore(s) > 0);
  const pool = aligned.length ? aligned : signals;
  return [...pool].sort(comparePatternPriority).slice(0, 1);
}
