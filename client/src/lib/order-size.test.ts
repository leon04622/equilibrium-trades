import { describe, expect, it } from "vitest";
import { sizeFromTradablePercent } from "./order-size";

describe("sizeFromTradablePercent", () => {
  it("sizes 100% of $14.95 at 40x on BTC without rounding to 0", () => {
    const qty = sizeFromTradablePercent({
      tradableUsd: 14.95,
      price: 88111.9,
      pct: 100,
      leverage: 40,
      szDecimals: 5,
    });
    expect(qty).toBeGreaterThan(0.006);
    expect(qty).toBeLessThan(0.007);
  });

  it("returns 0 when buying power is empty", () => {
    expect(
      sizeFromTradablePercent({
        tradableUsd: 0,
        price: 88111.9,
        pct: 100,
        leverage: 40,
        szDecimals: 5,
      }),
    ).toBe(0);
  });

  it("returns 0 when mark is not live", () => {
    expect(
      sizeFromTradablePercent({
        tradableUsd: 14.95,
        price: 0,
        pct: 100,
        leverage: 40,
        szDecimals: 5,
      }),
    ).toBe(0);
  });
});
