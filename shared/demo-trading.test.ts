import { describe, expect, it } from "vitest";
import {
  applyDemoStops,
  closeDemoPosition,
  DEMO_START_CASH,
  demoEquity,
  emptyDemoAccount,
  openDemoPosition,
  updateDemoTpsl,
} from "./demo-trading";

describe("demo trading", () => {
  it("opens a paper long without touching live cash math incorrectly", () => {
    const opened = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_000,
      leverage: 10,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.account.positions).toHaveLength(1);
    expect(opened.account.cash).toBeLessThan(DEMO_START_CASH);
    expect(demoEquity(opened.account, { BTC: 50_000 })).toBeLessThan(DEMO_START_CASH);
  });

  it("rejects a size the demo account cannot margin", () => {
    const opened = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 10,
      price: 50_000,
      leverage: 1,
    });
    expect(opened.ok).toBe(false);
  });

  it("partial close leaves the rest of the demo position", () => {
    const opened = openDemoPosition(emptyDemoAccount(), {
      coin: "ETH",
      side: "long",
      size: 2,
      price: 100,
      leverage: 5,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const reduced = closeDemoPosition(opened.account, opened.position.id, 110, undefined, 0.5);
    expect(reduced.ok).toBe(true);
    if (!reduced.ok) return;
    expect(reduced.account.positions).toHaveLength(1);
    expect(reduced.account.positions[0]?.size).toBeCloseTo(1.5);
    expect(reduced.pnl).toBeGreaterThan(4);
  });

  it("realises PnL on close", () => {
    const opened = openDemoPosition(emptyDemoAccount(), {
      coin: "ETH",
      side: "long",
      size: 1,
      price: 100,
      leverage: 5,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const closed = closeDemoPosition(opened.account, opened.position.id, 110);
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    expect(closed.pnl).toBeGreaterThan(8);
    expect(closed.account.positions).toHaveLength(0);
  });

  it("stores dragged SL and TP on the open paper position", () => {
    const opened = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_000,
      leverage: 10,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const moved = updateDemoTpsl(opened.account, opened.position.id, { sl: 49_000, tp: 52_000 });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.account.positions[0]?.sl).toBe(49_000);
    expect(moved.account.positions[0]?.tp).toBe(52_000);
  });

  it("nets a second same-side fill into one BTC position", () => {
    const first = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_000,
      leverage: 10,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = openDemoPosition(first.account, {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 52_000,
      leverage: 10,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.action).toBe("added");
    expect(second.account.positions).toHaveLength(1);
    expect(second.account.positions[0]?.size).toBeCloseTo(0.02);
    expect(second.account.positions[0]?.entry).toBeCloseTo(51_000);
  });

  it("lets ETH stay open while BTC is already open", () => {
    const btc = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_000,
      leverage: 10,
    });
    expect(btc.ok).toBe(true);
    if (!btc.ok) return;
    const eth = openDemoPosition(btc.account, {
      coin: "ETH",
      side: "short",
      size: 0.2,
      price: 2_000,
      leverage: 5,
    });
    expect(eth.ok).toBe(true);
    if (!eth.ok) return;
    expect(eth.account.positions).toHaveLength(2);
  });

  it("reduces then flips when selling through a long", () => {
    const opened = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 0.02,
      price: 50_000,
      leverage: 10,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const reduce = openDemoPosition(opened.account, {
      coin: "BTC",
      side: "short",
      size: 0.01,
      price: 50_000,
      leverage: 10,
    });
    expect(reduce.ok).toBe(true);
    if (!reduce.ok) return;
    expect(reduce.action).toBe("reduced");
    expect(reduce.account.positions).toHaveLength(1);
    expect(reduce.account.positions[0]?.side).toBe("long");
    expect(reduce.account.positions[0]?.size).toBeCloseTo(0.01);

    const flip = openDemoPosition(reduce.account, {
      coin: "BTC",
      side: "short",
      size: 0.03,
      price: 50_000,
      leverage: 10,
    });
    expect(flip.ok).toBe(true);
    if (!flip.ok) return;
    expect(flip.action).toBe("flipped");
    expect(flip.account.positions).toHaveLength(1);
    expect(flip.account.positions[0]?.side).toBe("short");
    expect(flip.account.positions[0]?.size).toBeCloseTo(0.02);
  });

  it("closes a long when mark trades through the stop", () => {
    const opened = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_000,
      leverage: 10,
      sl: 49_000,
      tp: 52_000,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const next = applyDemoStops(opened.account, { BTC: 48_900 });
    expect(next.positions).toHaveLength(0);
    expect(next.closed[0]?.exit).toBe(49_000);
  });
});
