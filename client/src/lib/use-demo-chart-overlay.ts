import { useEffect, useMemo, useState } from "react";
import { sameMarketCoin } from "@/lib/utils";
import { unrealizedPnl, type DemoAccount, type DemoPosition } from "@shared/demo-trading";
import type { HLOpenOrder, Position } from "@/lib/trading-context";
import {
  DEMO_CHANGED_EVENT,
  isDemoMode,
  loadDemoAccount,
} from "@/lib/demo-trading-store";

function oidFrom(seed: string, salt: number): number {
  let h = salt;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(h) || 1;
}

export function demoToPosition(raw: DemoPosition, mark: number): Position {
  const px = mark > 0 ? mark : raw.entry;
  const pnl = unrealizedPnl(raw, px);
  return {
    id: raw.id,
    coin: raw.coin,
    side: raw.side,
    size: raw.size,
    entryPrice: raw.entry,
    markPrice: px,
    leverage: raw.leverage,
    margin: raw.margin,
    unrealizedPnl: pnl,
    unrealizedPnlPercent: raw.margin > 0 ? (pnl / raw.margin) * 100 : 0,
    liquidationPrice: 0,
    openedAt: new Date(raw.openedAt),
    isDemo: true,
  };
}

export function demoToOrders(raw: DemoPosition): HLOpenOrder[] {
  const orders: HLOpenOrder[] = [];
  if (raw.tp != null && raw.tp > 0) {
    orders.push({
      coin: raw.coin,
      oid: oidFrom(raw.id, 2),
      side: raw.side === "long" ? "A" : "B",
      sz: String(raw.size),
      limitPx: String(raw.tp),
      timestamp: Date.now(),
      origSz: String(raw.size),
      orderType: "take_profit",
      triggerPx: String(raw.tp),
      isTrigger: true,
      reduceOnly: true,
      hlTpsl: "tp",
    });
  }
  if (raw.sl != null && raw.sl > 0) {
    orders.push({
      coin: raw.coin,
      oid: oidFrom(raw.id, 3),
      side: raw.side === "long" ? "A" : "B",
      sz: String(raw.size),
      limitPx: String(raw.sl),
      timestamp: Date.now(),
      origSz: String(raw.size),
      orderType: "stop_loss",
      triggerPx: String(raw.sl),
      isTrigger: true,
      reduceOnly: true,
      hlTpsl: "sl",
    });
  }
  return orders;
}

export function mapDemoAccount(acct: DemoAccount, marks: Record<string, number>): {
  demoPositions: Position[];
  demoOrders: HLOpenOrder[];
} {
  const demoPositions = acct.positions.filter((p) => p.size > 0).map((p) => demoToPosition(p, marks[p.coin] ?? p.entry));
  const demoOrders = acct.positions.flatMap(demoToOrders);
  return { demoPositions, demoOrders };
}

export function useDemoAccountState(marks: Record<string, number> = {}) {
  const [rev, setRev] = useState(0);

  useEffect(() => {
    const bump = () => setRev((n) => n + 1);
    window.addEventListener(DEMO_CHANGED_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(DEMO_CHANGED_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);

  return useMemo(() => {
    const demoOn = isDemoMode();
    const acct = loadDemoAccount();
    const mapped = mapDemoAccount(acct, marks);
    return { demoOn, acct, rev, ...mapped };
  }, [marks, rev]);
}

export function useDemoChartOverlay(coin: string, mark: number) {
  const { demoOn, demoPositions, demoOrders } = useDemoAccountState(
    mark > 0 ? { [coin]: mark } : {},
  );
  const demoPosition = demoOn
    ? demoPositions.find((p) => sameMarketCoin(p.coin, coin) && p.size > 0)
    : undefined;
  const coinOrders = demoPosition ? demoOrders.filter((o) => sameMarketCoin(o.coin, coin)) : [];
  return { demoOn, demoPosition, demoOrders: coinOrders };
}
