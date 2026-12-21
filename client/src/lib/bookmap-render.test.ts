import { describe, expect, it } from "vitest";
import { BOOKMAP_PAD, blur1d, bookmapHeatColor, bookmapHeatRgb, isPriceScaleX, plotRightEdge, priceToY, yToPrice } from "./bookmap-render";

const meta = { midPrice: 100, minPrice: 90, maxPrice: 110, binSize: 1, priceBins: 20 };

describe("price axis mapping", () => {
  it("round-trips price through Y", () => {
    const height = 400;
    const y = priceToY(100, meta, height);
    expect(yToPrice(y, meta, height)).toBeCloseTo(100, 5);
    const highY = priceToY(110, meta, height);
    expect(highY).toBeCloseTo(BOOKMAP_PAD.top, 5);
  });

  it("treats the right strip as the Bookmap price scale", () => {
    const width = 800;
    expect(isPriceScaleX(plotRightEdge(width) + 8, width)).toBe(true);
    expect(isPriceScaleX(40, width)).toBe(false);
  });

  it("paints empty heat as opaque navy and walls as opaque red", () => {
    expect(bookmapHeatColor(0)).toMatch(/^rgb\(/);
    expect(bookmapHeatColor(1)).toMatch(/^rgb\(/);
    expect(bookmapHeatColor(0.95)).toMatch(/rgb\(/);
    expect(bookmapHeatRgb(0)).toEqual([11, 18, 28]);
  });

  it("blurs a spike into neighboring bins", () => {
    const out = blur1d([0, 0, 1, 0, 0], 1);
    expect(out[2]).toBeGreaterThan(out[1]);
    expect(out[1]).toBeGreaterThan(out[0]);
  });

  it("maps typical book size to cyan, not the red wall color", () => {
    const cyan = bookmapHeatRgb(0.12);
    const wall = bookmapHeatRgb(0.95);
    expect(cyan[2]).toBeGreaterThan(cyan[0]);
    expect(wall[0]).toBeGreaterThan(wall[2]);
  });
});
