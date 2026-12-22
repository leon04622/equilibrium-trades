import type { DemoAccount, DemoClosedTrade, DemoPosition } from "@shared/demo-trading";

export function demoJournalEvents(
  before: DemoAccount,
  after: DemoAccount,
): { closes: DemoClosedTrade[]; opens: DemoPosition[] } {
  const beforeClosed = new Set(before.closed.map((c) => c.id));
  const closes = after.closed.filter((c) => !beforeClosed.has(c.id));
  const beforePos = new Set(before.positions.map((p) => p.id));
  const opens = after.positions.filter((p) => !beforePos.has(p.id));
  return { closes, opens };
}
