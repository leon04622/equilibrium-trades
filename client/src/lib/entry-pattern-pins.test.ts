import { describe, expect, it } from "vitest";
import type { PatternSketch } from "@shared/pattern-sketch";
import {
  canPinEntryPattern,
  entryPatternFingerprint,
  liveSketchIsPinned,
  mergePinnedEntryPattern,
  parseStoredEntryPins,
  pinsForChart,
  withoutChartPins,
  type LockedEntryPattern,
} from "./entry-pattern-pins";

const sketch = (t = 1_700_000_000): PatternSketch => ({
  lines: [
    { a: { time: t, price: 100 }, b: { time: t + 60, price: 102 }, role: "channel" },
    { a: { time: t + 60, price: 102 }, b: { time: t + 120, price: 96 }, role: "target" },
  ],
  label: "Bear Flag",
});

function pin(over: Partial<LockedEntryPattern> = {}): LockedEntryPattern {
  return {
    id: over.id ?? "p1",
    coin: over.coin ?? "BTC",
    timeframe: over.timeframe ?? "5m",
    side: over.side ?? "short",
    patternName: over.patternName ?? "Bear Flag",
    bias: over.bias ?? "bearish",
    sketch: over.sketch ?? sketch(),
    fillPrice: over.fillPrice ?? 101,
    pinnedAt: over.pinnedAt ?? "2026-12-21T11:00:00.000Z",
  };
}

describe("entry pattern pins", () => {
  it("only pins a real sketch (taken trades with geometry)", () => {
    expect(canPinEntryPattern(null)).toBe(false);
    expect(canPinEntryPattern({ lines: [] })).toBe(false);
    expect(canPinEntryPattern(sketch())).toBe(true);
  });

  it("does not duplicate the same setup", () => {
    const a = pin();
    const again = pin({ id: "p2", fillPrice: 99 });
    expect(mergePinnedEntryPattern([a], again)).toEqual([a]);
    expect(entryPatternFingerprint(a)).toBe(entryPatternFingerprint(again));
  });

  it("keeps a newer pin and drops off the oldest past the cap", () => {
    const many = Array.from({ length: 8 }, (_, i) => pin({ id: `old-${i}`, sketch: sketch(1_700_000_000 + i) }));
    const extra = pin({ id: "new", sketch: sketch(1_800_000_000) });
    const merged = mergePinnedEntryPattern(many, extra);
    expect(merged).toHaveLength(8);
    expect(merged[0]!.id).toBe("new");
    expect(merged.some((p) => p.id === "old-7")).toBe(false);
  });

  it("draws pins only on the coin and timeframe they were taken", () => {
    const list = [pin(), pin({ id: "eth", coin: "ETH" }), pin({ id: "1h", timeframe: "1h", sketch: sketch(9) })];
    expect(pinsForChart(list, "BTC", "5m").map((p) => p.id)).toEqual(["p1"]);
    expect(withoutChartPins(list, "BTC", "5m").map((p) => p.id)).toEqual(["eth", "1h"]);
  });

  it("hides the live overlay when it is the same setup that was taken", () => {
    const taken = pin();
    expect(liveSketchIsPinned([taken], taken)).toBe(true);
    expect(liveSketchIsPinned([taken], { ...taken, sketch: sketch(9_999) })).toBe(false);
  });

  it("ignores corrupt storage", () => {
    expect(parseStoredEntryPins("not-json")).toEqual([]);
    expect(parseStoredEntryPins(JSON.stringify([{ id: "x" }]))).toEqual([]);
    expect(parseStoredEntryPins(JSON.stringify([pin()]))).toHaveLength(1);
  });
});
