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
