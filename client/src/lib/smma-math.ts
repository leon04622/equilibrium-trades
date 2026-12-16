import type { Time } from "lightweight-charts";

/** Simple SMA — Crypto Lifer LIFER_5ma (TradingView MA, smoothing length = 1). */
export function calcSimpleSMA(
  vals: number[],
  times: Time[],
  period: number,
): { time: Time; value: number }[] {
  if (vals.length < period) return [];
  const out: { time: Time; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < period; i++) sum += vals[i]!;
  out.push({ time: times[period - 1]!, value: sum / period });
  for (let i = period; i < vals.length; i++) {
    sum += vals[i]! - vals[i - period]!;
    out.push({ time: times[i]!, value: sum / period });
  }
  return out;
}

/** SMMA (Smoothed Moving Average) — Hyperliquid-style; not used for Lifer 21/200. */
export function calcSMMA(
  vals: number[],
  times: Time[],
  period: number,
): { time: Time; value: number }[] {
  if (vals.length < period) return [];
  const out: { time: Time; value: number }[] = [];
  let prev = 0;
  for (let i = 0; i < period; i++) prev += vals[i];
  prev /= period;
  out.push({ time: times[period - 1], value: prev });
  for (let i = period; i < vals.length; i++) {
    const smma = (prev * (period - 1) + vals[i]) / period;
    out.push({ time: times[i], value: smma });
    prev = smma;
  }
  return out;
}
