import { describe, expect, it } from "vitest";
import { tradableCollateralUsd } from "./hl-unified-funding";

describe("tradableCollateralUsd", () => {
  it("uses free equity when withdrawable is zero", () => {
    expect(
      tradableCollateralUsd({
        balance: 0,
        withdrawable: 0,
        accountValue: 14.95,
        marginUsed: 0,
        spotUsdcAvailable: 0,
      }),
    ).toBeCloseTo(14.95, 5);
  });

  it("includes spot USDC when perp withdrawable is empty (unified-style)", () => {
    expect(
      tradableCollateralUsd({
        balance: 0,
        withdrawable: 0,
        accountValue: 0,
        marginUsed: 0,
        spotUsdcAvailable: 14.95,
      }),
    ).toBeCloseTo(14.95, 5);
  });

  it("does not treat fully used margin as new buying power", () => {
    expect(
      tradableCollateralUsd({
        balance: 0,
        withdrawable: 0,
        accountValue: 14.95,
        marginUsed: 14.95,
        spotUsdcAvailable: 0,
      }),
    ).toBe(0);
  });

  it("does not invent buying power from a profile snapshot", () => {
    expect(
      tradableCollateralUsd({
        balance: 0,
        withdrawable: 0,
        accountValue: 0,
        marginUsed: 0,
        spotUsdcAvailable: 0,
      }),
    ).toBe(0);
  });
});
