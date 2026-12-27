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
        counterTrend: false,
        tradeable: true,
      },
      {
        sma21: 46790,
        sma200: 46150,
        bias: "bearish" as const,
        patternStatus: "forming" as const,
        patternName: "Bear Flag (Counter-Trend)",
        counterTrend: true,
        tradeable: false,
      },
    ]);
    expect(picked).toHaveLength(1);
    expect(picked[0]?.patternName).toBe("Falling Wedge (Bullish)");
  });

  it("does not feature a rising wedge short against a 21-above-200 stack", () => {
    const picked = pickFeaturedChartSignals([
      {
        sma21: 46900,
        sma200: 45200,
        bias: "bearish" as const,
        patternStatus: "forming" as const,
        patternName: "Rising Wedge (Bearish)",
        counterTrend: true,
        tradeable: false,
      },
    ]);
    expect(picked).toHaveLength(0);
  });
});
