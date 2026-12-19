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
  return Number(price.toPrecision(7)).toLocaleString("en-US", { maximumSignificantDigits: 7 });
}

export function patternTrendContext(
  sma21: number,
  sma200: number,
  candle?: { l: number | string; h: number | string },
) {
  const bias = sma21 > sma200 ? "bullish" : sma21 < sma200 ? "bearish" : "neutral_choppy";
  const touch = !!candle && Number(candle.l) <= sma21 && Number(candle.h) >= sma21;
  const label = bias === "neutral_choppy"
    ? "Binance USDT: 21 and 200 SMA are level. No clear trend."
    : `Binance USDT: 21 SMA ${bias === "bullish" ? "above" : "below"} 200 SMA — ${bias}.` +
      (touch ? " Price is testing the 21 SMA for continuation. A touch alone is not an entry." : "");
  return { bias, touch, label } as const;
}
