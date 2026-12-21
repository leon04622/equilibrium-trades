import { describe, expect, it } from "vitest";
import {
  BOOKMAP_FINE_MS,
  BOOKMAP_INTERVALS,
  alignBucket,
  clusterTradesByTime,
  coarsenSamples,
  parseBookmapIntervalId,
  upsertFineSample,
  visibleTimeWindow,
  type BookSample,
} from "./bookmap-time";

function sample(ts: number, mid: number): BookSample {
  return {
    timestamp: ts,
    bids: [{ price: mid - 1, size: 2 }],
    asks: [{ price: mid + 1, size: 2 }],
  };
}

describe("bookmap intervals", () => {
  it("spans 15s through 60 minutes", () => {
    expect(BOOKMAP_INTERVALS[0]?.id).toBe("15s");
    expect(BOOKMAP_INTERVALS[0]?.ms).toBe(15_000);
    expect(BOOKMAP_INTERVALS.at(-1)?.id).toBe("60m");
    expect(BOOKMAP_INTERVALS.at(-1)?.ms).toBe(3_600_000);
    expect(BOOKMAP_INTERVALS).toHaveLength(10);
  });

  it("parses unknown ids as 15s", () => {
    expect(parseBookmapIntervalId("nope")).toBe("15s");
    expect(parseBookmapIntervalId("5m")).toBe("5m");
  });
});

describe("alignBucket", () => {
  it("snaps timestamps onto the interval", () => {
    expect(alignBucket(1_000, 15_000)).toBe(0);
    expect(alignBucket(15_000, 15_000)).toBe(15_000);
    expect(alignBucket(59_999, 60_000)).toBe(0);
  });
});

describe("upsertFineSample", () => {
  it("replaces the live 15s bucket instead of appending", () => {
    const a = upsertFineSample([], sample(1_000, 100));
    const b = upsertFineSample(a, sample(8_000, 101));
    expect(b).toHaveLength(1);
    expect(b[0].timestamp).toBe(0);
    expect(b[0].bids[0].price).toBe(100);
  });

  it("appends when the 15s bucket rolls", () => {
    const a = upsertFineSample([], sample(1_000, 100));
    const b = upsertFineSample(a, sample(16_000, 102));
    expect(b).toHaveLength(2);
    expect(b[1].timestamp).toBe(BOOKMAP_FINE_MS);
  });
});

describe("coarsenSamples", () => {
  it("keeps the last book in each 1m bucket", () => {
    const samples = [
      sample(0, 100),
      sample(15_000, 101),
      sample(45_000, 105),
      sample(60_000, 110),
    ];
    const coarse = coarsenSamples(samples, 60_000);
    expect(coarse).toHaveLength(2);
    expect(coarse[0].bids[0].price).toBe(104); // wait last in first minute is 45s mid 105, bid 104
    expect(coarse[1].timestamp).toBe(60_000);
  });
});

describe("visibleTimeWindow", () => {
  it("right-aligns a 15s live column in a 64-bar window", () => {
    const { minTime, maxTime } = visibleTimeWindow(15_000, 15_000, 64);
    expect(maxTime - minTime).toBe(64 * 15_000);
    expect(maxTime).toBe(30_000);
  });
});

describe("clusterTradesByTime", () => {
  it("VWAP-clusters buys and sells in a 15s window", () => {
    const dots = clusterTradesByTime(
      [
        { price: 100, size: 1, side: "bid", timestamp: 1_000 },
        { price: 110, size: 1, side: "ask", timestamp: 2_000 },
        { price: 200, size: 2, side: "bid", timestamp: 20_000 },
      ],
      15_000,
    );
    expect(dots).toHaveLength(2);
    expect(dots[0].price).toBeCloseTo(105, 5);
    expect(dots[0].buySize).toBe(1);
    expect(dots[0].sellSize).toBe(1);
    expect(dots[1].buySize).toBe(2);
  });
});
