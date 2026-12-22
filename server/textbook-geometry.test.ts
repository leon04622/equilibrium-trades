import { describe, expect, it } from "vitest";
import type { HyperliquidCandle } from "./hyperliquid";
import { gatherMultiPatternCandidates, persistPatternRows } from "./MultiPatternEngine";
import { sketchWedge } from "./pattern-sketch";
import { collectPatternCandidates, getPatternStructuralBias, type DetectedPattern } from "./sma-detection";
import { detectTextbookPatterns, refineWithTextbook } from "./textbook-geometry";
import { analyzeEducationalUniversal, inferMarketBias } from "./universal-scanner";
import {
  buildPatternOutlineFromCandles,
  sketchTimeCoordinate,
  snapSketchToCandleTimes,
} from "../client/src/lib/pattern-outline-from-candles";

const intervals = { "1m": 1, "3m": 3, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "2h": 120, "4h": 240, "1d": 1440 };

function bars(prices: number[], minutes = 5, mirror = false): HyperliquidCandle[] {
  return prices.map((p, i) => {
    const c = mirror ? 200 - p : p;
    return {
      t: 1_700_000_000_000 + i * minutes * 60_000, o: String(c - 0.03),
      h: String(c + 0.08), l: String(c - 0.08), c: String(c), v: "1",
    };
  });
}

function expectLevels(p: DetectedPattern) {
  const { sketch, entryPrice, stopLoss, takeProfit } = p;
  expect(sketch?.levels?.map((l) => [l.role, l.price])).toEqual([
    ["entry", entryPrice], ["sl", stopLoss], ["tp", takeProfit],
  ]);
  expect((takeProfit - entryPrice) * (entryPrice - stopLoss)).toBeGreaterThan(0);
  const target = sketch?.lines.find((l) => l.role === "target");
  expect(target?.a.price).toBe(entryPrice);
  expect(target?.b.price).toBe(takeProfit);
  expect(target!.b.time).toBeGreaterThan(target!.a.time);
}

function path(...stops: [number, number][]): number[] {
  const prices = [stops[0]![1]];
  for (let i = 1; i < stops.length; i++) {
    const [start, a] = stops[i - 1]!;
    const [end, b] = stops[i]!;
    for (let x = start + 1; x <= end; x++) prices.push(a + (b - a) * (x - start) / (end - start));
  }
  return prices;
}

function flag(length: number, minutes = 5, bear = false) {
  const pool = Array(210).fill(100.2);
  const pole = path([0, 100], [10, 110]);
  const coil = Array.from({ length }, (_, i) => {
    const depth = 4 - i / length * 2.4;
    return 110 - depth * (1 - Math.abs((i + 1) % 12 - 6) / 6);
  });
  return bars([...pool, ...pole, ...coil], minutes, bear);
}

describe("right-edge flag", () => {
  it.each(Object.entries(intervals))("draws the pool, full coil and projected target on %s", (tf, minutes) => {
    const length = tf === "1m" ? 168 : tf === "5m" ? 192 : 32;
    for (const bear of [false, true]) {
      const candles = flag(length, minutes, bear);
      const name = bear ? "bear_flag" : "bull_flag";
      const results = gatherMultiPatternCandidates(candles, tf).rows.filter(({ p }) => p.name === name);
      expect(results).toHaveLength(1);
      const { p } = results[0]!;
      expectLevels(p);
      const sketch = snapSketchToCandleTimes(p.sketch!, candles);
      const [pole, upper, lower, target] = sketch.lines;
      expect(sketch.lines.map((line) => line.role)).toEqual(["pole", "channel", "channel", "target"]);
      expect(pole!.a.time).toBe(candles[210]!.t / 1000);
      expect(pole!.b.time).toBe(candles[220]!.t / 1000);
      expect(upper!.a.time).toBe(pole!.b.time);
      expect(lower!.a.time).toBe(pole!.b.time);
      expect(upper!.b.time).toBe(lower!.b.time);
      expect(lower!.b.time).toBe(candles.at(-1)!.t / 1000);
      expect(upper!.b.price).toBeGreaterThan(lower!.b.price);
      if (bear) {
        expect(p.stopLoss).toBeGreaterThan(pole!.a.price);
        expect(upper!.b.price).toBeLessThan(upper!.a.price);
        expect(lower!.b.price).toBeCloseTo(lower!.a.price);
      } else {
        expect(p.stopLoss).toBeLessThan(pole!.a.price);
        expect(lower!.b.price).toBeGreaterThan(lower!.a.price);
        expect(upper!.b.price).toBeCloseTo(upper!.a.price);
      }
      expect(target!.a).toEqual(bear ? lower!.b : upper!.b);
      expect(target!.b.price).toBeCloseTo(p.entryPrice + pole!.b.price - pole!.a.price);
      expect(target!.b.price).toBe(p.takeProfit);
      expect(target!.b.time - target!.a.time).toBe(minutes * 60 * 8);
      expect(sketch.levels?.find((l) => l.role === "sl")?.price).toBe(p.stopLoss);
      expect(sketch.fill).toBeUndefined();
    }
  });

  it("keeps the larger 5m impulse despite a small rally and tight coil at the end", () => {
    const candles = flag(108);
    const tail = path([0, 107.9], [5, 110.1], [10, 109.4], [17, 110], [23, 109.7]);
    const data = bars([...candles.slice(0, -tail.length).map((c) => Number(c.c)), ...tail]);
    const p = collectPatternCandidates(data, "5m").find((candidate) => candidate.name === "bull_flag");
    expect(p?.sketch?.lines[0]?.b.time).toBe(candles[220]!.t / 1000);
    expect(p?.stopLoss).toBeLessThan(100);
  });

  it("starts at the pool after a fully retraced preliminary spike", () => {
    const first = path([0, 99], [7, 102.8], [17, 100.4], [23, 100.1]);
    const candles = bars([...first, ...flag(36).slice(210).map((c) => Number(c.c))]);
    const rows = gatherMultiPatternCandidates(candles, "5m").rows;
    const pole = rows.find(({ p }) => p.name === "bull_flag")?.p.sketch?.lines[0];
    expect(pole?.a.time).toBe(candles[first.length]!.t / 1000);
    expect(rows.some(({ p }) => p.name === "bull_flag")).toBe(true);
  });

  it("does not label a three-bar coil on higher timeframes or duplicate a confirmed breakout as forming", () => {
    expect(detectTextbookPatterns(flag(3), "2h").some((p) => p.name === "bull_flag")).toBe(false);
    const candles = flag(32);
    candles.splice(-2, 2, ...bars([...Array(candles.length - 2).fill(100), 111, 111.5]).slice(-2));
    const flags = detectTextbookPatterns(candles, "5m").filter((p) => p.name === "bull_flag");
    expect(flags.map((p) => p.status)).toEqual(["breakout_confirmed"]);
  });

  it("does not keep a bear flag on a 1h while a live impulse candle is still printing higher", () => {
    const t0 = 1_766_200_000_000;
    const hour = (i: number, o: number, h: number, l: number, c: number) => ({
      t: t0 + i * 3_600_000, o: String(o), h: String(h), l: String(l), c: String(c), v: "1",
    });
    const candles = [
      ...Array.from({ length: 36 }, (_, i) => hour(i, 47200, 47320, 47100, 47240)),
      hour(36, 47300, 47306, 46800, 46850),
      hour(37, 46850, 46900, 46400, 46480),
      hour(38, 46480, 46540, 46150, 46200),
      hour(39, 46200, 46754, 46232, 46500),
      hour(40, 46500, 46680, 46300, 46480),
      hour(41, 46480, 46620, 46380, 46490),
      hour(42, 46490, 46575, 46395, 46488),
      hour(43, 46488, 47405, 46470, 47266),
    ];
    const names = detectTextbookPatterns(candles, "1h", candles.at(-1)!.t + 60_000).map((p) => p.name);
    expect(names).not.toContain("bear_flag");
  });

  it("labels a sharp 5m impulse plus a four-bar coil as a forming bull flag", () => {
    const base = Array.from({ length: 40 }, (_, i) => ({
      t: 1_766_233_800_000 + i * 300_000,
      o: "46480", h: "46540", l: "46450", c: "46510",
    }));
    const rows = [
      ...base,
      { t: 1_766_245_800_000, o: "46488", h: "46563", l: "46470", c: "46551" },
      { t: 1_766_246_100_000, o: "46551", h: "47405", l: "46538", c: "47361" },
      { t: 1_766_246_400_000, o: "47361", h: "47361", l: "46924", c: "47081" },
      { t: 1_766_246_700_000, o: "47082", h: "47228", l: "47003", c: "47113" },
      { t: 1_766_247_000_000, o: "47114", h: "47227", l: "47030", c: "47166" },
      { t: 1_766_247_300_000, o: "47170", h: "47307", l: "47169", c: "47248" },
    ].map((c) => ({ ...c, v: "1" }));
    const found = detectTextbookPatterns(rows, "5m", rows.at(-1)!.t + 60_000)
      .find((p) => p.name === "bull_flag");
    expect(found?.status).toBe("forming");
    expect(found?.displayName).toMatch(/Bull Flag/i);
    expect(found?.entryPrice).toBeGreaterThan(47200);
    expect(found?.stopLoss).toBeLessThan(46550);
    expect(found?.takeProfit).toBeGreaterThan(found!.entryPrice);
    expect(found?.sketch?.label).toMatch(/Bull flag/i);
    const names = detectTextbookPatterns(rows, "5m", rows.at(-1)!.t + 60_000).map((p) => p.name);
    expect(names).not.toContain("rising_wedge");
    expect(names).not.toContain("symmetrical_triangle");
    const poleHeight = 47405 - 46470;
    expect(found!.takeProfit).toBeCloseTo(found!.entryPrice + poleHeight, 0);
    expect(found!.takeProfit).toBeGreaterThan(48100);
  });

  it("does not feature a 1m rising wedge on the coil of a bull flag", async () => {
    const t0 = 1_766_233_800_000;
    const bar = (i: number, o: number, h: number, l: number, c: number) => ({
      t: t0 + i * 60_000, o: String(o), h: String(h), l: String(l), c: String(c), v: "1",
    });
    const quiet = Array.from({ length: 80 }, (_, i) => bar(i, 46490, 46540, 46450, 46510));
    const impulse = [
      bar(80, 46510, 46563, 46470, 46551),
      bar(81, 46551, 47405, 46538, 47361),
    ];
    const coil = Array.from({ length: 24 }, (_, i) => {
      const base = 47080 + i * 9;
      return bar(82 + i, base, base + 40, base - 20, base + 18);
    });
    const candles = [...quiet, ...impulse, ...coil];
    const names = detectTextbookPatterns(candles, "1m", candles.at(-1)!.t + 1_000).map((p) => p.name);
    expect(names).toContain("bull_flag");
    expect(names).not.toContain("rising_wedge");
    expect(names).not.toContain("symmetrical_triangle");
    const featured = (await analyzeEducationalUniversal("BTC", "1m", candles))
      .sort((a, b) => a.patternName.localeCompare(b.patternName));
    expect(featured.some((s) => /Bull Flag/i.test(s.patternName))).toBe(true);
    expect(featured.some((s) => /Rising Wedge/i.test(s.patternName))).toBe(false);
  });

  it.each(Object.entries(intervals))("waits for an actual %s close, not a live print or wick", (tf, minutes) => {
    for (const bear of [false, true]) {
      const candles = flag(32, minutes, bear);
      const last = candles.at(-1)!;
      const name = bear ? "bear_flag" : "bull_flag";
      const at = (now: number) => detectTextbookPatterns(candles, tf, now).find((p) => p.name === name);
      const closesAt = last.t + minutes * 60_000;
      if (bear) last.l = "88";
      else last.h = "112";
      expect(at(closesAt)?.status).toBe("forming");
      last.c = bear ? "89.91" : "110.09";
      expect(at(closesAt - 1)?.status).toBe("breakout_pending");
      expect(at(closesAt)?.status).toBe("breakout_confirmed");
    }
  });

  it("uses Binance 21/200 direction and a real touch, without making the touch an entry", async () => {
    const candles = flag(32);
    const last = candles.at(-1)!;
    last.l = "108";
    last.h = "110";
    const context = inferMarketBias(candles, candles, "5m");
    expect(context.bias).toBe("bullish");
    expect(context.label).toContain("testing the 21 SMA for continuation");
    expect(inferMarketBias(candles, undefined, "5m").bias).toBe("neutral_choppy");
    const signals = await analyzeEducationalUniversal("TEST", "5m", candles);
    const signal = signals.find((s) => s.patternName === "Bull Flag");
    expect(signal?.tradeable).toBe(false);
    expect(signal?.educationalNote).toContain("below the pool");
    expect(signal?.whatToWatch).toContain("5m close above the upper boundary");
    expect(signal?.whyDetected?.toLowerCase()).toContain("bull flag");
    expect(signal?.invalidation?.toLowerCase()).toContain("invalid");
    expect(signal?.risks?.toLowerCase()).toContain("fees");
    expect(signal?.sketch?.levels).toHaveLength(3);
    const bear = flag(32, 5, true);
    const short = (await analyzeEducationalUniversal("TEST-BEAR", "5m", bear)).find((s) => s.patternName === "Bear Flag");
    expect(short?.maFilterReason).toContain("21 SMA below 200 SMA");
    expect(short?.educationalNote).toContain("above the pool");
    expect(short?.whatToWatch).toContain("5m close below the lower boundary");
  });
});

function channel(upperSlope: number, lowerSlope: number, mirror = false) {
  const points: [number, number][] = [[0, 102]];
  for (let i = 0; i <= 36; i += 6) {
    points.push([i + 6, i % 12 === 0 ? 106 + upperSlope * i : 100 + lowerSlope * i]);
  }
  const last = (106 + upperSlope * 38 + 100 + lowerSlope * 38) / 2;
  return bars(path(...points, [44, last]), 120, mirror);
}

describe.each(Object.entries(intervals))("converging channels on %s", (tf, minutes) => {
  it.each([
    ["rising_wedge", 0.035, 0.12, false],
    ["falling_wedge", 0.035, 0.12, true],
    ["ascending_triangle", 0, 0.09, false],
    ["descending_triangle", 0, 0.09, true],
    ["symmetrical_triangle", -0.045, 0.045, false],
  ] as const)("draws %s with two real touches per rail", (name, high, low, mirror) => {
    const prices = channel(high, low, mirror).map((c) => Number(c.c));
    const candles = bars([...Array(210).fill(prices[0]), ...prices], minutes);
    const result = gatherMultiPatternCandidates(candles, tf).rows.find(({ p }) => p.name === name);
    expect(result).toBeDefined();
    expectLevels(result!.p);
    const sketch = result!.p.sketch;
    expect(sketch?.anchors).toHaveLength(4);
    expect(sketch?.fill).toBeUndefined();
    const [upper, lower] = sketch!.lines.filter((l) => l.role === "channel");
    expect(upper!.a.time).toBe(lower!.a.time);
    expect(upper!.b.time).toBe(lower!.b.time);
    expect(upper!.b.time).toBe(candles.at(-1)!.t / 1000);
    expect(upper!.b.price - lower!.b.price).toBeGreaterThan(0);
    expect(upper!.b.price - lower!.b.price).toBeLessThan(upper!.a.price - lower!.a.price);
  });

  it("passes each family and all three price levels through the educational scanner", async () => {
    const sample = (high: number, low: number) =>
      bars([...Array(210).fill(102), ...channel(high, low).map((c) => Number(c.c))], minutes);
    for (const [name, candles] of [
      ["Bull Flag", flag(32, minutes)],
      ["Ascending Triangle", sample(0, 0.09)],
      ["Rising Wedge", sample(0.035, 0.12)],
    ] as const) {
      const signals = await analyzeEducationalUniversal(`TEST-${name}`, tf, candles);
      const signal = signals.find((s) => s.patternName.startsWith(name));
      expect(signal?.sketch?.levels?.map((l) => l.role)).toEqual(["entry", "sl", "tp"]);
      expect(signal?.whatToWatch).toContain(`${tf} close`);
      expect(signal?.tradeable).toBe(false);
    }
  });
});

it("retains a closed symmetrical downside trigger through a live retest of the sloping rail", () => {
  const candles = channel(-0.045, 0.045);
  const closed = candles.at(-2)!;
  Object.assign(closed, { c: "101.3", l: "101.2" });
  const p = detectTextbookPatterns(candles, "2h", candles.at(-1)!.t + 1)
    .find((row) => row.name === "symmetrical_triangle")!;
  expect(p?.status).toBe("breakout_confirmed");
  expect(getPatternStructuralBias(p)).toBe("bearish");
  expectLevels(p);
  const [upper, lower, arrow] = p.sketch!.lines;
  expect(arrow!.a.time).toBe(closed.t / 1000);
  expect(arrow!.b.time).toBeGreaterThan(candles.at(-1)!.t / 1000);
  expect(p.entryPrice).toBeCloseTo(lower!.b.price - 0.045);
  expect(p.entryPrice - p.takeProfit).toBeCloseTo(upper!.a.price - lower!.a.price);
});

describe("invalid channels", () => {
  it("rejects parallel, barely tilted, stale and pierced wedges", () => {
    const stale = channel(0.035, 0.12);
    const pierced = channel(0.035, 0.12);
    pierced[30]!.h = "140";
    for (const candles of [channel(0.06, 0.06), channel(0.003, 0.09), pierced,
      bars([...stale.map((c) => Number(c.c)), ...Array(24).fill(105)])]) {
      expect(gatherMultiPatternCandidates(candles, "4h").rows.some(({ p }) => p.name.includes("wedge"))).toBe(false);
    }
  });

  it("does not connect a dump and rebound as H-L-L-H", () => {
    const candles = channel(0.035, 0.12);
    const highs = [6, 42].map((idx) => ({ idx, price: Number(candles[idx]!.h) }));
    const lows = [12, 36].map((idx) => ({ idx, price: Number(candles[idx]!.l) }));
    expect(sketchWedge(candles, highs, lows, "rising")).toBeUndefined();
  });
});

describe("reversals and chart projection", () => {
  it.each(Object.entries(intervals))("detects genuine doubles and shoulders on %s", (tf, minutes) => {
    for (const inverse of [false, true]) {
      const setups = [
        [inverse ? "inverse_head_and_shoulders" : "head_and_shoulders",
          path([0, 95], [28, 105], [35, 100], [42, 110], [49, 100.5], [56, 105.3], [60, 102])],
        [inverse ? "double_bottom" : "double_top",
          path([0, 95], [28, 105], [36, 101], [44, 105.1], [48, 103])],
      ] as const;
      for (const [name, prices] of setups) {
        const candles = bars([...Array(210).fill(95), ...prices], minutes, inverse);
        const result = gatherMultiPatternCandidates(candles, tf).rows.find(({ p }) => p.name === name);
        expect(result).toBeDefined();
        expectLevels(result!.p);
      }
    }
  });

  it("requires both shoulders and a real neckline on every timeframe", () => {
    const prices = path([0, 95], [28, 105], [35, 100], [42, 110], [49, 100.5], [56, 105.3], [60, 102]);
    for (const inverse of [false, true]) {
      const candles = bars(prices, 30, inverse);
      const name = inverse ? "inverse_head_and_shoulders" : "head_and_shoulders";
      const p = detectTextbookPatterns(candles, "30m").find((v) => v.name === name)!;
      expect(p.sketch?.anchors).toHaveLength(5);
      expect(p.sketch?.lines.find((l) => l.role === "neck")?.b.price).toBe(p.entryPrice);
      for (const tf of ["1m", "5m", "15m", "1h", "4h"]) {
        expect(refineWithTextbook(candles, p, tf)?.name).toBe(name);
      }
      const zigzag = bars(path([0, 95], [28, 105], [35, 102], [42, 110], [49, 107], [56, 109.9], [60, 108]), 30, inverse);
      expect(refineWithTextbook(zigzag, p, "30m")).toBeNull();
    }
  });

  it("requires a real middle turn for doubles on every timeframe", () => {
    for (const bottom of [false, true]) {
      const candles = bars(path([0, 95], [28, 105], [36, 101], [44, 105.1], [48, 103]), 60, bottom);
      const name = bottom ? "double_bottom" : "double_top";
      expect(detectTextbookPatterns(candles, "1h").find((p) => p.name === name)?.sketch?.anchors).toHaveLength(3);
      expect(detectTextbookPatterns(candles, "15m").find((p) => p.name === name)?.sketch?.anchors).toHaveLength(3);
      const noMiddle = bars(path([0, 95], [28, 105], [44, 105.1], [48, 103]), 60, bottom);
      expect(gatherMultiPatternCandidates(noMiddle, "1h").rows.some(({ p }) => p.name === name)).toBe(false);
    }
  });

  it("keeps future logical coordinates distinct and does not invent client geometry", () => {
    const candles = flag(32);
    const now = candles.at(-1)!.t / 1000;
    const scale = {
      timeToIndex: () => 112,
      logicalToCoordinate: (x: number) => x * 5,
      timeToCoordinate: () => null,
    } as Parameters<typeof sketchTimeCoordinate>[0];
    expect(sketchTimeCoordinate(scale, now + 300, candles)).toBe(565);
    expect(sketchTimeCoordinate(scale, now + 2700, candles)).toBe(605);
    for (const name of ["Bull Flag", "Rising Wedge", "SMA Crossover", "Ascending Triangle"]) {
      expect(buildPatternOutlineFromCandles(candles, name)).toBeNull();
    }
  });

  it("does not keep stale geometry alive on a new candle", () => {
    const candles = flag(32);
    const rows = gatherMultiPatternCandidates(candles, "5m").rows;
    expect(rows.length).toBeGreaterThan(0);
    persistPatternRows("fixture", "5m", 109, rows, 1);
    expect(persistPatternRows("fixture", "5m", 109, [], 2)).toEqual([]);
  });
});
