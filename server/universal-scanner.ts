/**
 * Universal pattern engine (Equilibrium): MTF candles, full pattern library + Apex + H&S,
 * Geometry is independent of history availability; the Binance 21/200 SMA ranks it.
 */
import pLimit from "p-limit";
import { notifyTelegramApexHighProbability } from "./telegram-notify";
import { getSpotAtIndexDisplayMap, type HyperliquidCandle } from "./hyperliquid";
import {
  GLOBAL_SCANNER_BATCH_SIZE,
  GLOBAL_SCANNER_BATCH_DELAY_MS,
  chunkArray,
  sleep,
  finalizeScannerHealthRun,
  getScannerHealthMonitoringEnabled,
  isGoldScannerTicker,
  isFastTrackTimeframe,
  type ScannerHealthErrorRow,
} from "./global-scanner";
import {
  PATTERN_SCAN_MIN_BARS,
  patternScanCandleLimitForInterval,
} from "./scanner-controller";
import {
  calculateSimpleSMA,
  calculateStrategySMA,
  detectCrossover,
  getPatternStructuralBias,
  type DetectedPattern,
} from "./sma-detection";
import { cryptoLiferAllowsPattern, describeCryptoLiferContext } from "@shared/crypto-lifer";
import { getBinancePriceTick, getBinanceUsdtCandleFeed, type UsdtCandleFeed } from "./binance-usdt-candles";
import { type ApexGeometricResult } from "./ApexDetectionEngine";
import { gatherMultiPatternCandidates, patternStructureKey, persistPatternRows } from "./MultiPatternEngine";
import { findPivotHighsLows } from "./pattern-shoulders";
import { comparePatternPriority, formatPatternPrice, patternTrendContext, type PatternSketch } from "@shared/pattern-sketch";
import { explainDetectedPattern } from "@shared/pattern-explanation";

export { findPivotHighsLows, detectHeadAndShoulders, detectInverseHeadAndShoulders } from "./pattern-shoulders";
export { detectStrictFlagWithVolume } from "./pattern-strict-volume";

export const UNIVERSAL_SCAN_TIMEFRAMES = [
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "2h",
  "4h",
  "1d",
] as const;

const INTERVAL_MS: Record<string, number> = {
  "1m": 60_000,
  "3m": 180_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
  "2h": 7_200_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

/** Fetch / analyze lower timeframes first (1m, 5m) so fast TFs are not blocked behind 1d candle pulls. */
const SCAN_TF_ORDER = ["1m", "5m", "3m", "15m", "30m", "1h", "2h", "4h", "1d"] as const;

export function prioritizeScanTimeframes(timeframes: string[]): string[] {
  const raw = timeframes.filter(Boolean);
  const uniq = [...new Set(raw)];
  if (uniq.length === 0) return [...UNIVERSAL_SCAN_TIMEFRAMES];
  const allowed = new Set<string>([...UNIVERSAL_SCAN_TIMEFRAMES]);
  const ordered = SCAN_TF_ORDER.filter((tf) => uniq.includes(tf));
  const orderedSet = new Set<string>(ordered);
  const rest = uniq.filter((tf) => !orderedSet.has(tf) && allowed.has(tf));
  const out = [...ordered, ...rest];
  return out.length > 0 ? out : [...UNIVERSAL_SCAN_TIMEFRAMES];
}

/** Parallel HL candle fetches — global batching + stagger between coins still applies. */
const candleFetchLimit = pLimit(28);

/**
 * Candle intervals for the requested scan TFs only (not always all nine).
 * Order: 1m → 5m → … so HL fetches prioritize short TFs.
 */
function intervalsForPatternScan(timeframes: string[]): readonly string[] {
  const set = new Set(timeframes.filter(Boolean));
  if (set.size === 0) return [...UNIVERSAL_SCAN_TIMEFRAMES];
  return SCAN_TF_ORDER.filter((iv) => set.has(iv));
}

export type MarketBias = "bullish" | "bearish" | "neutral_choppy";

export interface EducationalPatternSignal {
  id: string;
  coin: string;
  /** Resolved from spot `spotMeta` when `coin` is `@index`; omit for perp symbols. */
  coinDisplay?: string;
  timeframe: string;
  bias: "bullish" | "bearish" | "neutral";
  patternName: string;
  patternStatus: "forming" | "developed" | "breakout_watch";
  sma21: number;
  sma200: number | null;
  currentPrice: number;
  smaRelationship: string;
  educationalNote: string;
  whatToWatch: string;
  whyDetected?: string;
  invalidation?: string;
  risks?: string;
  detectedAt: Date;
  tradeable: boolean;
  maFilterReason: string;
  /** Pattern structure opposes the 21/200 SMA direction. */
  counterTrend?: boolean;
  /** Strict flag: volume softer in flag vs pole */
  volumeConfirmed?: boolean;
  /** Human-readable trend-first context */
  marketBiasLabel?: string;
  /** Apex geometric engine (pole + pivot flag) */
  apexEngineNote?: string;
  apexScanState?: "no_pattern" | "ranging" | "bull_flag" | "bear_flag";
  apexTier?: "high_probability_trend_aligned" | "standard" | "no_pattern_apex";
  /** Detector geometry for faint chart outline. */
  sketch?: PatternSketch;
}

export function inferMarketBias(
  candles: HyperliquidCandle[],
  usdtCandles?: HyperliquidCandle[],
  interval?: string,
): { bias: MarketBias; label: string; tight: boolean } {
  const sma = calculateStrategySMA(candles, usdtCandles, interval);
  if (!sma) {
    return { bias: "neutral_choppy", tight: false, label: "Binance USDT: fewer than 200 bars. Geometry only; trend unconfirmed." };
  }
  const { highs, lows } = findPivotHighsLows(candles, 3);
  const hh = highs.slice(-4);
  const ll = lows.slice(-4);
  const parts: string[] = [];
  if (hh.length >= 2) {
    parts.push(
      hh[hh.length - 1].price >= hh[0].price * 1.0002
        ? "Swing highs rising (HH)."
        : hh[hh.length - 1].price <= hh[0].price * 0.9998
          ? "Swing highs falling (LH)."
          : "Swing highs mixed.",
    );
  }
  if (ll.length >= 2) {
    parts.push(
      ll[ll.length - 1].price >= ll[0].price * 1.0002
        ? "Swing lows rising (HL)."
        : ll[ll.length - 1].price <= ll[0].price * 0.9998
          ? "Swing lows falling (LL)."
          : "Swing lows mixed.",
    );
  }
  const context = patternTrendContext(sma.sma21, sma.sma200, usdtCandles);
  return { bias: context.bias, tight: context.tight, label: [context.label, ...parts].join(" ") };
}

function buildDynamicEducation(
  pattern: DetectedPattern,
  tf: string,
  counterTrend: boolean,
  patternStatus: EducationalPatternSignal["patternStatus"],
): { educationalNote: string; whatToWatch: string } {
  const up = pattern.takeProfit > pattern.entryPrice;
  const flag = pattern.name === "bull_flag" || pattern.name === "bear_flag";
  const neck = pattern.sketch?.lines.some((l) => l.role === "neck");
  const boundary = neck ? "neckline" : up ? "upper boundary" : "lower boundary";
  const level = `${up ? "above" : "below"} the ${boundary} at ${formatPatternPrice(pattern.entryPrice)}`;
  const stop = `SL ${formatPatternPrice(pattern.stopLoss)}`;
  const target = `TP ${formatPatternPrice(pattern.takeProfit)}`;
  const anchor = flag ? (up ? "below the pool where the pump began" : "above the pool where the drop began")
    : pattern.name.includes("shoulders") ? (up ? "below the inverted head" : "above the head")
    : pattern.name.includes("double") ? (up ? "below both troughs" : "above both peaks")
    : pattern.name.includes("wedge") ? (up ? "below the wedge low" : "above the wedge high")
    : up ? "below the last support touch" : "above the last resistance touch";
  const risk = Math.abs(pattern.entryPrice - pattern.stopLoss);
  const reward = Math.abs(pattern.takeProfit - pattern.entryPrice);
  const educationalNote = (counterTrend
    ? "Against the 21/200 trend — not a Crypto Lifer short/long. Geometry only. "
    : "") +
    `Use a stop: ${stop} sits one tick ${anchor}. ${target} projects one ${flag ? "pole" : "pattern"} height from the break. ` +
    `Reward:risk ${(reward / risk).toFixed(2)}:1 before costs.`;
  const whatToWatch = patternStatus === "developed"
    ? `A ${tf} candle closed ${level}. The break has happened; don't chase it.`
    : `${patternStatus === "forming" ? "Mark the trigger and invalidation." : "The trigger is being tested."} Entry requires a ${tf} close ${level}. Don't chase a wick.`;
  return { educationalNote, whatToWatch };
}

function buildEducationalSignalFromCandidate(
  coin: string,
  timeframe: string,
  currentSMA: { price: number; sma21: number; sma200: number | null },
  row: { p: DetectedPattern; volumeOk: boolean },
  marketBias: MarketBias,
  marketBiasLabel: string,
  apexResult: ApexGeometricResult,
  tight: boolean,
): EducationalPatternSignal {
  const best = row;
  const structural = getPatternStructuralBias(best.p);
  const price = currentSMA.price;
  const { sma21: s21, sma200: s200 } = currentSMA;
  const lifer = s200 != null
    ? describeCryptoLiferContext(price, s21, s200)
    : null;
  const liferAllows = lifer ? cryptoLiferAllowsPattern(structural, lifer) : structural === marketBias;
  const counterTrend =
    (marketBias === "bullish" && structural === "bearish") ||
    (marketBias === "bearish" && structural === "bullish") ||
    (structural !== "neutral" && !liferAllows);

  const patternStatus: EducationalPatternSignal["patternStatus"] =
    best.p.status === "breakout_confirmed"
      ? "developed"
      : best.p.status === "breakout_pending"
        ? "breakout_watch"
        : "forming";

  const { educationalNote, whatToWatch } = buildDynamicEducation(
    best.p,
    timeframe,
    counterTrend,
    patternStatus,
  );

  const patternName = counterTrend ? `${best.p.displayName} (Counter-Trend)` : best.p.displayName;
  const bias: EducationalPatternSignal["bias"] =
    structural === "bullish" ? "bullish" : structural === "bearish" ? "bearish" : "neutral";

  const tradeable = patternStatus === "developed" && liferAllows;
  const maFilterReason = lifer ? `${marketBiasLabel} ${lifer.reason}` : marketBiasLabel;

  const smaRelationship = `${marketBiasLabel} Pattern: ${best.p.displayName}.`;
  const alignedCoil = tight && liferAllows && /flag|wedge|triangle/.test(best.p.name);
  const apexTier = alignedCoil && tradeable ? "high_probability_trend_aligned"
    : apexResult.pattern ? "standard" : "no_pattern_apex";

  const explained = explainDetectedPattern({
    patternName,
    bias,
    patternStatus,
    timeframe,
    counterTrend,
    volumeConfirmed: best.volumeOk,
    marketBiasLabel,
    entryPrice: best.p.entryPrice,
    stopLoss: best.p.stopLoss,
    takeProfit: best.p.takeProfit,
  });

  return {
    id: `${coin}:${timeframe}:${patternStructureKey(best.p)}`,
    coin,
    timeframe,
    bias,
    patternName,
    patternStatus,
    sma21: s21,
    sma200: s200,
    currentPrice: price,
    smaRelationship,
    educationalNote: alignedCoil ? `Tight 21/200 with a trend-aligned coil. ${educationalNote}` : educationalNote,
    whatToWatch,
    detectedAt: new Date(),
    tradeable,
    maFilterReason,
    counterTrend,
    volumeConfirmed: best.volumeOk,
    marketBiasLabel,
    apexEngineNote: apexResult.note,
    apexScanState: apexResult.scanState,
    apexTier,
    sketch: best.p.sketch,
    whyDetected: explained.whyDetected,
    invalidation: explained.invalidation,
    risks: explained.risks,
  };
}

/**
 * Last-`limit` Binance USDT candles per interval (Equilibrium 21/200 source).
 */
async function fetchMtfFeeds(
  coin: string,
  limit: number | ((interval: string) => number),
  intervals: readonly string[] = UNIVERSAL_SCAN_TIMEFRAMES,
  opts?: { throttleSequential?: boolean },
): Promise<Record<string, UsdtCandleFeed>> {
  const ivs = intervals.length > 0 ? intervals : [...UNIVERSAL_SCAN_TIMEFRAMES];
  const resolveLimit = (interval: string) =>
    typeof limit === "function" ? limit(interval) : Math.min(limit, 1500);

  if (opts?.throttleSequential) {
    const out: Record<string, UsdtCandleFeed> = {};
    for (const interval of ivs) {
      const lim = resolveLimit(interval);
      out[interval] = await getBinanceUsdtCandleFeed(coin, interval, lim);
    }
    return out;
  }

  const entries = await Promise.all(
    ivs.map((interval) =>
      candleFetchLimit(async () => {
        const lim = resolveLimit(interval);
        const feed = await getBinanceUsdtCandleFeed(coin, interval, lim);
        return [interval, feed] as const;
      }),
    ),
  );
  return Object.fromEntries(entries);
}

export async function fetchMtfCandleBundle(...args: Parameters<typeof fetchMtfFeeds>): Promise<Record<string, HyperliquidCandle[]>> {
  const feeds = await fetchMtfFeeds(...args);
  return Object.fromEntries(Object.entries(feeds).map(([tf, feed]) => [tf, feed.candles]));
}

export async function analyzeEducationalUniversal(
  coin: string,
  timeframe: string,
  candles: HyperliquidCandle[],
  priceTick?: number,
): Promise<EducationalPatternSignal[]> {
  if (candles.length < PATTERN_SCAN_MIN_BARS) return [];
  const currentSMA = calculateStrategySMA(candles, candles, timeframe);
  const context = currentSMA ?? {
    price: Number(candles.at(-1)!.c),
    sma21: calculateSimpleSMA(candles.slice(-21).map((c) => Number(c.c)), 21),
    sma200: null,
  };
  if (context.sma21 == null || !Number.isFinite(context.price)) return [];
  const { bias: marketBias, label: marketBiasLabel, tight } = inferMarketBias(candles, candles, timeframe);
  const gathered = gatherMultiPatternCandidates(candles, timeframe, priceTick);
  const rows = persistPatternRows(coin, timeframe, context.price, gathered.rows, candles.at(-1)!.t);
  const apexResult = gathered.apexResult;

  if (rows.length === 0) {
    if (!currentSMA) return [];
    const prev = candles.slice(0, -5);
    const crossover = detectCrossover(currentSMA, calculateStrategySMA(prev, prev, timeframe));
    if (!crossover) return [];
    const crossBias = crossover === "bullish_crossover" ? "bullish" : "bearish";
    const price = currentSMA.price;
    const patternName = `21/200 SMA ${crossover === "bullish_crossover" ? "Bullish" : "Bearish"} Crossover`;
    const explained = explainDetectedPattern({
      patternName,
      bias: crossBias,
      patternStatus: "developed",
      timeframe,
      marketBiasLabel,
    });
    return [
      {
        id: `${coin}:${timeframe}:cross:${crossBias}`,
        coin,
        timeframe,
        bias: crossBias,
        patternName,
        patternStatus: "developed",
        sma21: currentSMA.sma21,
        sma200: currentSMA.sma200,
        currentPrice: price,
        smaRelationship: `${marketBiasLabel} Fresh crossover on this timeframe.`,
        educationalNote: "The 21 SMA crossed the 200 SMA. This changes trend context; neither average is a pattern boundary.",
        whatToWatch: "Watch for a retest of the 21 SMA and a price pattern. A crossover alone is not an entry.",
        detectedAt: new Date(),
        tradeable: false,
        maFilterReason: marketBiasLabel,
        marketBiasLabel,
        apexEngineNote: apexResult.note,
        apexScanState: apexResult.scanState,
        apexTier: "no_pattern_apex",
        whyDetected: explained.whyDetected,
        invalidation: explained.invalidation,
        risks: explained.risks,
      },
    ];
  }

  const snapshot = { ...context, sma21: context.sma21 };
  const detectedAt = new Date();
  return rows.map((row) => ({
    ...buildEducationalSignalFromCandidate(
      coin,
      timeframe,
      snapshot,
      row,
      marketBias,
      marketBiasLabel,
      apexResult,
      tight,
    ),
    detectedAt,
  })).sort(comparePatternPriority);
}

type CoinScanDiagnostics = {
  coin: string;
  len1m: number;
  candle1mLastTs?: number;
  skippedNoUsdt?: boolean;
};

async function scanOneCoinMtf(
  coin: string,
  timeframes: string[],
): Promise<{ signals: EducationalPatternSignal[]; diag: CoinScanDiagnostics }> {
  const orderedTf = prioritizeScanTimeframes(timeframes);
  const probeTf = orderedTf[0] || "5m";
  const probe = await getBinanceUsdtCandleFeed(coin, probeTf, 50);
  if (probe.reason === "no_pair" || probe.reason === "unsupported_interval") {
    return { signals: [], diag: { coin, len1m: 0, skippedNoUsdt: true } };
  }
  const intervals = intervalsForPatternScan(orderedTf);
  const fastIvs = intervals.filter((iv) => isFastTrackTimeframe(iv));
  const slowIvs = intervals.filter((iv) => !isFastTrackTimeframe(iv));
  const [fastBundle, slowBundle] = await Promise.all([
    fastIvs.length > 0
      ? fetchMtfFeeds(coin, patternScanCandleLimitForInterval, fastIvs, {
          throttleSequential: false,
        })
      : Promise.resolve({} as Record<string, UsdtCandleFeed>),
    slowIvs.length > 0
      ? fetchMtfFeeds(coin, patternScanCandleLimitForInterval, slowIvs, {
          throttleSequential: false,
        })
      : Promise.resolve({} as Record<string, UsdtCandleFeed>),
  ]);
  const bundle = { ...slowBundle, ...fastBundle };
  const m1 = bundle["1m"]?.candles ?? [];
  const lastTs = m1.length > 0 ? m1[m1.length - 1]!.t : undefined;
  const diag: CoinScanDiagnostics = { coin, len1m: m1.length, candle1mLastTs: lastTs };

  const tfLimit = pLimit(9);
  const tasks = orderedTf.map((tf) => async () => {
    const feed = bundle[tf];
    if (!feed?.available || feed.candles.length < PATTERN_SCAN_MIN_BARS) return [];
    return analyzeEducationalUniversal(coin, tf, feed.candles, await getBinancePriceTick(feed));
  });
  const results = await Promise.all(tasks.map((fn) => tfLimit(fn)));
  const signals = results.flat();
  return { signals, diag };
}

export interface PatternScanMeta {
  coinCount: number;
  durationMs: number;
  signalCount: number;
  skippedNoUsdtPair?: number;
}

/**
 * Multi-coin scan: staggered batches (see `GlobalScanner`). Per coin, fast (1m/3m/5m) and slow intervals fetch in parallel.
 */
export async function scanForEducationalPatterns(
  coins: string[],
  timeframes: string[] = [...UNIVERSAL_SCAN_TIMEFRAMES],
): Promise<{ patterns: EducationalPatternSignal[]; meta: PatternScanMeta }> {
  const uniqueTf = prioritizeScanTimeframes(
    timeframes.filter(Boolean).length > 0 ? timeframes : [...UNIVERSAL_SCAN_TIMEFRAMES],
  );
  const fastOnly = uniqueTf.length > 0 && uniqueTf.every((tf) => isFastTrackTimeframe(tf));
  const batchSize = fastOnly ? Math.min(GLOBAL_SCANNER_BATCH_SIZE + 6, 20) : GLOBAL_SCANNER_BATCH_SIZE;
  const batchDelayMs = fastOnly ? 0 : GLOBAL_SCANNER_BATCH_DELAY_MS;

  const monitoring = getScannerHealthMonitoringEnabled();
  const startedAt = Date.now();
  const healthErrors: ScannerHealthErrorRow[] = [];
  let gold1mLagMs: number | null = null;
  let alt1mThinOrEmpty = 0;
  const wants1m = uniqueTf.includes("1m");

  const flat: EducationalPatternSignal[] = [];
  let skippedNoUsdtPair = 0;
  const batches = chunkArray(coins, batchSize);

  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi]!;
    const batchSignals = await Promise.all(
      batch.map(async (coin) => {
        try {
          const { signals, diag } = await scanOneCoinMtf(coin, uniqueTf);
          if (diag.skippedNoUsdt) skippedNoUsdtPair += 1;
          if (monitoring && wants1m && !diag.skippedNoUsdt) {
            if (diag.len1m < PATTERN_SCAN_MIN_BARS && coin !== "BTC") {
              alt1mThinOrEmpty++;
            }
            if (diag.candle1mLastTs != null) {
              const lag = Date.now() - diag.candle1mLastTs;
              if (isGoldScannerTicker(coin)) {
                if (gold1mLagMs === null || lag > gold1mLagMs) gold1mLagMs = lag;
              }
            } else if (isGoldScannerTicker(coin)) {
              healthErrors.push({ coin, phase: "1m", message: "No 1m candles returned" });
            }
          }
          return signals;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (monitoring) {
            healthErrors.push({ coin, phase: "scan", message: msg });
          }
          console.error(`[pattern-scan] ${coin}:`, e);
          return [] as EducationalPatternSignal[];
        }
      }),
    );
    flat.push(...batchSignals.flat());
    if (bi < batches.length - 1) {
      await sleep(batchDelayMs);
    }
  }

  if (coins.some((c) => c.startsWith("@"))) {
    const spotMap = await getSpotAtIndexDisplayMap();
    for (let i = 0; i < flat.length; i++) {
      const s = flat[i]!;
      const label = spotMap[s.coin];
      if (label?.trim()) flat[i] = { ...s, coinDisplay: label };
    }
  }

  if (monitoring) {
    finalizeScannerHealthRun({
      startedAt,
      timeframes: uniqueTf,
      totalCoinsPlanned: coins.length,
      coinsCompleted: coins.length,
      signalsEmitted: flat.length,
      errors: healthErrors,
      gold1mLagMs,
      alt1mThinOrEmpty,
    });
  }

  flat.sort((a, b) => b.detectedAt.getTime() - a.detectedAt.getTime());
  for (const s of flat) {
    void notifyTelegramApexHighProbability(s);
  }
  const durationMs = Date.now() - startedAt;
  return {
    patterns: flat,
    meta: { coinCount: coins.length, durationMs, signalCount: flat.length, skippedNoUsdtPair },
  };
}
