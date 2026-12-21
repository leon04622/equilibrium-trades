import { describe, expect, it } from "vitest";
import { applyMarginSummaryFromAccountState, readMarginBuyingPower } from "./hl-account-map";

describe("readMarginBuyingPower", () => {
  it("treats free equity as perp available when withdrawable is 0", () => {
    const read = readMarginBuyingPower({
      marginSummary: {
        accountValue: "14.95",
        totalMarginUsed: "0",
      } as never,
      withdrawable: "0",
    });
    expect(read?.balance).toBeCloseTo(14.95, 5);
    expect(read?.withdrawable).toBeCloseTo(14.95, 5);
  });

  it("does not NaN-zero equity when totalMarginUsed is missing", () => {
    const read = readMarginBuyingPower({
      marginSummary: {
        accountValue: "14.95",
        totalMarginUsed: "",
      } as never,
      withdrawable: "",
    });
    expect(read?.accountValue).toBeCloseTo(14.95, 5);
    expect(read?.marginUsed).toBe(0);
    expect(read?.balance).toBeCloseTo(14.95, 5);
  });

  it("falls back to crossMarginSummary account value", () => {
    const read = readMarginBuyingPower({
      marginSummary: {
        accountValue: "0",
        totalMarginUsed: "0",
      } as never,
      crossMarginSummary: { accountValue: "14.95", totalNtlPos: "0" },
      withdrawable: "0",
    });
    expect(read?.accountValue).toBeCloseTo(14.95, 5);
    expect(read?.balance).toBeCloseTo(14.95, 5);
  });
});

describe("applyMarginSummaryFromAccountState", () => {
  it("writes free equity into balance", () => {
    let balance = -1;
    let withdrawable = -1;
    applyMarginSummaryFromAccountState(
      {
        marginSummary: {
          accountValue: "14.95",
          totalMarginUsed: "0",
        } as never,
        withdrawable: "0",
      },
      {
        setAccountValue: () => {},
        setMarginUsed: () => {},
        setBalance: (n) => {
          balance = n;
        },
        setWithdrawable: (n) => {
          withdrawable = n;
        },
      },
    );
    expect(balance).toBeCloseTo(14.95, 5);
    expect(withdrawable).toBeCloseTo(14.95, 5);
  });
});
