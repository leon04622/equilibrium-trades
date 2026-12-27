import { describe, expect, it } from "vitest";
import {
  applyLiveCryptoLifer,
  overlayHeadline,
  overlayStatusPresentation,
  selectBestSignal,
  type OverlayPatternSignal,
} from "./pattern-signal-rank";

function sig(partial: Partial<OverlayPatternSignal>): OverlayPatternSignal {
  return {
    coin: "BTC",
    timeframe: "1h",
    bias: "bearish",
    patternName: "Rising Wedge (Bearish)",
    patternStatus: "forming",
    tradeable: false,
    counterTrend: true,
    detectedAt: "2026-12-22T21:00:00.000Z",
    ...partial,
  };
}

describe("overlay ranking vs Crypto Lifer", () => {
  it("does not feature a rising wedge short while 21/200 is a pump", () => {
    const live = applyLiveCryptoLifer(
      [
        sig({
          tradeable: true,
          counterTrend: false,
        }),
      ],
      47_147,
      46_900,
      45_200,
    );
    expect(live[0]?.counterTrend).toBe(true);
    expect(live[0]?.tradeable).toBe(false);
    expect(selectBestSignal(live, "BTC", "1h")).toBeNull();
  });

  it("still prefers a tradeable bull flag over an ineligible wedge", () => {
    const picked = selectBestSignal(
      [
        sig({
          timeframe: "15m",
          patternName: "Rising Wedge (Bearish) (Counter-Trend)",
          bias: "bearish",
          tradeable: false,
          counterTrend: true,
        }),
        sig({
          timeframe: "15m",
          patternName: "Bull Flag",
          bias: "bullish",
          tradeable: true,
          counterTrend: false,
        }),
      ],
      "BTC",
      "15m",
    );
    expect(picked?.patternName).toBe("Bull Flag");
    expect(overlayHeadline(picked!)).toBe("Bullish Pattern");
  });

  it("never stacks a second overlay pattern on the same timeframe", () => {
    const picked = selectBestSignal(
      [
        sig({
          patternName: "Bull Flag",
          bias: "bullish",
          patternStatus: "developed",
          tradeable: true,
          counterTrend: false,
        }),
        sig({
          patternName: "Rising Wedge (Bearish)",
          bias: "bearish",
          patternStatus: "forming",
          tradeable: false,
          counterTrend: true,
        }),
      ],
      "BTC",
      "1h",
    );
    expect(picked?.patternName).toBe("Bull Flag");
  });

  it("labels a live-filtered short as not a Crypto Lifer short", () => {
    const [filtered] = applyLiveCryptoLifer(
      [sig({ tradeable: false, counterTrend: false })],
      49_959,
      49_200,
      47_800,
    );
    expect(filtered?.counterTrend).toBe(true);
    expect(overlayHeadline(filtered!)).toBe("Not a Crypto Lifer short");
  });

  it("labels forming overlay as awaiting close when tradeable", () => {
    expect(overlayStatusPresentation("forming", true).label).toBe("Awaiting close");
    expect(overlayStatusPresentation("developed", false).label).toBe("CONTEXT");
  });
});
