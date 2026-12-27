import { cryptoLiferAllowsPattern, describeCryptoLiferContext } from "./crypto-lifer";

export type OverlayPatternSignal = {
  coin: string;
  timeframe: string;
  bias: "bullish" | "bearish" | "neutral";
  patternName: string;
  patternStatus: "forming" | "developed" | "breakout_watch";
  tradeable: boolean;
  counterTrend?: boolean;
  volumeConfirmed?: boolean;
  detectedAt: string | Date;
  apexTier?: "high_probability_trend_aligned" | "standard" | "no_pattern_apex";
};

export function normalizePatternCoinKey(value: string): string {
  return value
    .replace(/^@/, "")
    .replace(/^BINANCE:/i, "")
    .replace(/USDT$/i, "")
    .replace(/-PERP$/i, "")
    .trim()
    .toUpperCase();
}

function rankPatternStatus(status: OverlayPatternSignal["patternStatus"]): number {
  if (status === "developed") return 3;
  if (status === "breakout_watch") return 2;
  return 1;
}

function rankApexTier(tier?: OverlayPatternSignal["apexTier"]): number {
  if (tier === "high_probability_trend_aligned") return 2;
  if (tier === "standard") return 1;
  return 0;
}

function sortSignals<T extends OverlayPatternSignal>(matches: T[]): T[] {
  return [...matches].sort((a, b) => {
    const statusDiff = rankPatternStatus(b.patternStatus) - rankPatternStatus(a.patternStatus);
    if (statusDiff !== 0) return statusDiff;

    const apexDiff = rankApexTier(b.apexTier) - rankApexTier(a.apexTier);
    if (apexDiff !== 0) return apexDiff;

    const volumeDiff = Number(Boolean(b.volumeConfirmed)) - Number(Boolean(a.volumeConfirmed));
    if (volumeDiff !== 0) return volumeDiff;

    const trendDiff = Number(Boolean(a.counterTrend)) - Number(Boolean(b.counterTrend));
    if (trendDiff !== 0) return trendDiff;

    const detectedAtDiff = new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime();
    if (detectedAtDiff !== 0) return detectedAtDiff;

    return a.patternName.localeCompare(b.patternName);
  });
}

/**
 * Re-score against live USDT last / 21 / 200 so a pump cannot keep a stale short ticket.
 */
export function applyLiveCryptoLifer<T extends OverlayPatternSignal>(
  signals: T[],
  livePrice: number | null | undefined,
  sma21: number | null | undefined,
  sma200: number | null | undefined,
): T[] {
  if (
    livePrice == null ||
    sma21 == null ||
    sma200 == null ||
    !Number.isFinite(livePrice) ||
    !Number.isFinite(sma21) ||
    !Number.isFinite(sma200)
  ) {
    return signals;
  }
  const ctx = describeCryptoLiferContext(livePrice, sma21, sma200);
  return signals.map((signal) => {
    const structural =
      signal.bias === "bullish" || signal.bias === "bearish" ? signal.bias : "neutral";
    const allowed = cryptoLiferAllowsPattern(structural, ctx);
    const counterTrend = structural !== "neutral" && !allowed;
    return {
      ...signal,
      tradeable: Boolean(signal.tradeable) && allowed,
      counterTrend,
    };
  });
}

/**
 * Crypto Lifer overlay pick — at most one pattern per coin × timeframe.
 * Tradeable longs/shorts first; otherwise a same-trend setup for context.
 * A rising wedge against a 21/200 pump is never featured.
 */
export function selectBestSignal<T extends OverlayPatternSignal>(
  signals: T[] | undefined,
  coin: string,
  interval: string,
): T | null {
  if (!signals?.length) return null;

  const coinKey = normalizePatternCoinKey(coin);
  const intervalKey = interval.trim();
  const matches = signals.filter(
    (signal) =>
      normalizePatternCoinKey(signal.coin) === coinKey && signal.timeframe === intervalKey,
  );
  if (matches.length === 0) return null;

  const tradeable = matches.filter((signal) => signal.tradeable !== false && !signal.counterTrend);
  if (tradeable.length > 0) return sortSignals(tradeable)[0] ?? null;

  const context = matches.filter((signal) => !signal.counterTrend);
  if (context.length > 0) return sortSignals(context)[0] ?? null;

  return null;
}

export function overlayHeadline(signal: OverlayPatternSignal): string {
  if (signal.bias === "bullish" && signal.tradeable === false) {
    return signal.counterTrend ? "Not a Crypto Lifer long" : "Pullback — not a bull flag";
  }
  if (signal.bias === "bearish" && signal.tradeable === false) {
    return signal.counterTrend ? "Not a Crypto Lifer short" : "Bounce — not a bear flag";
  }
  if (signal.bias === "bullish") return "Bullish Pattern";
  if (signal.bias === "bearish") return "Bearish Pattern";
  return "Neutral Pattern";
}

export function overlayStatusPresentation(
  status: OverlayPatternSignal["patternStatus"],
  tradeable: boolean,
): { label: string; className: string } {
  if (!tradeable) {
    return { label: "CONTEXT", className: "bg-orange-800 text-orange-100" };
  }
  if (status === "forming" || status === "breakout_watch") {
    return { label: "Awaiting close", className: "bg-blue-800" };
  }
  return { label: "Developed", className: "bg-emerald-800" };
}

export function liveCryptoLiferReason(
  livePrice: number | null,
  sma21: number | null,
  sma200: number | null,
  fallback: string,
): string {
  if (
    livePrice == null ||
    sma21 == null ||
    sma200 == null ||
    !Number.isFinite(livePrice) ||
    !Number.isFinite(sma21) ||
    !Number.isFinite(sma200)
  ) {
    return fallback;
  }
  return describeCryptoLiferContext(livePrice, sma21, sma200).reason;
}
