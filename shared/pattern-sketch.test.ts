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

  it("features the bull flag when 21 is above 200 even if a bear flag is also forming", () => {
    const picked = pickFeaturedChartSignals([
      {
        sma21: 46740,
        sma200: 46124,
        bias: "bearish" as const,
        patternStatus: "forming" as const,
        patternName: "Bear Flag",
      },
      {
        sma21: 46740,
        sma200: 46124,
        bias: "bullish" as const,
        patternStatus: "forming" as const,
        patternName: "Bull Flag",
      },
    ]);
    expect(picked[0]?.patternName).toBe("Bull Flag");
  });

  it("does not let a missing 200 SMA pick Bear Flag alphabetically over Bull Flag", () => {
    const picked = pickFeaturedChartSignals([
      {
        sma21: 46800,
        sma200: null,
        bias: "bearish" as const,
        patternStatus: "forming" as const,
        patternName: "Bear Flag",
      },
      {
        sma21: 46800,
        sma200: null,
        bias: "bullish" as const,
        patternStatus: "forming" as const,
        patternName: "Bull Flag",
      },
    ]);
    expect(picked[0]?.patternName).toBe("Bull Flag");
  });

  it("keeps a bull flag instead of a symmetrical triangle on the same coil", () => {
    const picked = pickFeaturedChartSignals([
      {
        sma21: 47189,
        sma200: 46590,
        bias: "bullish" as const,
        patternStatus: "forming" as const,
        patternName: "Symmetrical Triangle",
      },
      {
        sma21: 47189,
        sma200: 46590,
        bias: "bullish" as const,
        patternStatus: "forming" as const,
        patternName: "Bull Flag",
      },
    ]);
    expect(picked[0]?.patternName).toBe("Bull Flag");
  });

  it("keeps a bear flag when 21 is below 200", () => {
    const picked = pickFeaturedChartSignals([
      {
        sma21: 48526,
        sma200: 68850,
        bias: "bearish" as const,
        patternStatus: "forming" as const,
        patternName: "Bear Flag",
      },
      {
        sma21: 48526,
        sma200: 68850,
        bias: "bullish" as const,
        patternStatus: "forming" as const,
        patternName: "Bull Flag",
      },
    ]);
    expect(picked[0]?.patternName).toBe("Bear Flag");
  });
});
