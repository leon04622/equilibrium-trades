export type OrderBookSnapshot = {
  timestamp: number;
  bids: { price: number; size: number }[];
  asks: { price: number; size: number }[];
};

export type HeatmapCell = {
  priceLevel: number;
  time: number;
  bidVolume: number;
  askVolume: number;
  totalVolume: number;
};

export type HeatmapGridMeta = {
  midPrice: number;
  minPrice: number;
  maxPrice: number;
  binSize: number;
  priceBins: number;
};

export type HeatmapTrade = {
  price: number;
  size: number;
  side: "bid" | "ask";
  timestamp: number;
};

export const PRICE_BINS = 80;

export type StickyPriceWindow = {
  minPrice: number;
  maxPrice: number;
};

/** Visible book min/max plus a little pad — Bookmap zooms to depth, not a % of mid. */
export function bookFittedWindow(
  snapshot: OrderBookSnapshot,
  midPrice: number,
  rangePct: number,
): StickyPriceWindow {
  const prices = [
    ...snapshot.bids.map((l) => l.price),
    ...snapshot.asks.map((l) => l.price),
  ].filter((p) => p > 0);
  let min = prices.length ? Math.min(...prices) : midPrice * 0.997;
  let max = prices.length ? Math.max(...prices) : midPrice * 1.003;
  if (!(max > min)) {
    min = midPrice * 0.997;
    max = midPrice * 1.003;
  }
  const span = max - min;
  const pad = span * (0.04 + Math.max(0.003, Math.min(0.05, rangePct)) * 6);
  return { minPrice: min - pad, maxPrice: max + pad };
}

/** Keep the Y axis still like Bookmap until mid walks near the edge or zoom changes. */
export function stickyPriceWindow(
  midPrice: number,
  rangePct: number,
  prev: StickyPriceWindow | null,
  snapshot?: OrderBookSnapshot | null,
): StickyPriceWindow {
  const desired = snapshot
    ? bookFittedWindow(snapshot, midPrice, rangePct)
    : (() => {
        const clampedRange = Math.max(0.003, Math.min(0.05, rangePct));
        return {
          minPrice: midPrice * (1 - clampedRange),
          maxPrice: midPrice * (1 + clampedRange),
        };
      })();
  if (!prev) return desired;

  const prevSpan = prev.maxPrice - prev.minPrice;
  const desiredSpan = desired.maxPrice - desired.minPrice;
  if (prevSpan <= 0 || Math.abs(prevSpan - desiredSpan) / desiredSpan > 0.28) {
    return desired;
  }

  const innerLow = prev.minPrice + prevSpan * 0.18;
  const innerHigh = prev.maxPrice - prevSpan * 0.18;
  if (midPrice >= innerLow && midPrice <= innerHigh) {
    return prev;
  }

  return desired;
}

export function parseOrderBookLevels(
  levels: unknown,
): OrderBookSnapshot["bids"] {
  if (!Array.isArray(levels)) return [];
  return levels
    .map((l: { px?: string; sz?: string }) => ({
      price: parseFloat(l.px || "0"),
      size: parseFloat(l.sz || "0"),
    }))
    .filter((l) => l.price > 0 && l.size > 0);
}

export function snapshotFromLevels(levels: unknown[][]): OrderBookSnapshot | null {
  if (!levels || levels.length < 2) return null;
  const bids = parseOrderBookLevels(levels[0]);
  const asks = parseOrderBookLevels(levels[1]);
  if (bids.length === 0 && asks.length === 0) return null;
  return { timestamp: Date.now(), bids, asks };
}

function midFromSnapshot(snapshot: OrderBookSnapshot): number {
  const bestBid = snapshot.bids[0]?.price || 0;
  const bestAsk = snapshot.asks[0]?.price || 0;
  if (bestBid > 0 && bestAsk > 0) return (bestBid + bestAsk) / 2;
  return bestBid || bestAsk || 0;
}

/** Fixed price grid with a sticky window so historical heat does not jump. */
export function buildHeatmapFromSnapshots(
  snapshots: OrderBookSnapshot[],
  rangePct: number = 0.012,
  sticky: StickyPriceWindow | null = null,
): { heatmap: HeatmapCell[][]; meta: HeatmapGridMeta | null } {
  if (snapshots.length === 0) return { heatmap: [], meta: null };

  const latest = snapshots[snapshots.length - 1];
  const midPrice = midFromSnapshot(latest);
  if (midPrice <= 0) return { heatmap: [], meta: null };

  const window = stickyPriceWindow(midPrice, rangePct, sticky, latest);
  const minPrice = window.minPrice;
  const maxPrice = window.maxPrice;
  const binSize = (maxPrice - minPrice) / PRICE_BINS;

  const meta: HeatmapGridMeta = {
    midPrice,
    minPrice,
    maxPrice,
    binSize,
    priceBins: PRICE_BINS,
  };

  const heatmap: HeatmapCell[][] = [];

  for (const snapshot of snapshots) {
    const column: HeatmapCell[] = [];

    for (let bin = 0; bin < PRICE_BINS; bin++) {
      const binMin = minPrice + bin * binSize;
      const binMax = binMin + binSize;
      const binMid = (binMin + binMax) / 2;

      let bidVolume = 0;
      let askVolume = 0;

      for (const bid of snapshot.bids) {
        if (bid.price >= binMin && bid.price < binMax) bidVolume += bid.size;
      }
      for (const ask of snapshot.asks) {
        if (ask.price >= binMin && ask.price < binMax) askVolume += ask.size;
      }

      column.push({
        priceLevel: binMid,
        time: snapshot.timestamp,
        bidVolume,
        askVolume,
        totalVolume: bidVolume + askVolume,
      });
    }

    heatmap.push(column);
  }

  return { heatmap, meta };
}

export function detectLargeRestingOrders(
  snapshots: OrderBookSnapshot[],
  threshold = 2.5,
): HeatmapTrade[] {
  if (snapshots.length === 0) return [];

  const recent = snapshots.slice(-30);
  let totalSize = 0;
  let orderCount = 0;
  for (const snapshot of recent) {
    for (const bid of snapshot.bids) {
      totalSize += bid.size;
      orderCount++;
    }
    for (const ask of snapshot.asks) {
      totalSize += ask.size;
      orderCount++;
    }
  }

  const avgSize = orderCount > 0 ? totalSize / orderCount : 0;
  const minSize = avgSize * threshold;
  const out: HeatmapTrade[] = [];

  for (const snapshot of snapshots.slice(-60)) {
    for (const bid of snapshot.bids) {
      if (bid.size >= minSize) {
        out.push({
          price: bid.price,
          size: bid.size,
          side: "bid",
          timestamp: snapshot.timestamp,
        });
      }
    }
    for (const ask of snapshot.asks) {
      if (ask.size >= minSize) {
        out.push({
          price: ask.price,
          size: ask.size,
          side: "ask",
          timestamp: snapshot.timestamp,
        });
      }
    }
  }

  return out.slice(-30);
}
