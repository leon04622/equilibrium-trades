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

/** Bookmap: empty navy → cyan smoke → yellow walls → red rest. */
export function bookmapHeatRgb(intensity: number): [number, number, number] {
  const t = Math.min(1, Math.pow(Math.max(0, intensity), 0.38));
  if (t < 0.018) return [11, 18, 28];

  let r: number;
  let g: number;
  let b: number;
  if (t < 0.16) {
    const u = t / 0.16;
    r = lerp(12, 18, u);
    g = lerp(32, 90, u);
    b = lerp(58, 150, u);
  } else if (t < 0.34) {
    const u = (t - 0.16) / 0.18;
    r = lerp(18, 36, u);
    g = lerp(90, 200, u);
    b = lerp(150, 236, u);
  } else if (t < 0.5) {
    const u = (t - 0.34) / 0.16;
    r = lerp(36, 220, u);
    g = lerp(200, 248, u);
    b = lerp(236, 250, u);
  } else if (t < 0.7) {
    const u = (t - 0.5) / 0.2;
    r = lerp(220, 250, u);
    g = lerp(248, 196, u);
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
  return [r | 0, g | 0, b | 0];
}

export function bookmapHeatColor(intensity: number): string {
  const [r, g, b] = bookmapHeatRgb(intensity);
  return `rgb(${r},${g},${b})`;
}

export function blur1d(values: number[], sigma = 1.2): number[] {
  if (values.length === 0 || sigma <= 0) return values.slice();
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const kernel: number[] = [];
  let ksum = 0;
  for (let i = -radius; i <= radius; i++) {
    const w = Math.exp(-0.5 * (i / sigma) * (i / sigma));
    kernel.push(w);
    ksum += w;
  }
  const out = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = Math.min(values.length - 1, Math.max(0, i + k));
      acc += values[j] * kernel[k + radius];
    }
    out[i] = acc / ksum;
  }
  return out;
}

export function heatLogScale(columns: HeatmapCell[][]): number {
  let sum = 0;
  let n = 0;
  for (const col of columns) {
    for (const cell of col) {
      const total = cell.totalVolume ?? cell.bidVolume + cell.askVolume;
      if (total > 0) {
        sum += total;
        n++;
      }
    }
  }
  const mean = n > 0 ? sum / n : 1;
  return Math.log1p(mean * 14);
}

export function columnHeatIntensities(
  column: HeatmapCell[],
  logScale: number,
): number[] {
  const raw = column.map((cell) => {
    const total = cell.totalVolume ?? cell.bidVolume + cell.askVolume;
    if (!(total > 0) || !(logScale > 0)) return 0;
    return Math.min(1, Math.log1p(total) / logScale);
  });
  return blur1d(raw, 0.55);
}

function sampleColumn(intensities: number[], bin: number): number {
  if (intensities.length === 0) return 0;
  if (bin <= 0) return intensities[0] ?? 0;
  const last = intensities.length - 1;
  if (bin >= last) return intensities[last] ?? 0;
  const i0 = Math.floor(bin);
  const u = bin - i0;
  return intensities[i0] * (1 - u) + intensities[i0 + 1] * u;
}

/**
 * Pixel-level Bookmap heat. Time is mapped independently so sparse history
 * stays on the live (right) edge instead of stretching into fat columns.
 */
export function paintBookmapHeat(
  ctx: CanvasRenderingContext2D,
  columns: HeatmapCell[][],
  meta: HeatmapGridMeta,
  minTime: number,
  maxTime: number,
  x0: number,
  y0: number,
  plotW: number,
  plotH: number,
): void {
  const w = Math.max(1, Math.floor(plotW));
  const h = Math.max(1, Math.floor(plotH));
  if (columns.length === 0 || w < 2 || h < 2) {
    ctx.fillStyle = "rgb(11, 18, 28)";
    ctx.fillRect(x0, y0, plotW, plotH);
    return;
  }

  const logScale = heatLogScale(columns);
  const intens = columns.map((col) => columnHeatIntensities(col, logScale));
  const times = columns.map((col) => col[0]?.time ?? minTime);
  const spanT = Math.max(1, maxTime - minTime);
  const bins = meta.priceBins || columns[0].length;
  const binSize = meta.binSize || (meta.maxPrice - meta.minPrice) / Math.max(1, bins);

  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const octx = off.getContext("2d");
  if (!octx) return;
  const img = octx.createImageData(w, h);
  const data = img.data;

  const colMs = 1500;
  let i = 0;
  for (let px = 0; px < w; px++) {
    const t = minTime + (px / Math.max(1, w - 1)) * spanT;
    while (i < times.length - 1 && times[i + 1] <= t) i++;
    const inCol = i < times.length && t >= times[i] && t < times[i] + colMs;
    if (!inCol) {
      for (let py = 0; py < h; py++) {
        const off4 = (py * w + px) * 4;
        data[off4] = 11;
        data[off4 + 1] = 18;
        data[off4 + 2] = 28;
        data[off4 + 3] = 255;
      }
      continue;
    }
    for (let py = 0; py < h; py++) {
      const price =
        meta.maxPrice - (py / Math.max(1, h - 1)) * (meta.maxPrice - meta.minPrice);
      const bin = (price - meta.minPrice) / binSize - 0.5;
      const v = sampleColumn(intens[i], bin);
      const [r, g, b] = bookmapHeatRgb(v);
      const off4 = (py * w + px) * 4;
      data[off4] = r;
      data[off4 + 1] = g;
      data[off4 + 2] = b;
      data[off4 + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  ctx.drawImage(off, x0, y0, plotW, plotH);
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
