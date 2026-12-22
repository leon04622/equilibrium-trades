import { describe, expect, it } from "vitest";
import { emptyDemoAccount, openDemoPosition, closeDemoPosition } from "@shared/demo-trading";
import { demoJournalEvents } from "./demo-journal-sync";

describe("demoJournalEvents", () => {
  it("records a new open and a later full close", () => {
    const before = emptyDemoAccount();
    const opened = openDemoPosition(before, {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_000,
      leverage: 10,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const openEvents = demoJournalEvents(before, opened.account);
    expect(openEvents.opens).toHaveLength(1);
    expect(openEvents.closes).toHaveLength(0);
    expect(openEvents.opens[0]?.coin).toBe("BTC");

    const closed = closeDemoPosition(opened.account, opened.position!.id, 51_000);
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    const closeEvents = demoJournalEvents(opened.account, closed.account);
    expect(closeEvents.opens).toHaveLength(0);
    expect(closeEvents.closes).toHaveLength(1);
    expect(closeEvents.closes[0]?.exit).toBe(51_000);
  });

  it("does not open a second journal row when adding to the same demo position", () => {
    const first = openDemoPosition(emptyDemoAccount(), {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_000,
      leverage: 10,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const added = openDemoPosition(first.account, {
      coin: "BTC",
      side: "long",
      size: 0.01,
      price: 50_200,
      leverage: 10,
    });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    const events = demoJournalEvents(first.account, added.account);
    expect(events.opens).toHaveLength(0);
    expect(events.closes).toHaveLength(0);
  });
});
