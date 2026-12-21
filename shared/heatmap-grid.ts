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

/** Enough bins that a ~1–2% mid span paints thin walls, not Lego bricks. */
export const PRICE_BINS = 360;

/** Tiny smear — keep dark gaps between ticks so walls stay thin. */
export const HEAT_KERNEL_SIGMA = 0.42;

export type StickyPriceWindow = {
  minPrice: number;
  maxPrice: number;
};

/**
 * Bookmap price axis is centered on last/mid with a percent zoom.
 * Fitting only nearby L2 rungs parks mid at the bottom and fatten every tick.
 */
export function bookFittedWindow(
  snapshot: OrderBookSnapshot | null | undefined,
  midPrice: number,
  rangePct: number,
): StickyPriceWindow {
  const spanFrac = Math.max(0.0008, Math.min(0.03, rangePct));
  let zoomSpan = Math.abs(midPrice) * spanFrac;
  const bids = (snapshot?.bids ?? []).filter((l) => l.price > 0).slice(0, 50);
  const asks = (snapshot?.asks ?? []).filter((l) => l.price > 0).slice(0, 50);
  if (bids.length && asks.length) {
    const bidSpan = midPrice - bids[bids.length - 1].price;
    const askSpan = asks[asks.length - 1].price - midPrice;
    const fit = Math.max(bidSpan, askSpan, Math.abs(midPrice) * 0.0006) * 1.12;
    if (spanFrac <= 0.0038) zoomSpan = Math.max(zoomSpan, fit);
    else zoomSpan = Math.max(zoomSpan, fit * 0.35);
  }
  return { minPrice: midPrice - zoomSpan, maxPrice: midPrice + zoomSpan };
}

function addKernel(bins: number[], idx: number, size: number, sigma = HEAT_KERNEL_SIGMA): void {
  if (!(size > 0) || bins.length === 0) return;
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const inv = 1 / (sigma * sigma);
  for (let i = idx - radius; i <= idx + radius; i++) {
    if (i < 0 || i >= bins.length) continue;
    const d = i - idx;
    bins[i] += size * Math.exp(-0.5 * d * d * inv);
  }
}

export function clampPriceWindow(
  window: StickyPriceWindow,
  midPrice: number,
): StickyPriceWindow {
  let { minPrice, maxPrice } = window;
  if (!(maxPrice > minPrice)) {
    const pad = Math.max(Math.abs(midPrice) * 0.002, 1e-8);
    return { minPrice: midPrice - pad, maxPrice: midPrice + pad };
  }
  const minSpan = Math.max(Math.abs(midPrice) * 0.00025, 1e-8);
  const maxSpan = Math.max(Math.abs(midPrice) * 0.25, minSpan * 4);
  let span = maxPrice - minPrice;
  const mid = (minPrice + maxPrice) / 2;
  if (span < minSpan) {
    minPrice = mid - minSpan / 2;
    maxPrice = mid + minSpan / 2;
    span = minSpan;
  } else if (span > maxSpan) {
    minPrice = mid - maxSpan / 2;
    maxPrice = mid + maxSpan / 2;
  }
  return { minPrice, maxPrice };
}

/** Bookmap price-axis zoom: factor < 1 zooms in around the anchor. */
export function zoomPriceWindow(
  window: StickyPriceWindow,
  factor: number,
  anchorPrice: number,
  midPrice = (window.minPrice + window.maxPrice) / 2,
): StickyPriceWindow {
  const span = window.maxPrice - window.minPrice;
  const safeFactor = Math.max(0.12, Math.min(8, factor));
  const nextSpan = span * safeFactor;
  const t =
    span > 0 ? (anchorPrice - window.minPrice) / span : 0.5;
  const minPrice = anchorPrice - nextSpan * t;
  const maxPrice = minPrice + nextSpan;
  return clampPriceWindow({ minPrice, maxPrice }, midPrice);
}

export function panPriceWindow(
  window: StickyPriceWindow,
  deltaPrice: number,
  midPrice = (window.minPrice + window.maxPrice) / 2,
): StickyPriceWindow {
  return clampPriceWindow(
    {
      minPrice: window.minPrice + deltaPrice,
      maxPrice: window.maxPrice + deltaPrice,
    },
    midPrice,
  );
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
  overrideWindow?: StickyPriceWindow | null,
): { heatmap: HeatmapCell[][]; meta: HeatmapGridMeta | null } {
  if (snapshots.length === 0) return { heatmap: [], meta: null };

  const latest = snapshots[snapshots.length - 1];
  const midPrice = midFromSnapshot(latest);
  if (midPrice <= 0) return { heatmap: [], meta: null };

  const window = overrideWindow
    ? clampPriceWindow(overrideWindow, midPrice)
    : stickyPriceWindow(midPrice, rangePct, sticky, latest);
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
  const inv = binSize > 0 ? 1 / binSize : 0;

  for (const snapshot of snapshots) {
    const bidVol = new Array(PRICE_BINS).fill(0);
    const askVol = new Array(PRICE_BINS).fill(0);
    for (const bid of snapshot.bids) {
      const idx = Math.floor((bid.price - minPrice) * inv);
      if (idx >= 0 && idx < PRICE_BINS) addKernel(bidVol, idx, bid.size);
    }
    for (const ask of snapshot.asks) {
      const idx = Math.floor((ask.price - minPrice) * inv);
      if (idx >= 0 && idx < PRICE_BINS) addKernel(askVol, idx, ask.size);
    }
    const column: HeatmapCell[] = [];
    for (let bin = 0; bin < PRICE_BINS; bin++) {
      column.push({
        priceLevel: minPrice + (bin + 0.5) * binSize,
        time: snapshot.timestamp,
        bidVolume: bidVol[bin],
        askVolume: askVol[bin],
        totalVolume: bidVol[bin] + askVol[bin],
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
