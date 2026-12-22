import type { DemoAccount } from "@shared/demo-trading";
import type { TradeJournalCreateBody } from "@shared/schema";
import { demoJournalEvents } from "@/lib/demo-journal-sync";

export const JOURNAL_CHANGED_EVENT = "eq-journal-changed";

/** Paper-desk journal owner when no wallet is connected (valid 0x so APIs accept it). */
export const GUEST_JOURNAL_WALLET = "0x00000000000000000000000000000000000d0001";

export function journalOwnerId(wallet?: string | null): string {
  const w = wallet?.trim().toLowerCase();
  return w || GUEST_JOURNAL_WALLET;
}

export function emitJournalChanged(): void {
  try {
    window.dispatchEvent(new Event(JOURNAL_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
}

/**
 * Persists an execution to the professional trade journal.
 * Failures are logged; trading is never blocked.
 */
export async function saveTradeToJournal(
  walletAddress: string,
  body: TradeJournalCreateBody,
): Promise<boolean> {
  const w = walletAddress.trim().toLowerCase();
  if (!w) return false;
  try {
    const res = await fetch("/api/trade-journal/entries", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-wallet-address": w,
      },
      body: JSON.stringify({ ...body, walletAddress: w }),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      console.warn("[saveTradeToJournal]", res.status, t);
      return false;
    }
    emitJournalChanged();
    return true;
  } catch (e) {
    console.warn("[saveTradeToJournal]", e);
    return false;
  }
}

export async function closeOpenJournalTrade(input: {
  walletAddress: string;
  coin: string;
  side: "long" | "short";
  exitPrice: number;
  realizedPnl: number;
}): Promise<boolean> {
  const w = input.walletAddress.trim().toLowerCase();
  if (!w) return false;
  try {
    const res = await fetch("/api/trade-journal/close-open", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-wallet-address": w,
      },
      body: JSON.stringify({
        coin: input.coin,
        side: input.side,
        exitPrice: input.exitPrice,
        realizedPnl: input.realizedPnl,
      }),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      console.warn("[closeOpenJournalTrade]", res.status, t);
      return false;
    }
    emitJournalChanged();
    return true;
  } catch (e) {
    console.warn("[closeOpenJournalTrade]", e);
    return false;
  }
}

export async function syncDemoJournal(input: {
  before: DemoAccount;
  after: DemoAccount;
  pairLabel?: string;
  patternStatusAtEntry?: TradeJournalCreateBody["patternStatusAtEntry"];
}): Promise<void> {
  const owner = GUEST_JOURNAL_WALLET;
  const { closes, opens } = demoJournalEvents(input.before, input.after);
  for (const closed of closes) {
    await closeOpenJournalTrade({
      walletAddress: owner,
      coin: closed.coin,
      side: closed.side,
      exitPrice: closed.exit,
      realizedPnl: closed.pnl,
    });
  }
  for (const opened of opens) {
    await saveTradeToJournal(owner, {
      walletAddress: owner,
      pair: input.pairLabel?.trim() || `${opened.coin}/USDT`,
      coin: opened.coin,
      side: opened.side,
      entryPrice: opened.entry,
      size: opened.size,
      stopLoss: opened.sl ?? null,
      takeProfit: opened.tp ?? null,
      leverage: opened.leverage,
      patternStatusAtEntry: input.patternStatusAtEntry ?? null,
      notes: "Demo",
      openedAt: opened.openedAt,
    });
  }
}
