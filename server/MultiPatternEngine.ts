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
  collectPatternCandidates,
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
  const bull = p.name === "bull_flag" || p.name === "bullish_pennant";
  const bear = p.name === "bear_flag" || p.name === "bearish_pennant";
  if (sma) {
    if (sma.sma21 > sma.sma200 * 1.00015 && bear) return false;
  }
  const n = Math.min(candles.length, 8);
  if (n >= 6) {
    const slice = candles.slice(-n);
    const first = parseFloat(slice[0]!.c);
    const last = parseFloat(slice[slice.length - 1]!.c);
    const netPct = ((last - first) / Math.max(first, 1e-12)) * 100;
    if (bull && netPct < -0.15) return false;
    if (bear && netPct > 0.08) return false;
  }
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
    const isFlag =
      p.name === "bull_flag" ||
      p.name === "bear_flag" ||
      p.name === "bullish_pennant" ||
      p.name === "bearish_pennant";
    const isWedgeOrTriangle =
      p.name === "rising_wedge" ||
      p.name === "falling_wedge" ||
      p.name === "ascending_triangle" ||
      p.name === "descending_triangle" ||
      p.name === "symmetrical_triangle";
    if ((isFlag || isWedgeOrTriangle) && !refined) return;
    const reversal =
      p.name === "head_and_shoulders" ||
      p.name === "inverse_head_and_shoulders" ||
      p.name === "double_top" ||
      p.name === "double_bottom";
    const scalp = timeframe === "1m" || timeframe === "3m" || timeframe === "5m";
    if (!refined && reversal && scalp) return;
    if (!use.sketch || use.sketch.lines.length < 2) return;
    if (!flagAgreesWithTrendContext(use, sma, candles)) return;
    upsertByScore(candMap, { p: use, volumeOk });
  };

  for (const p of detectTextbookPatterns(candles, timeframe)) keep(p, false);
  for (const p of collectPatternCandidates(candles, timeframe, { skipFlags: true })) keep(p, false);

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

type StickyEntry = { row: MultiPatternGatherRow; until: number };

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
  const bias = getPatternStructuralBias(p);
  if (bias === "bullish") return price < p.stopLoss;
  if (bias === "bearish") return price > p.stopLoss;
  return false;
}

const STICKY_OPPOSITES: Record<string, string> = {
  bull_flag: "bear_flag",
  bear_flag: "bull_flag",
  bullish_pennant: "bearish_pennant",
  bearish_pennant: "bullish_pennant",
  double_top: "double_bottom",
  double_bottom: "double_top",
  head_and_shoulders: "inverse_head_and_shoulders",
  inverse_head_and_shoulders: "head_and_shoulders",
  rising_wedge: "falling_wedge",
  falling_wedge: "rising_wedge",
  ascending_triangle: "descending_triangle",
  descending_triangle: "ascending_triangle",
};

/** Keep a forming/triggered setup on the tape until stop invalidation or TTL — don't let the next scan wipe it. */
export function persistPatternRows(
  coin: string,
  timeframe: string,
  price: number,
  rows: MultiPatternGatherRow[],
): MultiPatternGatherRow[] {
  const key = `${coin}|${timeframe}`;
  const now = Date.now();
  const prev = (stickyPatterns.get(key) ?? []).filter(
    (s) => s.until > now && !patternInvalidated(s.row.p, price),
  );

  const freshNames = new Set(rows.map((r) => r.p.name));
  const stickyBull = prev.some((s) => s.row.p.name === "bull_flag" || s.row.p.name === "bullish_pennant");
  const stickyBear = prev.some((s) => s.row.p.name === "bear_flag" || s.row.p.name === "bearish_pennant");

  let next = rows.filter((r) => {
    if (stickyBull && (r.p.name === "bear_flag" || r.p.name === "bearish_pennant")) return false;
    if (stickyBear && (r.p.name === "bull_flag" || r.p.name === "bullish_pennant")) return false;
    return true;
  });

  for (const s of prev) {
    if (freshNames.has(s.row.p.name)) continue;
    const opp = STICKY_OPPOSITES[s.row.p.name];
    if (opp && next.some((r) => r.p.name === opp)) continue;
    next.push(s.row);
  }

  const ttl = persistTtlMs(timeframe);
  stickyPatterns.set(
    key,
    next.map((row) => ({
      row,
      until: now + ttl,
    })),
  );
  return next;
}
