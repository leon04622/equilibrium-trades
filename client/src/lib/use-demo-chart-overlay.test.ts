import { describe, expect, it } from "vitest";
import { emptyDemoAccount, openDemoPosition } from "@shared/demo-trading";
import { mapDemoAccount } from "./use-demo-chart-overlay";

describe("mapDemoAccount", () => {
  it("turns a paper fill into a Positions-tab row labelled demo", () => {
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
    const { demoPositions, demoOrders } = mapDemoAccount(opened.account, { BTC: 50_100 });
    expect(demoPositions).toHaveLength(1);
    expect(demoPositions[0]?.isDemo).toBe(true);
    expect(demoPositions[0]?.unrealizedPnl).toBeGreaterThan(0);
    expect(demoOrders.some((o) => o.hlTpsl === "sl")).toBe(true);
    expect(demoOrders.some((o) => o.hlTpsl === "tp")).toBe(true);
  });
});
