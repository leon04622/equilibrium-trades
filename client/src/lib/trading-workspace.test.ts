import { describe, expect, it } from "vitest";
import {
  demoWorkspaceHref,
  isDemoTradingPath,
  isLiveTradingPath,
  isTradingWorkspacePath,
  liveWorkspaceHref,
} from "./trading-workspace";

describe("trading workspace paths", () => {
  it("treats /trading and /trade as live, /demo as paper", () => {
    expect(isLiveTradingPath("/trading")).toBe(true);
    expect(isLiveTradingPath("/trade/")).toBe(true);
    expect(isLiveTradingPath("/demo")).toBe(false);
    expect(isDemoTradingPath("/demo")).toBe(true);
    expect(isDemoTradingPath("/demo/")).toBe(true);
    expect(isDemoTradingPath("/trading")).toBe(false);
    expect(isTradingWorkspacePath("/demo")).toBe(true);
    expect(isTradingWorkspacePath("/patterns")).toBe(false);
  });

  it("keeps the selected coin when switching desks", () => {
    expect(demoWorkspaceHref("BTC")).toBe("/demo?coin=BTC");
    expect(liveWorkspaceHref("ETH")).toBe("/trading?coin=ETH");
  });
});
