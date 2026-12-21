import { describe, expect, it } from "vitest";
import { explainDetectedPattern } from "./pattern-explanation";

describe("explainDetectedPattern", () => {
  it("covers why, invalidation, and risks for a bull flag", () => {
    const e = explainDetectedPattern({
      patternName: "Bull Flag",
      bias: "bullish",
      patternStatus: "forming",
      timeframe: "15m",
      stopLoss: 99,
      entryPrice: 100,
      takeProfit: 104,
      volumeConfirmed: true,
    });
    expect(e.whyDetected.toLowerCase()).toContain("bull flag");
    expect(e.invalidation).toContain("99");
    expect(e.risks.toLowerCase()).toContain("fees");
  });

  it("flags counter-trend risk", () => {
    const e = explainDetectedPattern({
      patternName: "Bear Flag",
      bias: "bearish",
      patternStatus: "developed",
      timeframe: "1h",
      counterTrend: true,
    });
    expect(e.whyDetected.toLowerCase()).toContain("counter-trend");
    expect(e.risks.toLowerCase()).toContain("counter-trend");
  });
});
