import { describe, expect, it } from "vitest";
import {
  closeLatestOpenJournalEntry,
  insertTradeJournalEntry,
  listTradeJournalEntries,
} from "./trade-journal-store";

describe("trade journal store", () => {
  it("inserts an open row and closes the latest matching coin/side", async () => {
    const wallet = `0x${"ab".repeat(20)}`;
    const saved = await insertTradeJournalEntry({
      walletAddress: wallet,
      pair: "BTC/USDT",
      coin: "BTC",
      side: "long",
      entryPrice: 50_000,
      size: 0.01,
      stopLoss: 49_000,
      takeProfit: 53_000,
      leverage: 10,
      notes: "Demo",
    });
    expect(saved.status).toBe("open");
    expect(saved.notes).toBe("Demo");
    const listed = await listTradeJournalEntries(wallet, 10);
    expect(listed.some((r) => r.id === saved.id)).toBe(true);

    const closed = await closeLatestOpenJournalEntry({
      walletAddress: wallet,
      coin: "BTC",
      side: "long",
      exitPrice: 51_250,
      realizedPnl: 12.5,
    });
    expect(closed?.id).toBe(saved.id);
    expect(closed?.status).toBe("closed");
    expect(closed?.exitPrice).toBe(51_250);
    expect(closed?.realizedPnl).toBe(12.5);
  });
});
