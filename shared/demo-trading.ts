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

export type DemoFillAction = "opened" | "added" | "reduced" | "closed" | "flipped";

export type DemoFillResult =
  | { ok: true; account: DemoAccount; position: DemoPosition | null; action: DemoFillAction }
  | { ok: false; error: string };

function sameDemoCoin(a: string, b: string): boolean {
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

export function demoPositionOnCoin(account: DemoAccount, coin: string): DemoPosition | undefined {
  return account.positions.find((p) => sameDemoCoin(p.coin, coin));
}

function optionalLevel(v: number | null | undefined): number | null | undefined {
  return v != null && Number.isFinite(v) && v > 0 ? v : undefined;
}

function replacePosition(account: DemoAccount, next: DemoPosition): DemoAccount {
  return {
    ...account,
    positions: account.positions.map((p) => (p.id === next.id ? next : p)),
  };
}

/** Hyperliquid-style: one net position per coin. Same side adds; opposite reduces, closes, or flips. */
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
): DemoFillResult {
  const size = input.size;
  const price = input.price;
  const lev = Math.max(1, input.leverage || 1);
  if (!(size > 0) || !(price > 0)) return { ok: false, error: "Enter a size and wait for a live price." };
  const existing = demoPositionOnCoin(account, input.coin);
  if (existing) {
    if (existing.side === input.side) {
      return addToDemoPosition(account, existing, { ...input, size, price, leverage: lev });
    }
    return reduceOrFlipDemoPosition(account, existing, { ...input, size, price, leverage: lev });
  }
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
    sl: optionalLevel(input.sl) ?? null,
    tp: optionalLevel(input.tp) ?? null,
    openedAt: input.now ?? new Date().toISOString(),
    margin,
  };
  return {
    ok: true,
    action: "opened",
    position,
    account: {
      cash: account.cash - need,
      positions: [...account.positions, position],
      closed: account.closed,
    },
  };
}

function addToDemoPosition(
  account: DemoAccount,
  existing: DemoPosition,
  input: {
    coin: string;
    side: DemoSide;
    size: number;
    price: number;
    leverage: number;
    sl?: number | null;
    tp?: number | null;
  },
): DemoFillResult {
  const newSize = existing.size + input.size;
  const newEntry = (existing.entry * existing.size + input.price * input.size) / newSize;
  const lev = Math.max(1, input.leverage || existing.leverage);
  const newMargin = (newSize * newEntry) / lev;
  const fee = demoFee(input.size * input.price);
  const cashAfter = account.cash + existing.margin - newMargin - fee;
  if (cashAfter + 1e-9 < 0) {
    return {
      ok: false,
      error: `Demo account has $${account.cash.toFixed(2)} free. Adding to ${existing.coin} needs extra margin + fees.`,
    };
  }
  const position: DemoPosition = {
    ...existing,
    size: newSize,
    entry: newEntry,
    leverage: lev,
    margin: newMargin,
    sl: optionalLevel(input.sl) ?? existing.sl ?? null,
    tp: optionalLevel(input.tp) ?? existing.tp ?? null,
  };
  return {
    ok: true,
    action: "added",
    position,
    account: { ...replacePosition(account, position), cash: cashAfter },
  };
}

function reduceOrFlipDemoPosition(
  account: DemoAccount,
  existing: DemoPosition,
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
): DemoFillResult {
  if (input.size + 1e-12 >= existing.size) {
    const leftover = input.size - existing.size;
    const closed = closeDemoPosition(account, existing.id, input.price, input.now);
    if (!closed.ok) return { ok: false, error: closed.error };
    if (leftover <= 1e-12) {
      return { ok: true, action: "closed", position: null, account: closed.account };
    }
    const opened = openDemoPosition(closed.account, {
      ...input,
      size: leftover,
    });
    if (!opened.ok) return opened;
    return { ok: true, action: "flipped", position: opened.position, account: opened.account };
  }

  const closeSize = input.size;
  const pnl =
    existing.side === "long"
      ? closeSize * (input.price - existing.entry)
      : closeSize * (existing.entry - input.price);
  const fee = demoFee(closeSize * input.price);
  const released = existing.margin * (closeSize / existing.size);
  const remainSize = existing.size - closeSize;
  const remainMargin = existing.margin - released;
  const now = input.now ?? new Date().toISOString();
  const closedRow: DemoClosedTrade = {
    ...existing,
    id: `${existing.id}_partial_${now}`,
    size: closeSize,
    margin: released,
    exit: input.price,
    pnl: pnl - fee,
    closedAt: now,
  };
  const position: DemoPosition = {
    ...existing,
    size: remainSize,
    margin: remainMargin,
  };
  return {
    ok: true,
    action: "reduced",
    position,
    account: {
      cash: account.cash + released + pnl - fee,
      positions: account.positions.map((p) => (p.id === existing.id ? position : p)),
      closed: [closedRow, ...account.closed].slice(0, 80),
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

/** `size` smaller than the position reduces it (Hyperliquid close slider). Omit to flatten. */
export function closeDemoPosition(
  account: DemoAccount,
  positionId: string,
  mark: number,
  now = new Date().toISOString(),
  size?: number,
): { ok: true; account: DemoAccount; pnl: number } | { ok: false; error: string } {
  const pos = account.positions.find((p) => p.id === positionId);
  if (!pos) return { ok: false, error: "Demo position not found." };
  const px = mark > 0 ? mark : pos.entry;
  const closeSize =
    size != null && Number.isFinite(size) && size > 0 ? Math.min(size, pos.size) : pos.size;
  if (!(closeSize > 0)) return { ok: false, error: "Close size must be greater than 0." };

  if (closeSize + 1e-12 < pos.size) {
    const pnlGross =
      pos.side === "long" ? closeSize * (px - pos.entry) : closeSize * (pos.entry - px);
    const fee = demoFee(closeSize * px);
    const pnl = pnlGross - fee;
    const released = pos.margin * (closeSize / pos.size);
    const remainSize = pos.size - closeSize;
    const remainMargin = pos.margin - released;
    const closedRow: DemoClosedTrade = {
      ...pos,
      id: `${pos.id}_partial_${now}`,
      size: closeSize,
      margin: released,
      exit: px,
      pnl,
      closedAt: now,
    };
    return {
      ok: true,
      pnl,
      account: {
        cash: account.cash + released + pnl,
        positions: account.positions.map((p) =>
          p.id === pos.id ? { ...pos, size: remainSize, margin: remainMargin } : p,
        ),
        closed: [closedRow, ...account.closed].slice(0, 80),
      },
    };
  }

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
