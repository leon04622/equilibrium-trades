import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EntryPatternPinBar } from "./entry-pattern-pin-bar";
import type { LockedEntryPattern } from "@/lib/entry-pattern-pins";

const pin = (id: string, name: string): LockedEntryPattern => ({
  id,
  coin: "BTC",
  timeframe: "5m",
  side: "short",
  patternName: name,
  bias: "bearish",
  sketch: {
    lines: [
      { a: { time: 1, price: 1 }, b: { time: 2, price: 2 }, role: "channel" },
      { a: { time: 2, price: 2 }, b: { time: 3, price: 0 }, role: "target" },
    ],
  },
  fillPrice: 90_000,
  pinnedAt: "2026-12-21T11:00:00.000Z",
});

describe("EntryPatternPinBar", () => {
  it("renders one dismiss chip per taken trade plus clear all", () => {
    const html = renderToStaticMarkup(
      createElement(EntryPatternPinBar, {
        pins: [pin("a", "Bear Flag"), pin("b", "Descending Triangle")],
        onRemove: () => undefined,
        onClearAll: () => undefined,
      }),
    );
    expect(html).toContain("data-testid=\"entry-pattern-pins\"");
    expect(html).toContain("Bear Flag");
    expect(html).toContain("Descending Triangle");
    expect(html).toContain("Clear all");
    expect(html).toContain("Remove Bear Flag entry pattern");
  });

  it("renders nothing when no trades were taken", () => {
    expect(
      renderToStaticMarkup(
        createElement(EntryPatternPinBar, {
          pins: [],
          onRemove: () => undefined,
          onClearAll: () => undefined,
        }),
      ),
    ).toBe("");
  });
});
