import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** BTC, BTC-USDC, and BTCUSDT all match the same perp. */
export function sameMarketCoin(a: string | null | undefined, b: string | null | undefined): boolean {
  const n = (s: string) =>
    s
      .trim()
      .replace(/^BINANCE:/i, "")
      .replace(/-USDC$/i, "")
      .replace(/-USDT$/i, "")
      .replace(/USDT$/i, "")
      .replace(/^@/, "")
      .toUpperCase();
  if (!a || !b) return false;
  return n(a) === n(b);
}
