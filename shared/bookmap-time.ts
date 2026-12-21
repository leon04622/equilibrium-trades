/** Bookmap-style time aggregation for heat columns and volume dots. */

export const BOOKMAP_FINE_MS = 15_000;

export const BOOKMAP_INTERVALS = [
  { id: "15s", label: "15s", ms: 15_000 },
  { id: "30s", label: "30s", ms: 30_000 },
  { id: "1m", label: "1m", ms: 60_000 },
  { id: "2m", label: "2m", ms: 120_000 },
  { id: "3m", label: "3m", ms: 180_000 },
  { id: "5m", label: "5m", ms: 300_000 },
  { id: "10m", label: "10m", ms: 600_000 },
  { id: "15m", label: "15m", ms: 900_000 },
  { id: "30m", label: "30m", ms: 1_800_000 },
  { id: "60m", label: "60m", ms: 3_600_000 },
] as const;

export type BookmapIntervalId = (typeof BOOKMAP_INTERVALS)[number]["id"];

export const DEFAULT_BOOKMAP_INTERVAL: BookmapIntervalId = "15s";

/** ~8h of 15s samples — enough to roll up into 60m bars. */
export const MAX_BOOK_SAMPLES = Math.floor((8 * 60 * 60 * 1000) / BOOKMAP_FINE_MS);

export const MAX_BOOKMAP_TRADES = 4000;

export function bookmapIntervalMs(id: string): number {
  return BOOKMAP_INTERVALS.find((x) => x.id === id)?.ms ?? BOOKMAP_FINE_MS;
}

export function parseBookmapIntervalId(raw: string | null | undefined): BookmapIntervalId {
  const hit = BOOKMAP_INTERVALS.find((x) => x.id === raw);
  return hit?.id ?? DEFAULT_BOOKMAP_INTERVAL;
}

export function alignBucket(ts: number, intervalMs: number): number {
  const step = intervalMs > 0 ? intervalMs : BOOKMAP_FINE_MS;
  return Math.floor(ts / step) * step;
}

export type BookSample = {
  timestamp: number;
  bids: { price: number; size: number }[];
  asks: { price: number; size: number }[];
};

export function upsertFineSample(samples: BookSample[], snapshot: BookSample): BookSample[] {
  const bucket = alignBucket(snapshot.timestamp, BOOKMAP_FINE_MS);
  const stored: BookSample = { ...snapshot, timestamp: bucket };
  const last = samples[samples.length - 1];
  if (last && alignBucket(last.timestamp, BOOKMAP_FINE_MS) === bucket) {
    const next = samples.slice();
    next[next.length - 1] = stored;
    return next.length > MAX_BOOK_SAMPLES ? next.slice(-MAX_BOOK_SAMPLES) : next;
  }
  const next = [...samples, stored];
  return next.length > MAX_BOOK_SAMPLES ? next.slice(-MAX_BOOK_SAMPLES) : next;
}

/** Last book in each display interval — Bookmap freezes historical pixels. */
export function coarsenSamples(samples: BookSample[], intervalMs: number): BookSample[] {
  const step = Math.max(BOOKMAP_FINE_MS, intervalMs);
  if (samples.length === 0) return [];
  const out: BookSample[] = [];
  for (const s of samples) {
    const bucket = alignBucket(s.timestamp, step);
    const last = out[out.length - 1];
    if (last && alignBucket(last.timestamp, step) === bucket) {
      out[out.length - 1] = { ...s, timestamp: bucket };
    } else {
      out.push({ ...s, timestamp: bucket });
    }
  }
  return out;
}

export type ClusteredVolumeDot = {
  time: number;
  price: number;
  buySize: number;
  sellSize: number;
  total: number;
};

export type TimedTrade = {
  price: number;
  size: number;
  side: "bid" | "ask";
  timestamp: number;
};

/** Cluster trades by time (Bookmap "By time" volume dots). */
export function clusterTradesByTime(trades: TimedTrade[], intervalMs: number): ClusteredVolumeDot[] {
  const step = intervalMs > 0 ? intervalMs : BOOKMAP_FINE_MS;
  const buckets = new Map<number, ClusteredVolumeDot>();
  for (const t of trades) {
    if (!(t.size > 0) || !(t.price > 0)) continue;
    const key = alignBucket(t.timestamp, step);
    const prev = buckets.get(key);
    const buy = t.side === "bid" ? t.size : 0;
    const sell = t.side === "ask" ? t.size : 0;
    if (!prev) {
      buckets.set(key, {
        time: key + step / 2,
        price: t.price,
        buySize: buy,
        sellSize: sell,
        total: t.size,
      });
      continue;
    }
    const total = prev.total + t.size;
    const vwap = (prev.price * prev.total + t.price * t.size) / total;
    buckets.set(key, {
      time: prev.time,
      price: vwap,
      buySize: prev.buySize + buy,
      sellSize: prev.sellSize + sell,
      total,
    });
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

export type VolumeBar = {
  time: number;
  buy: number;
  sell: number;
};

export function volumeBarsFromDots(dots: ClusteredVolumeDot[]): VolumeBar[] {
  return dots.map((d) => ({ time: d.time, buy: d.buySize, sell: d.sellSize }));
}

/** Pin live columns to the right of a fixed bar-count window (Bookmap time axis). */
export function visibleTimeWindow(
  lastColumnTime: number,
  intervalMs: number,
  bars = 64,
): { minTime: number; maxTime: number } {
  const step = intervalMs > 0 ? intervalMs : BOOKMAP_FINE_MS;
  const maxTime = lastColumnTime + step;
  return { minTime: maxTime - Math.max(8, bars) * step, maxTime };
}

export function sampleBestBidAsk(sample: BookSample): { bestBid: number; bestAsk: number } {
  const bestBid = sample.bids.reduce((m, l) => Math.max(m, l.price), 0);
  const bestAsk =
    sample.asks.reduce((m, l) => (m === 0 ? l.price : Math.min(m, l.price)), 0) || 0;
  return { bestBid, bestAsk };
}
