import {
  applyDemoStops,
  closeDemoPosition,
  DEMO_MODE_KEY,
  DEMO_STORAGE_KEY,
  emptyDemoAccount,
  openDemoPosition,
  updateDemoTpsl,
  type DemoAccount,
  type DemoPosition,
  type DemoSide,
} from "@shared/demo-trading";

export const DEMO_CHANGED_EVENT = "eq-demo-changed";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function emitDemoChanged(): void {
  try {
    window.dispatchEvent(new Event(DEMO_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
}

export function isDemoMode(): boolean {
  try {
    return localStorage.getItem(DEMO_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDemoMode(on: boolean): void {
  try {
    localStorage.setItem(DEMO_MODE_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  emitDemoChanged();
}

/** Older demo saves could stack two BTC rows; Hyperliquid only nets one position per coin. */
function coalesceOnePositionPerCoin(account: DemoAccount): DemoAccount {
  const groups = new Map<string, DemoPosition[]>();
  for (const p of account.positions) {
    const key = p.coin.trim().toUpperCase();
    const list = groups.get(key) ?? [];
    list.push(p);
    groups.set(key, list);
  }
  if ([...groups.values()].every((g) => g.length <= 1)) return account;
  let cash = 1_000_000;
  let positions: DemoPosition[] = [];
  const closed = account.closed;
  for (const list of groups.values()) {
    const [first, ...rest] = list;
    if (!first) continue;
    let acc: DemoAccount = { cash, positions: [first], closed: [] };
    for (const extra of rest) {
      const next = openDemoPosition(acc, {
        coin: extra.coin,
        side: extra.side,
        size: extra.size,
        price: extra.entry,
        leverage: extra.leverage,
        sl: extra.sl,
        tp: extra.tp,
      });
      if (next.ok) acc = next.account;
    }
    positions = positions.concat(acc.positions);
    cash = acc.cash;
  }
  return { cash: account.cash, positions, closed };
}

export function loadDemoAccount(): DemoAccount {
  const acct = readJson<DemoAccount>(DEMO_STORAGE_KEY, emptyDemoAccount());
  if (!acct || typeof acct.cash !== "number" || !Array.isArray(acct.positions)) {
    return emptyDemoAccount();
  }
  return coalesceOnePositionPerCoin({
    cash: acct.cash,
    positions: acct.positions ?? [],
    closed: acct.closed ?? [],
  });
}

export function saveDemoAccount(account: DemoAccount): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(account));
  } catch {
    /* ignore */
  }
  emitDemoChanged();
}

export function resetDemoAccount(): DemoAccount {
  const next = emptyDemoAccount();
  saveDemoAccount(next);
  return next;
}

export function placeDemoTrade(input: {
  coin: string;
  side: DemoSide;
  size: number;
  price: number;
  leverage: number;
  sl?: number | null;
  tp?: number | null;
}): ReturnType<typeof openDemoPosition> {
  const result = openDemoPosition(loadDemoAccount(), input);
  if (result.ok) saveDemoAccount(result.account);
  return result;
}

export function flattenDemoTrade(
  id: string,
  mark: number,
  size?: number,
): ReturnType<typeof closeDemoPosition> {
  const account = loadDemoAccount();
  const pos = account.positions.find((p) => p.id === id);
  if (!pos) return { ok: false, error: "Demo position not found." };
  const closeSize =
    size != null && Number.isFinite(size) && size > 0 ? Math.min(size, pos.size) : pos.size;
  if (closeSize + 1e-12 < pos.size) {
    const reduced = openDemoPosition(account, {
      coin: pos.coin,
      side: pos.side === "long" ? "short" : "long",
      size: closeSize,
      price: mark > 0 ? mark : pos.entry,
      leverage: pos.leverage,
    });
    if (!reduced.ok) return reduced;
    saveDemoAccount(reduced.account);
    const pnl =
      reduced.account.closed[0] && reduced.account.closed[0].id.startsWith(pos.id)
        ? reduced.account.closed[0].pnl
        : 0;
    return { ok: true, account: reduced.account, pnl };
  }
  const result = closeDemoPosition(account, id, mark);
  if (result.ok) saveDemoAccount(result.account);
  return result;
}

export function setDemoTpsl(
  positionId: string,
  patch: { sl?: number | null; tp?: number | null },
): ReturnType<typeof updateDemoTpsl> {
  const result = updateDemoTpsl(loadDemoAccount(), positionId, patch);
  if (result.ok) saveDemoAccount(result.account);
  return result;
}

export function runDemoStops(marks: Record<string, number>): DemoAccount {
  const next = applyDemoStops(loadDemoAccount(), marks);
  saveDemoAccount(next);
  return next;
}
