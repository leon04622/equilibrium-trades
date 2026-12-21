import { describe, expect, it } from "vitest";
import { computePretradeRisk, HL_BUILDER_FEE, HL_TAKER_FEE } from "./pretrade-risk";

describe("computePretradeRisk", () => {
  it("shows potential loss, margin, fees and slippage before a long", () => {
    const r = computePretradeRisk({
      side: "long",
      size: 1,
      entryPrice: 100,
      leverage: 10,
      stopLoss: 95,
      isMarket: true,
    });
    expect(r).toBeTruthy();
    expect(r!.notional).toBe(100);
    expect(r!.margin).toBeCloseTo(10, 5);
    expect(r!.leverage).toBe(10);
    expect(r!.potentialLoss).toBeGreaterThan(5);
    expect(r!.entryFee).toBeCloseTo(100 * (HL_TAKER_FEE + HL_BUILDER_FEE), 8);
    expect(r!.roundTripFee).toBeCloseTo(r!.entryFee * 2, 8);
    expect(r!.typicalSlippageUsd).toBeGreaterThan(0);
    expect(r!.maxMarketSlippageUsd).toBeCloseTo(2, 5);
  });

  it("returns null without size", () => {
    expect(computePretradeRisk({ side: "long", size: 0, entryPrice: 100, leverage: 5 })).toBeNull();
  });
});
