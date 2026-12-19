/**
 * Binance USDT klines for strategy MAs (Crypto Lifer-style 21/200 on USDT pairs).
 * Tries several public hosts — Railway often cannot reach api.binance.com.
 */

import type { HyperliquidCandle } from "./hyperliquid";

const KLINE_HOSTS = [
  "https://data-api.binance.vision/api/v3/klines",
  "https://api.binance.com/api/v3/klines",
  "https://api1.binance.com/api/v3/klines",
  "https://fapi.binance.com/fapi/v1/klines",
];

const usdtCache = new Map<string, { at: number; feed: UsdtCandleFeed }>();
const USDT_OK_CACHE_MS = 20_000;
const USDT_NO_PAIR_CACHE_MS = 5 * 60_000;
const USDT_ERROR_CACHE_MS = 8_000;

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

export type UsdtFeedReason = "ok" | "no_pair" | "unsupported_interval" | "fetch_error";

export type UsdtCandleFeed = {
  candles: HyperliquidCandle[];
  available: boolean;
  symbol: string | null;
  reason: UsdtFeedReason;
  venue?: "spot" | "futures";
};

// One exchangeInfo request per venue, shared by all symbols and timeframes.
// Binance pads klines with zeros, so string length is not its order tick.
const tickCache = new Map<string, { expires: number; ticks: Promise<Map<string, number>> }>();

export async function getBinancePriceTick(feed: UsdtCandleFeed): Promise<number | undefined> {
  const { symbol, venue } = feed;
  if (!symbol || !venue || !feed.available) return undefined;
  let cached = tickCache.get(venue);
  if (!cached || cached.expires <= Date.now()) {
    const url = venue === "futures"
      ? "https://fapi.binance.com/fapi/v1/exchangeInfo"
      : "https://data-api.binance.vision/api/v3/exchangeInfo";
    const ticks = fetch(url, { signal: AbortSignal.timeout(3500) })
      .then(async (res) => {
        if (!res.ok) throw new Error(`exchangeInfo: ${res.status}`);
        const data = await res.json() as {
          symbols: { symbol: string; filters: { filterType: string; tickSize?: string }[] }[];
        };
        const prices = new Map<string, number>();
        for (const market of data.symbols) {
          if (!market.symbol.endsWith("USDT")) continue;
          const tick = Number(market.filters.find((f) => f.filterType === "PRICE_FILTER")?.tickSize);
          if (Number.isFinite(tick) && tick > 0) prices.set(market.symbol, tick);
        }
        return prices;
      })
      .catch(() => {
        // A metadata outage must not block the scan. Retry on a later pass.
        const entry = tickCache.get(venue);
        if (entry) entry.expires = Date.now() + 60_000;
        return new Map<string, number>();
      });
    cached = { expires: Date.now() + 3600_000, ticks };
    tickCache.set(venue, cached);
  }
  return (await cached.ticks).get(symbol);
}

export function binanceUsdtSymbol(coin: string): string | null {
  const raw = coin.trim();
  if (raw.startsWith("@")) return null;
  const base = raw.toUpperCase().split(":")[0];
  if (!base || !/^[A-Z0-9]{2,15}$/.test(base)) return null;
  if (base.startsWith("U") && base.length > 10) return null;
  return `${base}USDT`;
}

function emptyFeed(reason: UsdtFeedReason, symbol: string | null = null): UsdtCandleFeed {
  return { candles: [], available: false, symbol, reason };
}

function cacheTtl(reason: UsdtFeedReason): number {
  if (reason === "ok") return USDT_OK_CACHE_MS;
  if (reason === "no_pair" || reason === "unsupported_interval") return USDT_NO_PAIR_CACHE_MS;
  return USDT_ERROR_CACHE_MS;
}

function parseKlineRows(json: unknown): HyperliquidCandle[] {
  if (!Array.isArray(json)) return [];
  const chunk: HyperliquidCandle[] = [];
  for (const row of json) {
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
  return chunk;
}

async function fetchKlineBatch(
  host: string,
  symbol: string,
  interval: string,
  batch: number,
  endTime: number | undefined,
): Promise<{ kind: "ok"; rows: HyperliquidCandle[] } | { kind: "no_pair" } | { kind: "fail" }> {
  const params = new URLSearchParams({
    symbol,
    interval,
    limit: String(batch),
  });
  if (endTime != null) params.set("endTime", String(endTime));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${host}?${params.toString()}`, { signal: controller.signal });
    if (res.status === 400 || res.status === 404) return { kind: "no_pair" };
    if (!res.ok) return { kind: "fail" };
    const json = await res.json();
    return { kind: "ok", rows: parseKlineRows(json) };
  } catch {
    return { kind: "fail" };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchKlineBatchAnyHost(
  symbol: string,
  interval: string,
  batch: number,
  endTime: number | undefined,
  preferHost: string | null,
): Promise<{ kind: "ok"; rows: HyperliquidCandle[]; host: string } | { kind: "no_pair" } | { kind: "fail" }> {
  const hosts = preferHost
    ? [preferHost, ...KLINE_HOSTS.filter((h) => h !== preferHost)]
    : KLINE_HOSTS;
  let sawNoPair = false;
  for (const host of hosts) {
    const result = await fetchKlineBatch(host, symbol, interval, batch, endTime);
    if (result.kind === "ok") return { kind: "ok", rows: result.rows, host };
    if (result.kind === "no_pair") sawNoPair = true;
  }
  if (sawNoPair) return { kind: "no_pair" };
  return { kind: "fail" };
}

export async function getBinanceUsdtCandleFeed(
  coin: string,
  interval: string,
  limit = 1000,
): Promise<UsdtCandleFeed> {
  if (coin.trim().startsWith("@")) return emptyFeed("no_pair");

  const symbol = binanceUsdtSymbol(coin);
  const bInterval = HL_TO_BINANCE_INTERVAL[interval];
  if (!symbol) return emptyFeed("no_pair");
  if (!bInterval) return emptyFeed("unsupported_interval", symbol);

  const cap = Math.min(Math.max(limit, 50), 1500);
  const cacheKey = `${symbol}:${bInterval}:${cap}`;
  const cached = usdtCache.get(cacheKey);
  if (cached && Date.now() - cached.at < cacheTtl(cached.feed.reason)) return cached.feed;

  const remember = (feed: UsdtCandleFeed) => {
    usdtCache.set(cacheKey, { at: Date.now(), feed });
    return feed;
  };

  const out: HyperliquidCandle[] = [];
  let remaining = cap;
  let endTime: number | undefined;
  let host: string | null = null;
  let venue: UsdtCandleFeed["venue"];

  while (remaining > 0) {
    const batch = Math.min(remaining, 1000);
    const result = await fetchKlineBatchAnyHost(symbol, bInterval, batch, endTime, host);
    if (result.kind === "no_pair") return remember(emptyFeed("no_pair", symbol));
    if (result.kind === "fail") {
      if (out.length > 0) break;
      return remember(emptyFeed("fetch_error", symbol));
    }
    host = result.host;
    venue ??= host.includes("/fapi/") ? "futures" : "spot";
    if (result.rows.length === 0) break;
    out.unshift(...result.rows);
    remaining -= result.rows.length;
    const firstT = result.rows[0]!.t;
    endTime = firstT - 1;
    if (result.rows.length < batch) break;
  }

  out.sort((a, b) => a.t - b.t);
  const seen = new Set<number>();
  const uniq: HyperliquidCandle[] = [];
  for (const c of out) {
    if (seen.has(c.t)) continue;
    seen.add(c.t);
    uniq.push(c);
  }
  const candles = uniq.slice(-cap);
  if (candles.length === 0) return remember(emptyFeed("fetch_error", symbol));
  return remember({ candles, available: true, symbol, reason: "ok", venue });
}

export async function getBinanceUsdtCandles(
  coin: string,
  interval: string,
  limit = 1000,
): Promise<HyperliquidCandle[]> {
  const feed = await getBinanceUsdtCandleFeed(coin, interval, limit);
  return feed.available ? feed.candles : [];
}
