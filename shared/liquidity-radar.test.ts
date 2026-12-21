import { describe, expect, it } from "vitest";
import {
  annotateWallEvolution,
  buildLiquidityRadar,
  detectWalls,
  nearbyRoundLevels,
  scoreSqueeze,
  type LiquidityWall,
  type VenueFunding,
} from "./liquidity-radar";

const emptyVenue: VenueFunding = {
  hyperliquidFunding: 0,
  hyperliquidOpenInterest: 1000,
  hyperliquidPremium: 0,
  binanceOpenInterest: null,
  binanceFunding: null,
  binanceLongShortRatio: null,
  binanceTakerBuySellRatio: null,
};

function wall(partial: Partial<LiquidityWall> & Pick<LiquidityWall, "price" | "size" | "side">): LiquidityWall {
  return {
    distanceBps: 0,
    multipleOfMedian: 4,
    status: "resting",
    sizeChangePct: null,
    ...partial,
  };
}

describe("detectWalls", () => {
  it("flags size well above the median as a wall", () => {
    const levels = [
      { price: 99, size: 1, side: "bid" as const },
      { price: 98.5, size: 1.2, side: "bid" as const },
      { price: 97, size: 12, side: "bid" as const },
      { price: 101, size: 1, side: "ask" as const },
      { price: 102, size: 1.1, side: "ask" as const },
    ];
    const walls = detectWalls(levels, 100, 3);
    expect(walls.some((w) => w.price === 97 && w.side === "bid")).toBe(true);
  });
});

describe("annotateWallEvolution", () => {
  it("marks thinning then imminent when a nearby wall is eaten", () => {
    const prior = [wall({ price: 100.05, size: 20, side: "ask", distanceBps: 5 })];
    const current = [wall({ price: 100.05, size: 10, side: "ask", distanceBps: 5, multipleOfMedian: 5 })];
    const next = annotateWallEvolution(current, prior, 12);
    expect(next[0]?.status).toBe("imminent");
    expect(next[0]?.sizeChangePct).toBeCloseTo(-50);
  });

  it("marks pulled walls that disappear", () => {
    const prior = [wall({ price: 99.5, size: 30, side: "bid", distanceBps: -20 })];
    const next = annotateWallEvolution([], prior, 12);
    expect(next[0]?.status).toBe("pulled");
  });
});

describe("scoreSqueeze", () => {
  it("leans short squeeze on negative funding and short crowding", () => {
    const { bias } = scoreSqueeze(
      {
        ...emptyVenue,
        hyperliquidFunding: -0.0002,
        binanceLongShortRatio: 0.75,
        binanceTakerBuySellRatio: 1.3,
      },
      { buy: 10, sell: 2 },
    );
    expect(bias).toBe("short_squeeze");
  });

  it("leans long squeeze on positive funding and long crowding", () => {
    const { bias } = scoreSqueeze(
      {
        ...emptyVenue,
        hyperliquidFunding: 0.0002,
        binanceLongShortRatio: 1.4,
        binanceTakerBuySellRatio: 0.7,
      },
      { buy: 2, sell: 10 },
    );
    expect(bias).toBe("long_squeeze");
  });
});

describe("buildLiquidityRadar", () => {
  it("emits an ask sweep when the offer wall is thinning into price", () => {
    const report = buildLiquidityRadar({
      mid: 100,
      bids: [{ price: 99.8, size: 1, side: "bid" }],
      asks: [
        { price: 100.04, size: 18, side: "ask" },
        { price: 100.4, size: 1, side: "ask" },
        { price: 100.5, size: 1, side: "ask" },
      ],
      previousWalls: [wall({ price: 100.04, size: 40, side: "ask", distanceBps: 4 })],
      venue: {
        ...emptyVenue,
        hyperliquidFunding: -0.0001,
        binanceLongShortRatio: 0.8,
      },
      trades: [{ price: 100.03, size: 5, side: "bid", timestamp: Date.now() }],
    });
    expect(report.events.some((e) => e.kind === "ask_sweep")).toBe(true);
    expect(report.nearestAskWall?.status).toBe("imminent");
    expect(report.briefing.push).toBe("up");
    expect(report.briefing.squeezeCall).toBe("short_squeeze");
    expect(report.briefing.headline.toLowerCase()).toContain("short squeeze");
    expect(report.briefing.readAloud.toLowerCase()).toContain("hunting the shorts");
    expect(report.briefing.paragraphs.join(" ")).toMatch(/stop/i);
  });
});

describe("nearbyRoundLevels", () => {
  it("places round magnets above and below mid", () => {
    const levels = nearbyRoundLevels(45123, 2);
    expect(levels.some((p) => p > 45123)).toBe(true);
    expect(levels.some((p) => p < 45123)).toBe(true);
    expect(levels.every((p) => p % 100 === 0)).toBe(true);
  });
});
