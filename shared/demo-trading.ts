import { HL_BUILDER_FEE, HL_TAKER_FEE } from "./pretrade-risk";

export const DEMO_START_CASH = 10_000;
export const DEMO_STORAGE_KEY = "eq_demo_account_v1";
export const DEMO_MODE_KEY = "eq_demo_mode";

export type DemoSide = "long" | "short";

export type DemoPosition = {
  id: string;
  coin: string;
  side: DemoSide;
  size: number;
  entry: number;
  leverage: number;
  sl?: number | null;
  tp?: number | null;
  openedAt: string;
  margin: number;
};

export type DemoClosedTrade = DemoPosition & {
  exit: number;
  pnl: number;
  closedAt: string;
};

export type DemoAccount = {
  cash: number;
  positions: DemoPosition[];
  closed: DemoClosedTrade[];
};

export function emptyDemoAccount(): DemoAccount {
  return { cash: DEMO_START_CASH, positions: [], closed: [] };
}

export function demoFee(notional: number): number {
  return Math.max(0, notional) * (HL_TAKER_FEE + HL_BUILDER_FEE);
}

export function unrealizedPnl(pos: DemoPosition, mark: number): number {
  if (!(mark > 0)) return 0;
  return pos.side === "long" ? pos.size * (mark - pos.entry) : pos.size * (pos.entry - mark);
}

export function demoEquity(account: DemoAccount, marks: Record<string, number>): number {
  let eq = account.cash;
  for (const p of account.positions) {
    eq += unrealizedPnl(p, marks[p.coin] ?? p.entry);
  }
  return eq;
}

export function openDemoPosition(
  account: DemoAccount,
  input: {
    coin: string;
    side: DemoSide;
    size: number;
    price: number;
    leverage: number;
    sl?: number | null;
    tp?: number | null;
    now?: string;
  },
): { ok: true; account: DemoAccount; position: DemoPosition } | { ok: false; error: string } {
  const size = input.size;
  const price = input.price;
  const lev = Math.max(1, input.leverage || 1);
  if (!(size > 0) || !(price > 0)) return { ok: false, error: "Enter a size and wait for a live price." };
  const notional = size * price;
  const margin = notional / lev;
  const fee = demoFee(notional);
  const need = margin + fee;
  if (account.cash + 1e-9 < need) {
    return {
      ok: false,
      error: `Demo account has $${account.cash.toFixed(2)} free. This trade needs $${need.toFixed(2)} margin + fees.`,
    };
  }
  const position: DemoPosition = {
    id: `demo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    coin: input.coin,
    side: input.side,
    size,
    entry: price,
    leverage: lev,
    sl: input.sl ?? null,
    tp: input.tp ?? null,
    openedAt: input.now ?? new Date().toISOString(),
    margin,
  };
  return {
    ok: true,
    position,
    account: {
      cash: account.cash - need,
      positions: [...account.positions, position],
      closed: account.closed,
    },
  };
}

export function updateDemoTpsl(
  account: DemoAccount,
  positionId: string,
  patch: { sl?: number | null; tp?: number | null },
): { ok: true; account: DemoAccount } | { ok: false; error: string } {
  const pos = account.positions.find((p) => p.id === positionId);
  if (!pos) return { ok: false, error: "Demo position not found." };
  const next: DemoPosition = {
    ...pos,
    sl: patch.sl !== undefined ? patch.sl : pos.sl,
    tp: patch.tp !== undefined ? patch.tp : pos.tp,
  };
  return {
    ok: true,
    account: {
      ...account,
      positions: account.positions.map((p) => (p.id === positionId ? next : p)),
    },
  };
}

/** Close a demo position when mark crosses its SL or TP. SL wins if both hit in one tick. */
export function applyDemoStops(
  account: DemoAccount,
  marks: Record<string, number>,
  now = new Date().toISOString(),
): DemoAccount {
  let acc = account;
  for (const p of account.positions) {
    const live = acc.positions.find((x) => x.id === p.id);
    if (!live) continue;
    const mark = marks[live.coin] ?? 0;
    if (!(mark > 0)) continue;
    let fill: number | null = null;
    if (live.side === "long") {
      if (live.sl != null && live.sl > 0 && mark <= live.sl) fill = live.sl;
      else if (live.tp != null && live.tp > 0 && mark >= live.tp) fill = live.tp;
    } else {
      if (live.sl != null && live.sl > 0 && mark >= live.sl) fill = live.sl;
      else if (live.tp != null && live.tp > 0 && mark <= live.tp) fill = live.tp;
    }
    if (fill == null) continue;
    const closed = closeDemoPosition(acc, live.id, fill, now);
    if (closed.ok) acc = closed.account;
  }
  return acc;
}

export function closeDemoPosition(
  account: DemoAccount,
  positionId: string,
  mark: number,
  now = new Date().toISOString(),
): { ok: true; account: DemoAccount; pnl: number } | { ok: false; error: string } {
  const pos = account.positions.find((p) => p.id === positionId);
  if (!pos) return { ok: false, error: "Demo position not found." };
  const px = mark > 0 ? mark : pos.entry;
  const pnl = unrealizedPnl(pos, px) - demoFee(pos.size * px);
  return {
    ok: true,
    pnl,
    account: {
      cash: account.cash + pos.margin + pnl,
      positions: account.positions.filter((p) => p.id !== positionId),
      closed: [
        { ...pos, exit: px, pnl, closedAt: now },
        ...account.closed,
      ].slice(0, 80),
    },
  };
}
