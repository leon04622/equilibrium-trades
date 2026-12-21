import type { HeatmapCell, HeatmapGridMeta, HeatmapTrade } from "@shared/heatmap-grid";

/** Layout pads — heatmap center, volume bars under heat, price axis + SVP on the right. */
export const BOOKMAP_PAD = {
  left: 6,
  top: 4,
  bottom: 48,
  volumeBars: 26,
  cob: 72,
  priceAxis: 58,
  svp: 56,
} as const;

/** Right edge of the liquidity heat (before COB / price / SVP). */
export function plotRightEdge(width: number): number {
  return width - BOOKMAP_PAD.priceAxis - BOOKMAP_PAD.svp - BOOKMAP_PAD.cob;
}

export function priceToY(
  price: number,
  meta: HeatmapGridMeta,
  height: number,
): number {
  const plotH =
    height - BOOKMAP_PAD.top - BOOKMAP_PAD.bottom;
  const span = meta.maxPrice - meta.minPrice;
  const ratio = span > 0 ? (price - meta.minPrice) / span : 0.5;
  return BOOKMAP_PAD.top + plotH * (1 - Math.max(0, Math.min(1, ratio)));
}

export function yToPrice(
  y: number,
  meta: HeatmapGridMeta,
  height: number,
): number {
  const plotH = height - BOOKMAP_PAD.top - BOOKMAP_PAD.bottom;
  const t = plotH > 0 ? (y - BOOKMAP_PAD.top) / plotH : 0.5;
  const ratio = 1 - Math.max(0, Math.min(1, t));
  return meta.minPrice + ratio * (meta.maxPrice - meta.minPrice);
}

/** Price labels + COB + SVP — Bookmap zooms by dragging this strip. */
export function isPriceScaleX(x: number, width: number): boolean {
  return x >= plotRightEdge(width) - 4;
}

export function timeToX(
  time: number,
  minTime: number,
  maxTime: number,
  width: number,
): number {
  const plotW = plotRightEdge(width) - BOOKMAP_PAD.left;
  if (maxTime <= minTime) return BOOKMAP_PAD.left + plotW;
  const ratio = (time - minTime) / (maxTime - minTime);
  return BOOKMAP_PAD.left + ratio * plotW;
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

/**
 * Bookmap heat: opaque horizontal liquidity bands.
 * Dark navy (empty) → deep blue → cyan/ice → yellow → orange → red (heavy rest).
 */
export function bookmapHeatColor(intensity: number): string {
  const t = Math.min(1, Math.pow(Math.max(0, intensity), 0.42));
  if (t < 0.02) return "rgb(11, 18, 28)";

  let r: number;
  let g: number;
  let b: number;
  if (t < 0.16) {
    const u = t / 0.16;
    r = lerp(12, 18, u);
    g = lerp(32, 78, u);
    b = lerp(58, 130, u);
  } else if (t < 0.34) {
    const u = (t - 0.16) / 0.18;
    r = lerp(18, 40, u);
    g = lerp(78, 190, u);
    b = lerp(130, 230, u);
  } else if (t < 0.5) {
    const u = (t - 0.34) / 0.16;
    r = lerp(40, 210, u);
    g = lerp(190, 245, u);
    b = lerp(230, 250, u);
  } else if (t < 0.7) {
    const u = (t - 0.5) / 0.2;
    r = lerp(210, 250, u);
    g = lerp(245, 196, u);
    b = lerp(250, 32, u);
  } else if (t < 0.86) {
    const u = (t - 0.7) / 0.16;
    r = lerp(250, 236, u);
    g = lerp(196, 92, u);
    b = lerp(32, 18, u);
  } else {
    const u = (t - 0.86) / 0.14;
    r = lerp(236, 196, u);
    g = lerp(92, 28, u);
    b = lerp(18, 22, u);
  }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export type VolumeProfile = {
  buy: number[];
  sell: number[];
};

/** Session volume at price (SVP) from executed trades in the visible window. */
export function buildSessionVolumeProfile(
  trades: HeatmapTrade[],
  meta: HeatmapGridMeta,
  minTime: number,
  maxTime: number,
): VolumeProfile {
  const bins = meta.priceBins;
  const buy = new Array(bins).fill(0);
  const sell = new Array(bins).fill(0);

  for (const t of trades) {
    if (t.timestamp < minTime || t.timestamp > maxTime) continue;
    if (t.price < meta.minPrice || t.price > meta.maxPrice) continue;
    const idx = Math.min(
      bins - 1,
      Math.max(0, Math.floor((t.price - meta.minPrice) / meta.binSize)),
    );
    if (t.side === "bid") buy[idx] += t.size;
    else sell[idx] += t.size;
  }

  return { buy, sell };
}

export function maxHeatmapVolume(columns: HeatmapCell[][]): number {
  let max = 0;
  for (const col of columns) {
    for (const cell of col) {
      max = Math.max(max, cell.totalVolume ?? cell.bidVolume + cell.askVolume);
    }
  }
  return max;
}
