import { roundSizeToSzDecimals } from "@/lib/hyperliquid-client";

/** 100% leaves a haircut so isolated/cross min-margin and fees do not reject the order. */
export const FULL_SIZE_HAIRCUT = 0.97;

export function sizeFromTradablePercent(args: {
  tradableUsd: number;
  price: number;
  pct: number;
  leverage: number;
  szDecimals: number;
}): number {
  const { tradableUsd, price, pct, leverage, szDecimals } = args;
  if (!(price > 0) || !(tradableUsd >= 0.5) || !(pct > 0) || !(leverage > 0)) return 0;
  const haircut = pct >= 100 ? FULL_SIZE_HAIRCUT : 1;
  const maxQty = (tradableUsd * leverage * haircut) / price;
  return roundSizeToSzDecimals((maxQty * pct) / 100, szDecimals);
}
