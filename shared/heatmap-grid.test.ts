import { describe, expect, it } from "vitest";
import {
  buildHeatmapFromSnapshots,
  panPriceWindow,
  stickyPriceWindow,
  zoomPriceWindow,
  type OrderBookSnapshot,
} from "./heatmap-grid";

function snap(ts: number, mid: number, wallBid: number, wallAsk: number): OrderBookSnapshot {
  return {
    timestamp: ts,
    bids: [{ price: mid - 1, size: 1 }, { price: wallBid, size: 50 }],
    asks: [{ price: mid + 1, size: 1 }, { price: wallAsk, size: 50 }],
  };
}

describe("stickyPriceWindow", () => {
  it("holds the previous window while mid stays inside the inner band", () => {
    const first = stickyPriceWindow(100, 0.02, null);
    const held = stickyPriceWindow(100.3, 0.02, first);
    expect(held.minPrice).toBe(first.minPrice);
    expect(held.maxPrice).toBe(first.maxPrice);
  });

  it("recenters when mid walks to the edge", () => {
    const first = stickyPriceWindow(100, 0.01, null);
    const moved = stickyPriceWindow(101.2, 0.01, first);
    expect(moved.minPrice).not.toBe(first.minPrice);
    expect(moved.minPrice).toBeCloseTo(101.2 * 0.99, 5);
  });

  it("centers the Y axis on mid and fits a tight zoom to the near book", () => {
    const book = snap(1, 100, 99.4, 100.6);
    const win = stickyPriceWindow(100, 0.002, null, book);
    expect((win.minPrice + win.maxPrice) / 2).toBeCloseTo(100, 5);
    expect(win.maxPrice - win.minPrice).toBeLessThan(2);
    expect(win.minPrice).toBeLessThan(99.4);
    expect(win.maxPrice).toBeGreaterThan(100.6);
  });
});

describe("zoomPriceWindow", () => {
  it("narrows around the drag anchor when zooming in", () => {
    const next = zoomPriceWindow({ minPrice: 100, maxPrice: 110 }, 0.5, 105);
    expect(next.maxPrice - next.minPrice).toBeCloseTo(5, 5);
    expect(next.minPrice).toBeCloseTo(102.5, 5);
    expect(next.maxPrice).toBeCloseTo(107.5, 5);
  });

  it("keeps the grabbed price when panning", () => {
    const next = panPriceWindow({ minPrice: 100, maxPrice: 110 }, 2);
    expect(next.minPrice).toBeCloseTo(102, 5);
    expect(next.maxPrice).toBeCloseTo(112, 5);
  });
});

describe("buildHeatmapFromSnapshots", () => {
  it("smears a resting wall across neighboring price bins", () => {
    const book: OrderBookSnapshot = {
      timestamp: 1,
      bids: [{ price: 100, size: 40 }],
      asks: [{ price: 101, size: 1 }],
    };
    const { heatmap, meta } = buildHeatmapFromSnapshots([book], 0.02);
    expect(meta).toBeTruthy();
    const col = heatmap[0];
    const hot = col.reduce((m, c, i) => (c.totalVolume > m.v ? { i, v: c.totalVolume } : m), {
      i: 0,
      v: 0,
    });
    expect(col[hot.i - 1]?.totalVolume ?? 0).toBeGreaterThan(0);
    expect(col[hot.i + 1]?.totalVolume ?? 0).toBeGreaterThan(0);
  });

  it("keeps historical heat on the same price bins across a small mid drift", () => {
    const a = snap(1, 100, 99, 101);
    const b = snap(2, 100.2, 99, 101);
    const first = buildHeatmapFromSnapshots([a], 0.03);
    const second = buildHeatmapFromSnapshots([a, b], 0.03, {
      minPrice: first.meta!.minPrice,
      maxPrice: first.meta!.maxPrice,
    });
    expect(second.meta?.minPrice).toBe(first.meta?.minPrice);
    const firstHot = first.heatmap[0].reduce((m, c, i) => (c.totalVolume > m.v ? { i, v: c.totalVolume } : m), {
      i: 0,
      v: 0,
    });
    const secondHot = second.heatmap[0].reduce((m, c, i) => (c.totalVolume > m.v ? { i, v: c.totalVolume } : m), {
      i: 0,
      v: 0,
    });
    expect(secondHot.i).toBe(firstHot.i);
  });
});
