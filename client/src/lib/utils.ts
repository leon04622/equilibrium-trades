import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Only strip known chart wrappers. Preserve spot indices, venue prefixes
 * and case-sensitive market names (e.g. kPEPE) when requesting market data. */
export function chartMarketSymbol(value: string): string {
  return value.trim().replace(/^BINANCE:/i, "").replace(/-PERP$/i, "").replace(/^(.+?)-?USD[CT]$/i, "$1");
}

/** BTC, BTC-USDC, and BTCUSDT all match the same perp. */
export function sameMarketCoin(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const key = chartMarketSymbol(a).toUpperCase();
  return !!key && key === chartMarketSymbol(b).toUpperCase();
}
