/** Bookmap-style time aggregation: fine heat pixels vs clustered volume dots. */

/** Heat column sample rate — Bookmap pixels are ~sub-second, not 15s–60m. */
export const BOOKMAP_HEAT_MS = 500;
export const BOOKMAP_FINE_MS = BOOKMAP_HEAT_MS;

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

/** ~20 minutes of 500ms heat (fills a ~800px plot at 1–2px/column). */
export const MAX_BOOK_SAMPLES = Math.floor((20 * 60 * 1000) / BOOKMAP_HEAT_MS);
export const MAX_HEAT_COLUMNS = 800;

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

export function downsampleSamples(samples: BookSample[], maxCols = MAX_HEAT_COLUMNS): BookSample[] {
  if (samples.length <= maxCols) return samples;
  const out: BookSample[] = [];
  const step = samples.length / maxCols;
  for (let i = 0; i < maxCols; i++) {
    out.push(samples[Math.min(samples.length - 1, Math.floor(i * step))]);
  }
  out[out.length - 1] = samples[samples.length - 1];
  return out;
}

export function upsertFineSample(samples: BookSample[], snapshot: BookSample): BookSample[] {
  const bucket = alignBucket(snapshot.timestamp, BOOKMAP_HEAT_MS);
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

/**
 * Rolling window so each 500ms sample is ~1px. New heat paints from the right
 * (Bookmap). Stretching a few seconds of data across the plot makes Lego columns.
 */
export const BOOKMAP_VISIBLE_COLUMNS = 240;

export function visibleHeatTimeWindow(
  columnTimes: number[],
  heatMs = BOOKMAP_HEAT_MS,
  visibleColumns = BOOKMAP_VISIBLE_COLUMNS,
): { minTime: number; maxTime: number } {
  const step = heatMs > 0 ? heatMs : BOOKMAP_HEAT_MS;
  const last =
    columnTimes.length > 0 ? columnTimes[columnTimes.length - 1] : Date.now();
  const first = columnTimes.length > 0 ? columnTimes[0] : last;
  const maxTime = last + step;
  const dataMs = Math.max(step, last - first + step);
  const maxMs = Math.max(8, visibleColumns) * step;
  const windowMs = Math.min(maxMs, Math.max(dataMs * 1.15, Math.min(50_000, maxMs)));
  return { minTime: maxTime - windowMs, maxTime };
}

/** @deprecated Use visibleHeatTimeWindow — kept for callers that pass a last timestamp. */
export function visibleTimeWindow(
  lastColumnTime: number,
  intervalMs: number,
  bars = 64,
): { minTime: number; maxTime: number } {
  const step = intervalMs > 0 ? intervalMs : BOOKMAP_HEAT_MS;
  const maxTime = lastColumnTime + step;
  return { minTime: maxTime - Math.max(8, bars) * step, maxTime };
}

export function sampleBestBidAsk(sample: BookSample): { bestBid: number; bestAsk: number } {
  const bestBid = sample.bids.reduce((m, l) => Math.max(m, l.price), 0);
  const bestAsk =
    sample.asks.reduce((m, l) => (m === 0 ? l.price : Math.min(m, l.price)), 0) || 0;
  return { bestBid, bestAsk };
}
