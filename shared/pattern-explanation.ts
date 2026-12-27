export type PatternExplanation = {
  whyDetected: string;
  invalidation: string;
  risks: string;
};

export type PatternExplanationInput = {
  patternName: string;
  bias: "bullish" | "bearish" | "neutral";
  patternStatus: "forming" | "developed" | "breakout_watch" | string;
  timeframe?: string;
  counterTrend?: boolean;
  volumeConfirmed?: boolean;
  marketBiasLabel?: string;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
};

function fmt(n: number | undefined): string {
  if (!(n != null && Number.isFinite(n) && n > 0)) return "";
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(2);
  return n.toFixed(4);
}

/** Deterministic trade explanation from scanner geometry (no LLM required). */
export function explainDetectedPattern(input: PatternExplanationInput): PatternExplanation {
  const tf = input.timeframe || "this timeframe";
  const name = input.patternName || "pattern";
  const bull = input.bias === "bullish";
  const bear = input.bias === "bearish";
  const dir = bull ? "bullish" : bear ? "bearish" : "neutral";
  const stop = fmt(input.stopLoss);
  const entry = fmt(input.entryPrice);
  const target = fmt(input.takeProfit);

  const statusBit =
    input.patternStatus === "developed"
      ? `A ${tf} close already printed through the trigger, so the structure is developed — chasing the wick is optional, not required.`
      : input.patternStatus === "breakout_watch"
        ? `Price is testing the trigger on ${tf}. A close beyond it would complete the break; a rejection would leave it as a watch only.`
        : `The ${name} is still forming on ${tf}. The scanner marked the geometry; it is not a filled breakout.`;

  const volumeBit = input.volumeConfirmed
    ? "Volume in the coil is softer than the impulse, which matches a flag-style pause."
    : "Volume did not confirm a clean pause, so this can be noise rather than a coiled continuation.";

  const trendBit = input.counterTrend
    ? "This structure leans against the 21/200 SMA trend, so it is not a Crypto Lifer trade — a rising wedge into a pump is not a short."
    : input.marketBiasLabel
      ? `Trend context: ${input.marketBiasLabel}`
      : "Trend is read from the 21 and 200 SMAs on USDT candles.";

  const whyDetected = [
    `Detected a ${dir} ${name} because swing structure on ${tf} matches that pattern's geometry.`,
    statusBit,
    volumeBit,
    trendBit,
  ].join(" ");

  const invalidation = stop
    ? `Invalid if a ${tf} close ${bull ? "back below" : bear ? "back above" : "through"} the stop at ${stop}${entry ? ` (entry ${entry})` : ""}. A wick through the level is not enough; the close is.`
    : `Invalid if a ${tf} close reverses through the pattern boundary and the structure no longer prints higher lows (longs) or lower highs (shorts).`;

  const liq = target
    ? `Projected target ${target} is one pattern height and is not a promise.`
    : "There is no completed measured-move target yet.";

  const risks = [
    "Pattern recognition can be wrong, late, or stop-hunted before the close.",
    input.counterTrend ? "Counter-trend entries face the higher-timeframe flow." : "Even with-trend flags fail when the impulse was a one-candle spike.",
    liq,
    "Fees, spread, and slippage cut the printed reward:risk. Size from the stop, not from conviction.",
  ].join(" ");

  return { whyDetected, invalidation, risks };
}
