/**
 * Multi-pattern scan: runs geometry detectors (flags, triangles, doubles, wedges), Apex pole+flag,
 * strict volume flags, and H&S family.
 *
 * Direction is determined by the pole, not the final few bars of a pullback.
 * The universal scanner provides the 21/200 context separately.
 */
import type { HyperliquidCandle } from "./hyperliquid";
import {
  collectPatternCandidates,
  getPatternStructuralBias,
  type DetectedPattern,
} from "./sma-detection";
import { runApexGeometricFlagScan, type ApexGeometricResult } from "./ApexDetectionEngine";
import { detectHeadAndShoulders, detectInverseHeadAndShoulders } from "./pattern-shoulders";
import { detectStrictFlagWithVolume } from "./pattern-strict-volume";
import { detectTextbookPatterns, refineWithTextbook, supportsReversals } from "./textbook-geometry";

function scoreCandidate(p: DetectedPattern, volumeOk: boolean): number {
  const structural = getPatternStructuralBias(p);
  let s = 220 + p.confidence;
  if (structural !== "neutral") s += 24;
  if (volumeOk) s += 18;
  if (p.status === "forming") s += 48;
  else if (p.status === "breakout_pending") s += 22;
  else if (p.status === "breakout_confirmed") s += 8;
  return s;
}

/** Multiple detectors can describe the same structure. A nested impulse,
 * or a real setup in the other direction, is a different structure. */
export function patternStructureKey(p: DetectedPattern): string {
  const pole = p.sketch?.lines.find((line) => line.role === "pole");
  return pole ? `${p.name}:${pole.a.time}:${pole.b.time}` : p.name;
}

function upsertByScore(
  map: Map<string, { p: DetectedPattern; volumeOk: boolean }>,
  item: { p: DetectedPattern; volumeOk: boolean },
) {
  const k = patternStructureKey(item.p);
  const ex = map.get(k);
  const sNew = scoreCandidate(item.p, item.volumeOk);
  const sOld = ex ? scoreCandidate(ex.p, ex.volumeOk) : -Infinity;
  if (!ex || sNew > sOld) map.set(k, item);
}

export type MultiPatternGatherRow = { p: DetectedPattern; volumeOk: boolean };

export function gatherMultiPatternCandidates(
  candles: HyperliquidCandle[],
  timeframe: string,
  priceTick?: number,
): { rows: MultiPatternGatherRow[]; apexResult: ApexGeometricResult } {
  const fitted = detectTextbookPatterns(candles, timeframe, Date.now(), priceTick);
  const apexResult = runApexGeometricFlagScan(candles, timeframe);
  const candMap = new Map<string, { p: DetectedPattern; volumeOk: boolean }>();

  const keep = (p: DetectedPattern | null | undefined, volumeOk: boolean) => {
    if (!p) return;
    const refined = refineWithTextbook(candles, p, timeframe, fitted);
    if (refined) upsertByScore(candMap, { p: refined, volumeOk });
  };

  for (const p of fitted) upsertByScore(candMap, { p, volumeOk: false });
  for (const p of collectPatternCandidates(candles, timeframe, { skipFlags: true })) keep(p, false);

  if (apexResult.pattern) keep(apexResult.pattern, !!apexResult.volumeOk);

  if (supportsReversals(timeframe)) {
    keep(detectHeadAndShoulders(candles, timeframe), false);
    keep(detectInverseHeadAndShoulders(candles, timeframe), false);
  }

  const strictBull = detectStrictFlagWithVolume(candles, true);
  if (strictBull) keep(strictBull.pattern, strictBull.volumeOk);
  const strictBear = detectStrictFlagWithVolume(candles, false);
  if (strictBear) keep(strictBear.pattern, strictBear.volumeOk);

  const rows = [...candMap.values()].sort(
    (a, b) => scoreCandidate(b.p, b.volumeOk) - scoreCandidate(a.p, a.volumeOk),
  );

  if (!apexResult.pattern) return { rows, apexResult };
  const match = rows.find(({ p }) => p.name === apexResult.pattern!.name);
  return {
    rows,
    apexResult: match ? { ...apexResult, pattern: match.p } : {
      pattern: null, scanState: "no_pattern", note: "No current pole and channel confirmed.",
    },
  };
}

type StickyEntry = { row: MultiPatternGatherRow; until: number; candleTime?: number };

const stickyPatterns = new Map<string, StickyEntry[]>();

function persistTtlMs(timeframe: string): number {
  if (timeframe === "1m") return 20 * 60_000;
  if (timeframe === "3m") return 35 * 60_000;
  if (timeframe === "5m") return 75 * 60_000;
  if (timeframe === "15m") return 3 * 3600_000;
  if (timeframe === "30m") return 5 * 3600_000;
  if (timeframe === "1h") return 10 * 3600_000;
  if (timeframe === "2h") return 16 * 3600_000;
  if (timeframe === "4h") return 30 * 3600_000;
  return 48 * 3600_000;
}

function patternInvalidated(p: DetectedPattern, price: number): boolean {
  return price <= Math.min(p.stopLoss, p.takeProfit) || price >= Math.max(p.stopLoss, p.takeProfit);
}

/** Smooth intrabar fluctuations only. A new candle must pass the geometry
 * checks again, and reading a cached row must never refresh its deadline. */
export function persistPatternRows(
  coin: string,
  timeframe: string,
  price: number,
  rows: MultiPatternGatherRow[],
  candleTime?: number,
): MultiPatternGatherRow[] {
  const key = `${coin}|${timeframe}`;
  const now = Date.now();
  const prev = (stickyPatterns.get(key) ?? []).filter(
    (s) => s.candleTime === candleTime && s.until > now && !patternInvalidated(s.row.p, price),
  );

  const freshKeys = new Set(rows.map((r) => patternStructureKey(r.p)));
  const until = now + persistTtlMs(timeframe);
  const next: StickyEntry[] = rows.map((row) => ({ row, until, candleTime }));
  for (const s of prev) {
    if (freshKeys.has(patternStructureKey(s.row.p))) continue;
    next.push(s);
  }

  if (next.length) stickyPatterns.set(key, next);
  else stickyPatterns.delete(key);
  return next.map((s) => s.row);
}
