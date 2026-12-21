import { getAllTickers, getOrderBook, getRecentTrades } from "./hyperliquid";
import { binanceUsdtSymbol } from "./binance-usdt-candles";
import {
  buildLiquidityRadar,
  type AggressorTrade,
  type BookLevel,
  type LiquidityRadarPayload,
  type LiquidityWall,
  type SqueezeThesis,
  type VenueFunding,
} from "@shared/liquidity-radar";
import { parseOrderBookLevels } from "@shared/heatmap-grid";

const REFRESH_MS = 3_000;
const STALE_MS = 8_000;
const SCAN_COINS = ["BTC", "ETH", "SOL"];

type CacheEntry = {
  payload: LiquidityRadarPayload;
  walls: LiquidityWall[];
  thesis: SqueezeThesis;
  fetchedAt: number;
};

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<LiquidityRadarPayload>>();

function binanceFuturesSymbol(coin: string): string | null {
  const upper = coin.trim().toUpperCase();
  const thousand = new Set(["KPEPE", "KBONK", "KSHIB", "KFLOKI", "KLUNC", "KNEIRO"]);
  if (thousand.has(upper)) return `1000${upper.slice(1)}USDT`;
  return binanceUsdtSymbol(coin);
}

async function fetchJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2800) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

type CexPack = Partial<VenueFunding> & {
  binance: boolean;
  bybit: boolean;
  okx: boolean;
};

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

async function fetchBinanceVenue(symbol: string): Promise<Partial<VenueFunding>> {
  const [oi, premium, lsr, taker] = await Promise.all([
    fetchJson(`https://fapi.binance.com/fapi/v1/openInterest?symbol=${symbol}`),
    fetchJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol}`),
    fetchJson(
      `https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=5m&limit=1`,
    ),
    fetchJson(
      `https://fapi.binance.com/futures/data/takerlongshortRatio?symbol=${symbol}&period=5m&limit=1`,
    ),
  ]);
  const oiVal = num((oi as { openInterest?: string } | null)?.openInterest);
  const fundVal = num((premium as { lastFundingRate?: string } | null)?.lastFundingRate);
  const lsrVal = num(
    Array.isArray(lsr) ? (lsr[0] as { longShortRatio?: string } | undefined)?.longShortRatio : NaN,
  );
  const takerVal = num(
    Array.isArray(taker) ? (taker[0] as { buySellRatio?: string } | undefined)?.buySellRatio : NaN,
  );
  return {
    binanceOpenInterest: Number.isFinite(oiVal) ? oiVal : null,
    binanceFunding: Number.isFinite(fundVal) ? fundVal : null,
    binanceLongShortRatio: Number.isFinite(lsrVal) ? lsrVal : null,
    binanceTakerBuySellRatio: Number.isFinite(takerVal) ? takerVal : null,
  };
}

async function fetchBybitVenue(symbol: string): Promise<Partial<VenueFunding>> {
  const body = await fetchJson(
    `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${symbol}`,
  );
  const row = (body as { result?: { list?: Record<string, string>[] } } | null)?.result?.list?.[0];
  const oiVal = num(row?.openInterest);
  const fundVal = num(row?.fundingRate);
  return {
    binanceOpenInterest: Number.isFinite(oiVal) ? oiVal : null,
    binanceFunding: Number.isFinite(fundVal) ? fundVal : null,
  };
}

async function fetchOkxVenue(coin: string): Promise<Partial<VenueFunding>> {
  const instId = `${coin.toUpperCase()}-USDT-SWAP`;
  const [fr, oi, lsr] = await Promise.all([
    fetchJson(`https://www.okx.com/api/v5/public/funding-rate?instId=${instId}`),
    fetchJson(`https://www.okx.com/api/v5/public/open-interest?instId=${instId}`),
    fetchJson(
      `https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?instId=${instId}&period=5m`,
    ),
  ]);
  const fundVal = num((fr as { data?: { fundingRate?: string }[] } | null)?.data?.[0]?.fundingRate);
  const oiVal = num((oi as { data?: { oi?: string }[] } | null)?.data?.[0]?.oi);
  const lsrRow = (lsr as { data?: string[][] } | null)?.data?.[0];
  const lsrVal = num(lsrRow?.[1]);
  return {
    binanceOpenInterest: Number.isFinite(oiVal) ? oiVal : null,
    binanceFunding: Number.isFinite(fundVal) ? fundVal : null,
    binanceLongShortRatio: Number.isFinite(lsrVal) ? lsrVal : null,
  };
}

function pickCex(...packs: Partial<VenueFunding>[]): Partial<VenueFunding> {
  const out: Partial<VenueFunding> = {};
  for (const pack of packs) {
    for (const [key, value] of Object.entries(pack) as [keyof VenueFunding, number | null | undefined][]) {
      if (out[key] == null && value != null) out[key] = value;
    }
  }
  return out;
}

function cexHasData(pack: Partial<VenueFunding>): boolean {
  return [
    pack.binanceOpenInterest,
    pack.binanceFunding,
    pack.binanceLongShortRatio,
    pack.binanceTakerBuySellRatio,
  ].some((n) => n != null);
}

async function fetchExternalVenue(coin: string): Promise<CexPack> {
  const symbol = binanceFuturesSymbol(coin);
  if (!symbol) return { binance: false, bybit: false, okx: false };

  const [binance, bybit, okx] = await Promise.all([
    fetchBinanceVenue(symbol),
    fetchBybitVenue(symbol),
    fetchOkxVenue(coin),
  ]);
  return {
    ...pickCex(binance, bybit, okx),
    binance: cexHasData(binance),
    bybit: cexHasData(bybit),
    okx: cexHasData(okx),
  };
}

function mapTrades(raw: unknown): AggressorTrade[] {
  if (!Array.isArray(raw)) return [];
  const out: AggressorTrade[] = [];
  for (const t of raw) {
    const px = parseFloat(String(t?.px ?? t?.price ?? "0"));
    const sz = parseFloat(String(t?.sz ?? t?.size ?? "0"));
    if (px <= 0 || sz <= 0) continue;
    const sideRaw = String(t?.side || "").toUpperCase();
    const side: AggressorTrade["side"] =
      sideRaw === "B" || sideRaw === "BID" || sideRaw === "BUY" ? "bid" : "ask";
    const timestamp = typeof t?.time === "number" ? t.time : Date.now();
    out.push({ price: px, size: sz, side, timestamp });
  }
  return out;
}

export async function refreshLiquidityRadar(coin: string): Promise<LiquidityRadarPayload> {
  const key = coin.toUpperCase();
  const pending = inflight.get(key);
  if (pending) return pending;

  const work = (async () => {
    const [tickers, book, trades, cex] = await Promise.all([
      getAllTickers(),
      getOrderBook(key),
      getRecentTrades(key),
      fetchExternalVenue(key),
    ]);

    const ticker = tickers.find((t) => t.coin === key);
    const bids: BookLevel[] = parseOrderBookLevels(book?.levels?.[0]).map((l) => ({
      ...l,
      side: "bid" as const,
    }));
    const asks: BookLevel[] = parseOrderBookLevels(book?.levels?.[1]).map((l) => ({
      ...l,
      side: "ask" as const,
    }));
    const bestBid = bids[0]?.price ?? 0;
    const bestAsk = asks[0]?.price ?? 0;
    const mid =
      bestBid > 0 && bestAsk > 0
        ? (bestBid + bestAsk) / 2
        : parseFloat(ticker?.midPx || ticker?.markPx || "0");

    const venue: VenueFunding = {
      hyperliquidFunding: ticker ? parseFloat(ticker.funding || "0") : null,
      hyperliquidOpenInterest: ticker ? parseFloat(ticker.openInterest || "0") : null,
      hyperliquidPremium: ticker ? parseFloat(ticker.premium || "0") : null,
      binanceOpenInterest: cex.binanceOpenInterest ?? null,
      binanceFunding: cex.binanceFunding ?? null,
      binanceLongShortRatio: cex.binanceLongShortRatio ?? null,
      binanceTakerBuySellRatio: cex.binanceTakerBuySellRatio ?? null,
    };

    const prev = cache.get(key);
    const report = buildLiquidityRadar({
      mid,
      bids,
      asks,
      previousWalls: prev?.walls,
      previousThesis: prev?.thesis ?? null,
      previousBriefing: prev?.payload.report.briefing ?? null,
      trades: mapTrades(trades),
      venue,
    });

    const payload: LiquidityRadarPayload = {
      coin: key,
      updatedAt: Date.now(),
      sources: {
        hyperliquid: Boolean(book && (bids.length > 0 || asks.length > 0)),
        binance: cex.binance,
        bybit: cex.bybit,
        okx: cex.okx,
      },
      venue,
      report,
    };
    cache.set(key, {
      payload,
      walls: report.walls.filter((w) => w.status !== "pulled"),
      thesis: {
        squeezeCall: report.briefing.squeezeCall,
        heldSince: report.briefing.heldSince,
      },
      fetchedAt: Date.now(),
    });
    return payload;
  })();

  inflight.set(key, work);
  try {
    return await work;
  } finally {
    inflight.delete(key);
  }
}

export async function getLiquidityRadar(coin: string): Promise<LiquidityRadarPayload> {
  const key = coin.toUpperCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.fetchedAt < REFRESH_MS) return hit.payload;
  try {
    return await refreshLiquidityRadar(key);
  } catch (error) {
    if (hit && Date.now() - hit.fetchedAt < STALE_MS) return hit.payload;
    throw error;
  }
}

export async function scanLiquidityRadar(coins = SCAN_COINS): Promise<LiquidityRadarPayload[]> {
  const unique = [...new Set(coins.map((c) => c.toUpperCase()))].slice(0, 8);
  const rows = await Promise.all(unique.map((coin) => getLiquidityRadar(coin).catch(() => null)));
  return rows.filter((row): row is LiquidityRadarPayload => row != null);
}

if (process.env.NODE_ENV !== "test") {
  setInterval(() => {
    const hot = [...cache.keys()].slice(0, 8);
    for (const coin of hot.length > 0 ? hot : SCAN_COINS) {
      void refreshLiquidityRadar(coin).catch(() => undefined);
    }
  }, REFRESH_MS);
}
