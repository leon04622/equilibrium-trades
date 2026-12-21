import { describe, expect, it } from "vitest";
import { BOOKMAP_PAD, isPriceScaleX, plotRightEdge, priceToY, yToPrice } from "./bookmap-render";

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
});
