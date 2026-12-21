import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PatternAiOutline } from "../components/pattern-ai-outline";
import { selectTpSlOrders } from "./chart-tpsl-from-orders";
import { convertRawFrontendOrdersToHl } from "./hl-account-map";
import { clampTpslDragPrice } from "./trailing-stop-orchestrator";
import { sameMarketCoin } from "./utils";
import type { Position } from "./trading-context";

describe("educational levels", () => {
  function draw(dimmed = false) {
    const start = { time: 1_700_000_000, price: 100 };
    const entry = { time: start.time + 60, price: 102 };
    const sketch = {
      lines: [
        { a: start, b: entry, role: "channel" as const },
        { a: entry, b: { time: start.time + 540, price: 106 }, role: "target" as const },
      ],
      levels: [
        { price: 102, role: "entry" as const, label: "Trigger" },
        { price: 106, role: "tp" as const, label: "TP" },
        { price: 98, role: "sl" as const, label: "SL" },
      ],
    };
    const scale = {
      width: () => 600, timeToIndex: () => 32, timeToCoordinate: () => 320,
      logicalToCoordinate: (i: number) => i * 10,
    };
    const props = {
      chartRef: { current: { timeScale: () => scale } },
      seriesRef: { current: { priceToCoordinate: (p: number) => 1200 - p * 10 } },
      paneRef: { current: { clientWidth: 660 } },
      candles: [start, entry].map((p) => ({ t: p.time * 1000, h: p.price + 1, l: p.price - 1 })),
      dimmed, sketch, orderGutter: 116,
    } as unknown as ComponentProps<typeof PatternAiOutline>;
    return renderToStaticMarkup(createElement(PatternAiOutline, props));
  }

  it("draws a dashed trigger, full-width TP/SL, future arrow and prices with no hit targets", () => {
    const svg = draw();
    expect(svg).toContain('pointer-events="none"');
    expect(svg).toMatch(/data-role="entry"[^>]+stroke-dasharray="6 5"/);
    expect(svg).toMatch(/data-role="tp"[^>]+x1="0"[^>]+x2="600"/);
    expect(svg).toMatch(/data-role="sl"[^>]+x1="0"[^>]+x2="600"/);
    expect(svg).toMatch(/data-role="target"[^>]+x1="320"[^>]+x2="400"/);
    for (const label of ["Entry 102", "TP 106", "SL 98"]) expect(svg).toContain(label);
    expect(svg).not.toContain("data-tpsl-kind");
  });

  it("keeps secondary channels but never adds a second set of trade levels", () => {
    const svg = draw(true);
    expect(svg).toContain('data-role="channel"');
    expect(svg).not.toContain("data-level-label");
    expect(svg).not.toContain('data-role="target"');
  });

  it("paints a frozen taken-trade outline in gold without snapping to later candles", () => {
    const start = { time: 1_700_000_000, price: 100 };
    const entry = { time: start.time + 60, price: 102 };
    const sketch = {
      lines: [
        { a: start, b: entry, role: "channel" as const },
        { a: entry, b: { time: start.time + 540, price: 96 }, role: "target" as const },
      ],
      levels: [
        { price: 102, role: "entry" as const },
        { price: 106, role: "tp" as const },
        { price: 98, role: "sl" as const },
      ],
    };
    const scale = {
      width: () => 600, timeToIndex: () => 32, timeToCoordinate: (t: number) => (t - start.time) / 6,
      logicalToCoordinate: (i: number) => i * 10,
    };
    const svg = renderToStaticMarkup(createElement(PatternAiOutline, {
      chartRef: { current: { timeScale: () => scale } },
      seriesRef: { current: { priceToCoordinate: (p: number) => 1200 - p * 10 } },
      paneRef: { current: { clientWidth: 660 } },
      candles: [{ t: (start.time + 9_000) * 1000, h: 110, l: 90 }],
      frozen: true,
      tone: "trade",
      sketch,
    } as unknown as ComponentProps<typeof PatternAiOutline>));
    expect(svg).toContain('data-testid="pattern-ai-outline-trade"');
    expect(svg).toContain("rgba(250, 204, 21, 0.78)");
    expect(svg).toContain("opacity-[0.88]");
    expect(svg).toContain('data-role="target"');
    expect(svg).toContain("TP 106");
    expect(svg).toContain("SL 98");
    expect(svg).not.toContain("data-level-label=\"entry\"");
  });

  it("hides forming Entry/TP/SL rails when a live position already owns those lines", () => {
    const svg = draw(false);
    const quiet = renderToStaticMarkup(createElement(PatternAiOutline, {
      ...( {
        chartRef: { current: { timeScale: () => ({
          width: () => 600, timeToIndex: () => 32, timeToCoordinate: () => 320,
          logicalToCoordinate: (i: number) => i * 10,
        }) } },
        seriesRef: { current: { priceToCoordinate: (p: number) => 1200 - p * 10 } },
        paneRef: { current: { clientWidth: 660 } },
        candles: [{ t: 1_700_000_000 * 1000, h: 101, l: 99 }],
        hideLevels: true,
        sketch: {
          lines: [
            { a: { time: 1_700_000_000, price: 100 }, b: { time: 1_700_000_060, price: 102 }, role: "channel" as const },
            { a: { time: 1_700_000_060, price: 102 }, b: { time: 1_700_000_540, price: 106 }, role: "target" as const },
          ],
          levels: [
            { price: 102, role: "entry" as const },
            { price: 106, role: "tp" as const },
            { price: 98, role: "sl" as const },
          ],
        },
      } as unknown as ComponentProps<typeof PatternAiOutline> ),
    }));
    expect(svg).toContain("Entry 102");
    expect(quiet).not.toContain("data-level-label");
    expect(quiet).toContain('data-role="target"');
  });
});

describe("native order identity", () => {
  const position = { coin: "BTC", side: "long", markPrice: 105, entryPrice: 100 } as Position;
  const orders = convertRawFrontendOrdersToHl([
    { coin: "ETH", oid: 1, triggerPx: "110", tpsl: "tp" },
    { coin: "BTC", oid: 2, triggerPx: "108", tpsl: "tp", reduceOnly: true },
    { coin: "BTC", oid: 3, triggerPx: "102", tpsl: "sl", reduceOnly: true },
  ]);

  it.each(["BTC", "BTC-USDC", "btcusdc", "BTC-USDT", "BINANCE:BTCUSDT", "BTC-PERP"])(
    "matches %s to its position and both real order IDs, including a profit-lock SL",
    (coin) => {
      const found = selectTpSlOrders(coin, position, orders);
      expect([found.tpOrder?.oid, found.slOrder?.oid]).toEqual([2, 3]);
      expect([found.tpPrice, found.slPrice]).toEqual([108, 102]);
    },
  );

  it("does not leak a different asset, spot index or venue into the draggable market", () => {
    expect(sameMarketCoin("@123", "123")).toBe(false);
    expect(sameMarketCoin("xyz:BTC", "BTC")).toBe(false);
    expect(selectTpSlOrders("ETH", position, orders)).toEqual({ tpPrice: null, slPrice: null });
  });

  it("keeps typed short triggers when reduceOnly is omitted and uses trigger, not limit, prices", () => {
    const short = { ...position, side: "short" as const, size: 1, markPrice: 95 };
    const raw = convertRawFrontendOrdersToHl([
      { coin: "BTC", oid: 4, limitPx: "94", orderType: "Limit" },
      { coin: "BTC", oid: 5, triggerPx: "91", limitPx: "90", orderType: "Take Profit Market" },
      { coin: "BTC", oid: 6, triggerPx: "98", limitPx: "99", orderType: "Stop Market" },
    ]);
    const found = selectTpSlOrders("BTC-USDC", short, raw);
    expect([found.tpOrder?.oid, found.slOrder?.oid]).toEqual([5, 6]);
    expect([found.tpPrice, found.slPrice]).toEqual([91, 98]);
  });

  it.each([true, false])("clamps a drop on the wrong side of the mark (long: %s)", (isLong) => {
    const sign = isLong ? 1 : -1;
    const mark = 100 + 5 * sign;
    const tp = clampTpslDragPrice("tp", 100 - sign, isLong, 100, mark, mark);
    const sl = clampTpslDragPrice("sl", mark + sign, isLong, 100, mark, mark);
    expect((tp - mark) * sign).toBeGreaterThan(0);
    expect((mark - sl) * sign).toBeGreaterThan(0);
  });
});
