/**
 * Binance USDT klines for strategy MAs (Crypto Lifer-style 21/200 on USDT pairs).
 * Hyperliquid perps are USDC — these candles are the USDT reference, not execution prices.
 */

import type { HyperliquidCandle } from "./hyperliquid";

const BINANCE_KLINES = "https://api.binance.com/api/v3/klines";
const usdtCache = new Map<string, { at: number; data: HyperliquidCandle[] }>();
const USDT_CACHE_MS = 20_000;

const HL_TO_BINANCE_INTERVAL: Record<string, string> = {
  "1m": "1m",
  "3m": "3m",
  "5m": "5m",
  "15m": "15m",
  "30m": "30m",
  "1h": "1h",
  "2h": "2h",
  "4h": "4h",
  "1d": "1d",
};

export function binanceUsdtSymbol(coin: string): string | null {
  const base = coin.trim().toUpperCase().replace(/^@/, "").split(":")[0];
  if (!base || !/^[A-Z0-9]{2,15}$/.test(base)) return null;
  if (base.startsWith("U") && base.length > 10) return null;
  return `${base}USDT`;
}

export async function getBinanceUsdtCandles(
  coin: string,
  interval: string,
  limit = 1000,
): Promise<HyperliquidCandle[]> {
  const symbol = binanceUsdtSymbol(coin);
  const bInterval = HL_TO_BINANCE_INTERVAL[interval];
  if (!symbol || !bInterval) return [];

  const cap = Math.min(Math.max(limit, 50), 1500);
  const cacheKey = `${symbol}:${bInterval}:${cap}`;
  const cached = usdtCache.get(cacheKey);
  if (cached && Date.now() - cached.at < USDT_CACHE_MS) return cached.data;

  const out: HyperliquidCandle[] = [];
  let remaining = cap;
  let endTime: number | undefined;

  while (remaining > 0) {
    const batch = Math.min(remaining, 1000);
    const params = new URLSearchParams({
      symbol,
      interval: bInterval,
      limit: String(batch),
    });
    if (endTime != null) params.set("endTime", String(endTime));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let json: unknown;
    try {
      const res = await fetch(`${BINANCE_KLINES}?${params.toString()}`, {
        signal: controller.signal,
      });
      if (!res.ok) return out;
      json = await res.json();
    } catch {
      return out;
    } finally {
      clearTimeout(timer);
    }

    if (!Array.isArray(json) || json.length === 0) break;
    const rows = json as unknown[];
    const chunk: HyperliquidCandle[] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const t = Number(row[0]);
      if (!Number.isFinite(t)) continue;
      chunk.push({
        t,
        o: String(row[1]),
        h: String(row[2]),
        l: String(row[3]),
        c: String(row[4]),
        v: String(row[5]),
      });
    }
    if (chunk.length === 0) break;
    out.unshift(...chunk);
    remaining -= chunk.length;
    const firstT = chunk[0]!.t;
    endTime = firstT - 1;
    if (chunk.length < batch) break;
  }

  out.sort((a, b) => a.t - b.t);
  const seen = new Set<number>();
  const uniq: HyperliquidCandle[] = [];
  for (const c of out) {
    if (seen.has(c.t)) continue;
    seen.add(c.t);
    uniq.push(c);
  }
  const result = uniq.slice(-cap);
  usdtCache.set(cacheKey, { at: Date.now(), data: result });
  return result;
}
