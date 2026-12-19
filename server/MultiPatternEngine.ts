/**
 * Multi-pattern scan: runs geometry detectors (flags, triangles, doubles, wedges), Apex pole+flag,
 * strict volume flags, and H&S family.
 *
 * **Bull vs bear flags:** continuation flags are aligned with 21/200 SMMA trend (and neutral-MA
 * momentum) so a bearish chart cannot surface a bull flag just because geometry scored higher.
 */
import type { HyperliquidCandle } from "./hyperliquid";
import {
  calculateSMAFromCandles,
  getPatternStructuralBias,
  type DetectedPattern,
  type SMAValues,
} from "./sma-detection";
import { runApexGeometricFlagScan, type ApexGeometricResult } from "./ApexDetectionEngine";
import { detectHeadAndShoulders, detectInverseHeadAndShoulders } from "./pattern-shoulders";
import { detectStrictFlagWithVolume } from "./pattern-strict-volume";
import { detectTextbookPatterns, refineWithTextbook } from "./textbook-geometry";

/**
 * Bull/bear flags are continuation patterns. If 21 SMMA is below 200, do not emit a bull flag; if above,
 * do not emit a bear flag. When MAs are neutral, use ~48-bar momentum so obvious downtrends are not
 * labeled as bull flags.
 */
function flagAgreesWithTrendContext(
  p: DetectedPattern,
  sma: SMAValues | null,
  candles: HyperliquidCandle[],
): boolean {
  if (p.name !== "bull_flag" && p.name !== "bear_flag" && p.name !== "bullish_pennant" && p.name !== "bearish_pennant") {
    return true;
  }
  const slice = candles.slice(-48);
  if (slice.length >= 16) {
    const mid = Math.floor(slice.length / 2);
    const hi = (from: number, to: number) =>
      Math.max(...slice.slice(from, to).map((c) => parseFloat(c.h)));
    const lo = (from: number, to: number) =>
      Math.min(...slice.slice(from, to).map((c) => parseFloat(c.l)));
    const firstHi = hi(0, mid);
    const lastHi = hi(mid, slice.length);
    const firstLo = lo(0, mid);
    const lastLo = lo(mid, slice.length);
    const rising = lastHi > firstHi * 1.0008 && lastLo > firstLo * 1.0008;
    const falling = lastHi < firstHi * 0.9992 && lastLo < firstLo * 0.9992;
    if ((p.name === "bear_flag" || p.name === "bearish_pennant") && rising) return false;
    if ((p.name === "bull_flag" || p.name === "bullish_pennant") && falling) return false;
  }

  if (sma) {
    const rel = (sma.sma21 - sma.sma200) / Math.max(Math.abs(sma.sma200), 1e-12);
    const neutralMa = Math.abs(rel) < 0.0035;
    if (!neutralMa) {
      if (p.name === "bull_flag" || p.name === "bullish_pennant") return rel > 0;
      if (p.name === "bear_flag" || p.name === "bearish_pennant") return rel < 0;
    }
  }

  const closes = candles.slice(-48).map((c) => parseFloat(c.c));
  if (closes.length < 20) return true;
  const netPct = ((closes[closes.length - 1]! - closes[0]!) / Math.max(closes[0]!, 1e-12)) * 100;
  const momEps = 0.2;
  if ((p.name === "bull_flag" || p.name === "bullish_pennant") && netPct < -momEps) return false;
  if ((p.name === "bear_flag" || p.name === "bearish_pennant") && netPct > momEps) return false;
  return true;
}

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

function patternLifecycleKey(p: DetectedPattern): "confirmed" | "pending" | "forming" {
  if (p.status === "breakout_confirmed") return "confirmed";
  if (p.status === "breakout_pending") return "pending";
  return "forming";
}

/** One row per pattern name **and** lifecycle stage so forming setups are not replaced by breakouts. */
function upsertByScore(
  map: Map<string, { p: DetectedPattern; volumeOk: boolean }>,
  item: { p: DetectedPattern; volumeOk: boolean },
) {
  const k = `${item.p.name}::${patternLifecycleKey(item.p)}`;
  const ex = map.get(k);
  const sNew = scoreCandidate(item.p, item.volumeOk);
  const sOld = ex ? scoreCandidate(ex.p, ex.volumeOk) : -Infinity;
  if (!ex || sNew > sOld) map.set(k, item);
}

export type MultiPatternGatherRow = { p: DetectedPattern; volumeOk: boolean };

/**
 * Named pairs that imply opposite directional theses on the same bars.
 * Applied inside `gatherMultiPatternCandidates` for **every** coin and **every** timeframe the scanner
 * evaluates (`analyzeEducationalUniversal` calls this once per TF), so beginners never see both sides at once.
 */
const OPPOSING_PATTERN_PAIRS: readonly [string, string][] = [
  ["bull_flag", "bear_flag"],
  ["double_top", "double_bottom"],
  ["head_and_shoulders", "inverse_head_and_shoulders"],
  ["rising_wedge", "falling_wedge"],
  ["ascending_triangle", "descending_triangle"],
  ["bullish_pennant", "bearish_pennant"],
];

/** If both pattern names appear in the candidate set, keep only the higher-scoring side (all lifecycle rows). */
function filterOpposingNamedPair(
  rows: MultiPatternGatherRow[],
  nameA: string,
  nameB: string,
): MultiPatternGatherRow[] {
  const aRows = rows.filter((row) => row.p.name === nameA);
  const bRows = rows.filter((row) => row.p.name === nameB);
  if (aRows.length === 0 || bRows.length === 0) return rows;

  const bestA = Math.max(...aRows.map((row) => scoreCandidate(row.p, row.volumeOk)));
  const bestB = Math.max(...bRows.map((row) => scoreCandidate(row.p, row.volumeOk)));
  const keepA = bestA >= bestB;

  return rows.filter((row) => {
    if (keepA && row.p.name === nameB) return false;
    if (!keepA && row.p.name === nameA) return false;
    return true;
  });
}

function applyBeginnerOpposingFilters(rows: MultiPatternGatherRow[]): MultiPatternGatherRow[] {
  let out = rows;
  for (const [a, b] of OPPOSING_PATTERN_PAIRS) {
    out = filterOpposingNamedPair(out, a, b);
  }
  return out;
}

export function gatherMultiPatternCandidates(
  candles: HyperliquidCandle[],
  timeframe: string,
): { rows: MultiPatternGatherRow[]; apexResult: ApexGeometricResult } {
  const sma = calculateSMAFromCandles(candles);
  const apexResult = runApexGeometricFlagScan(candles, timeframe);
  const candMap = new Map<string, { p: DetectedPattern; volumeOk: boolean }>();

  const keep = (p: DetectedPattern | null | undefined, volumeOk: boolean) => {
    if (!p) return;
    if (!flagAgreesWithTrendContext(p, sma, candles)) return;
    const refined = refineWithTextbook(candles, p, timeframe);
    const use = refined ?? p;
    const reversal =
      p.name === "head_and_shoulders" ||
      p.name === "inverse_head_and_shoulders" ||
      p.name === "double_top" ||
      p.name === "double_bottom";
    const scalp = timeframe === "1m" || timeframe === "3m" || timeframe === "5m" || timeframe === "15m";
    if (!refined && reversal && scalp) return;
    if (!use.sketch || use.sketch.lines.length < 2) return;
    if (!flagAgreesWithTrendContext(use, sma, candles)) return;
    upsertByScore(candMap, { p: use, volumeOk });
  };

  for (const p of detectTextbookPatterns(candles, timeframe)) keep(p, false);

  if (apexResult.pattern) keep(apexResult.pattern, !!apexResult.volumeOk);

  keep(detectHeadAndShoulders(candles, timeframe), false);
  keep(detectInverseHeadAndShoulders(candles, timeframe), false);

  const strictBull = detectStrictFlagWithVolume(candles, true);
  if (strictBull) keep(strictBull.pattern, strictBull.volumeOk);
  const strictBear = detectStrictFlagWithVolume(candles, false);
  if (strictBear) keep(strictBear.pattern, strictBear.volumeOk);

  const rows = applyBeginnerOpposingFilters(
    [...candMap.values()].sort((a, b) => scoreCandidate(b.p, b.volumeOk) - scoreCandidate(a.p, a.volumeOk)),
  );

  let apexForUi = apexResult;
  if (
    apexResult.pattern &&
    (apexResult.pattern.name === "bull_flag" || apexResult.pattern.name === "bear_flag") &&
    !flagAgreesWithTrendContext(apexResult.pattern, sma, candles)
  ) {
    apexForUi = {
      ...apexResult,
      pattern: null,
      scanState: "no_pattern",
      note: "Apex flag geometry disagreed with trend context (21/200 SMMA + recent momentum).",
      volumeOk: undefined,
      poleMovePct: undefined,
      poleBodyRatio: undefined,
      retraceRatio: undefined,
    };
  }

  return { rows, apexResult: apexForUi };
}
