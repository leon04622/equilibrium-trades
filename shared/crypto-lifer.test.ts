import { describe, expect, it } from "vitest";
import {
  classifyCryptoLiferLane,
  cryptoLiferAllowsPattern,
  describeCryptoLiferContext,
} from "./crypto-lifer";

describe("Crypto Lifer 21/200 lanes", () => {
  it("treats below-21 / above-200 with 21>200 as a pullback, not a bull flag", () => {
    const ctx = describeCryptoLiferContext(46_331, 46_538, 45_556);
    expect(classifyCryptoLiferLane(46_331, 46_538, 45_556)).toBe("long_pullback");
    expect(ctx.isBullFlagContext).toBe(false);
    expect(ctx.longAllowed).toBe(false);
    expect(cryptoLiferAllowsPattern("bullish", ctx)).toBe(false);
    expect(ctx.reason).toMatch(/not a bull flag/i);
  });

  it("rejects a bullish flag/wedge when price is below both 21 and 200", () => {
    const ctx = describeCryptoLiferContext(46_416, 46_428.859, 46_571.8171);
    expect(ctx.lane).toBe("short_trend");
    expect(ctx.isBullFlagContext).toBe(false);
    expect(cryptoLiferAllowsPattern("bullish", ctx)).toBe(false);
    expect(cryptoLiferAllowsPattern("bearish", ctx)).toBe(true);
  });

  it("does not treat a bear flag as short-eligible when 21 is still above 200", () => {
    const ctx = describeCryptoLiferContext(46_369.5, 46_448.71, 44_793.5644);
    expect(ctx.lane).toBe("long_pullback");
    expect(cryptoLiferAllowsPattern("bearish", ctx)).toBe(false);
  });

  it("allows a bull flag only when 21>200 and price is above both", () => {
    const ctx = describeCryptoLiferContext(47_200, 46_800, 45_500);
    expect(ctx.lane).toBe("long_trend");
    expect(ctx.isBullFlagContext).toBe(true);
    expect(cryptoLiferAllowsPattern("bullish", ctx)).toBe(true);
    expect(cryptoLiferAllowsPattern("bearish", ctx)).toBe(false);
  });

  it("does not allow a rising-wedge short while BTC is pumping above both SMAs", () => {
    const ctx = describeCryptoLiferContext(47_147, 46_900, 45_200);
    expect(ctx.lane).toBe("long_trend");
    expect(cryptoLiferAllowsPattern("bearish", ctx)).toBe(false);
    expect(ctx.reason).toMatch(/not shorts/i);
  });
});
