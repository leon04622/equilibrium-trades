import { describe, expect, it } from "vitest";
import { pickFeaturedChartSignals } from "./pattern-sketch";

describe("pickFeaturedChartSignals", () => {
  it("keeps one 1h pattern and drops a stacked counter-trend flag", () => {
    const picked = pickFeaturedChartSignals([
      {
        sma21: 46790,
        sma200: 46150,
        bias: "bullish" as const,
        patternStatus: "breakout_watch" as const,
        patternName: "Falling Wedge (Bullish)",
      },
      {
        sma21: 46790,
        sma200: 46150,
        bias: "bearish" as const,
        patternStatus: "forming" as const,
        patternName: "Bear Flag (Counter-Trend)",
      },
    ]);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.patternName).toBe("Falling Wedge (Bullish)");
  });

  it("keeps a 1m bull flag instead of a counter-trend rising wedge on the same coil", () => {
    const picked = pickFeaturedChartSignals([
      {
        sma21: 47189,
        sma200: 46590,
        bias: "bearish" as const,
        patternStatus: "forming" as const,
        patternName: "Rising Wedge (Bearish) (Counter-Trend)",
      },
      {
        sma21: 47189,
        sma200: 46590,
        bias: "bullish" as const,
        patternStatus: "forming" as const,
        patternName: "Bull Flag",
      },
    ]);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.patternName).toBe("Bull Flag");
  });
});
