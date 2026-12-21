/**
 * Pre-trade risk estimates for the order ticket.
 * Fees are Hyperliquid-typical (taker + builder), not a guarantee of your tier.
 */

/** Typical HL perp taker fee (decimal). */
export const HL_TAKER_FEE = 0.00035;
/** Equilibrium builder fee (0.03%). */
export const HL_BUILDER_FEE = 0.0003;
/** Typical market impact, not the 2% protective limit used on IOC orders. */
export const TYPICAL_SLIPPAGE = 0.0005;
/** Protective limit used on live market orders (`placeOrder` slippage). */
export const MARKET_PROTECTIVE_SLIPPAGE = 0.02;

export type PretradeRiskInput = {
  side: "long" | "short";
  size: number;
  entryPrice: number;
  leverage: number;
  stopLoss?: number | null;
  isSpot?: boolean;
  isMarket?: boolean;
};

export type PretradeRisk = {
  notional: number;
  leverage: number;
  margin: number;
  potentialLoss: number | null;
  potentialLossPctOfMargin: number | null;
  entryFee: number;
  roundTripFee: number;
  typicalSlippageUsd: number;
  maxMarketSlippageUsd: number;
  liquidationHint: string;
};

export function computePretradeRisk(input: PretradeRiskInput): PretradeRisk | null {
  const size = input.size;
  const entry = input.entryPrice;
  const lev = Math.max(1, input.leverage || 1);
  if (!(size > 0) || !(entry > 0)) return null;

  const notional = size * entry;
  const isSpot = Boolean(input.isSpot);
  const margin = isSpot ? notional : notional / lev;
  const feeRate = HL_TAKER_FEE + HL_BUILDER_FEE;
  const entryFee = notional * feeRate;
  const roundTripFee = notional * feeRate * 2;
  const typicalSlippageUsd = input.isMarket === false ? 0 : notional * TYPICAL_SLIPPAGE;
  const maxMarketSlippageUsd = input.isMarket === false ? 0 : notional * MARKET_PROTECTIVE_SLIPPAGE;

  let potentialLoss: number | null = null;
  let potentialLossPctOfMargin: number | null = null;
  const sl = input.stopLoss;
  if (sl != null && Number.isFinite(sl) && sl > 0) {
    potentialLoss =
      input.side === "long" ? size * (entry - sl) : size * (sl - entry);
    if (potentialLoss < 0) potentialLoss = 0;
    potentialLoss += entryFee + typicalSlippageUsd;
    potentialLossPctOfMargin = margin > 0 ? (potentialLoss / margin) * 100 : null;
  }

  const liquidationHint = isSpot
    ? "Spot has no liquidation; you can still lose the full notional if the token goes to zero."
    : `At ${lev}x, a ${(100 / lev).toFixed(1)}% move against you can liquidate the position before your stop fills.`;

  return {
    notional,
    leverage: isSpot ? 1 : lev,
    margin,
    potentialLoss,
    potentialLossPctOfMargin,
    entryFee,
    roundTripFee,
    typicalSlippageUsd,
    maxMarketSlippageUsd,
    liquidationHint,
  };
}

export function formatUsd(n: number): string {
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1000) return `${sign}$${abs.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  return `${sign}$${abs.toFixed(2)}`;
}
