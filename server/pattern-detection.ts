import type { MarketCondition } from "@shared/schema";
import { getOpenAIOrNull } from "./openai-client";
import { calculateStrategySMA } from "./sma-detection";
import { getBinanceUsdtCandles } from "./binance-usdt-candles";

interface DetectedPatternResult {
  patternId: string;
  patternName: string;
  type: "continuation" | "reversal";
  direction: "bullish" | "bearish" | "neutral";
  confidence: number;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  description: string;
}

function calculateSmaFromPrices(prices: number[], period: number): number | null {
  if (prices.length < period) return null;
  let sum = 0;
  for (let i = prices.length - period; i < prices.length; i++) sum += prices[i]!;
  return sum / period;
}

function buildSmaTrendSummary(prices: number[]): string {
  const sma21 = calculateSmaFromPrices(prices, 21);
  const sma200 = calculateSmaFromPrices(prices, 200);
  if (sma21 == null || sma200 == null) {
    return "There is not enough USDT history to confirm the 21/200 SMA trend, so do not assume a bullish or bearish bias.";
  }

  const delta = sma21 - sma200;
  const threshold = Math.max(Math.abs(sma200) * 0.0005, 1e-9);
  if (delta > threshold) {
    return `The 21 SMA is above the 200 SMA (${sma21.toFixed(2)} vs ${sma200.toFixed(2)}) on Binance USDT, suggesting bullish trend context.`;
  }
  if (delta < -threshold) {
    return `The 21 SMA is below the 200 SMA (${sma21.toFixed(2)} vs ${sma200.toFixed(2)}) on Binance USDT, suggesting bearish trend context.`;
  }
  return `The 21 SMA is very close to the 200 SMA (${sma21.toFixed(2)} vs ${sma200.toFixed(2)}) on Binance USDT, suggesting neutral trend context.`;
}

const PATTERN_DETECTION_PROMPT = `You are an expert technical analyst specializing in chart pattern recognition. Analyze the given market data and identify any trading patterns that may be forming or confirmed.

Focus on these patterns (use EXACTLY these pattern IDs):
- bull-flag (Bull Flag)
- bear-flag (Bear Flag)
- ascending-triangle (Ascending Triangle)
- descending-triangle (Descending Triangle)
- symmetrical-triangle (Symmetrical Triangle)
- pennant (Pennant)
- cup-and-handle (Cup and Handle)
- head-and-shoulders (Head and Shoulders)
- inverse-head-and-shoulders (Inverse Head and Shoulders)
- double-top (Double Top)
- double-bottom (Double Bottom)
- triple-top (Triple Top)
- triple-bottom (Triple Bottom)
- diamond (Diamond Pattern)
- rising-wedge (Rising Wedge — bearish resolution bias: both boundaries slope up; break usually down)
- falling-wedge (Falling Wedge — bullish resolution bias: both boundaries slope down; break usually up)
- rounding-bottom (Rounding Bottom)
- bullish-engulfing (Bullish Engulfing)
- bearish-engulfing (Bearish Engulfing)

For each pattern detected, provide:
1. Pattern ID (MUST be one of the exact IDs listed above like "bull-flag", "ascending-triangle")
2. Pattern name
3. Type (continuation or reversal)
4. Direction (bullish, bearish, or neutral) — MUST match the canonical bias for each pattern ID (e.g. falling-wedge = bullish, rising-wedge = bearish, bull-flag = bullish, bear-flag = bearish, symmetrical-triangle = neutral)
5. Confidence score (0-100)
6. Entry price suggestion (if applicable)
7. Stop loss suggestion (if applicable)
8. Take profit suggestion (if applicable)
9. Brief description of why this pattern was identified

Respond with a JSON array of detected patterns. If no patterns are found, return an empty array.`;

/** Canonical resolution bias for classic chart patterns (overrides model drift). */
function canonicalDirectionForPatternId(patternId: string): "bullish" | "bearish" | "neutral" {
  switch (patternId) {
    case "bull-flag":
    case "ascending-triangle":
    case "cup-and-handle":
    case "inverse-head-and-shoulders":
    case "double-bottom":
    case "triple-bottom":
    case "rounding-bottom":
    case "bullish-engulfing":
    case "falling-wedge":
      return "bullish";
    case "bear-flag":
    case "descending-triangle":
    case "head-and-shoulders":
    case "double-top":
    case "triple-top":
    case "bearish-engulfing":
    case "rising-wedge":
      return "bearish";
    case "symmetrical-triangle":
    case "pennant":
    case "diamond":
      return "neutral";
    default:
      return "neutral";
  }
}

export async function analyzePatterns(
  symbol: string,
  timeframe: string,
  priceData?: number[]
): Promise<DetectedPatternResult[]> {
  try {
    const openai = getOpenAIOrNull();
    if (!openai) {
      return [];
    }
    const coin = normalizeMarketCoin(symbol);
    const usdt = coin
      ? await getBinanceUsdtCandles(coin, timeframe || "1m", 400)
      : [];
    const closes = usdt.length
      ? usdt.map((c) => parseFloat(c.c)).filter((n) => Number.isFinite(n))
      : (priceData ?? []);
    if (!closes.length) {
      return [];
    }
    const smaTrendSummary = buildSmaTrendSummary(closes);
    
    const response = await openai.chat.completions.create({
      model: "gpt-5.1",
      messages: [
        { role: "system", content: PATTERN_DETECTION_PROMPT },
        { 
          role: "user", 
          content: `Analyze this Binance USDT market data for ${symbol} on the ${timeframe} timeframe (Crypto Lifer 21/200 SMA context; do not use USDC).

Recent price data (last 50 candles close prices):
${JSON.stringify(closes.slice(-50))}

Current price: ${closes[closes.length - 1]}
High: ${Math.max(...closes.slice(-20))}
Low: ${Math.min(...closes.slice(-20))}

${smaTrendSummary}

Identify any patterns forming or confirmed in this data.`
        }
      ],
      response_format: { type: "json_object" },
      max_completion_tokens: 2048,
    });

    const content = response.choices[0]?.message?.content;
    if (!content) {
      return [];
    }

    const parsed = JSON.parse(content);
    const patterns = parsed.patterns || parsed;
    
    // Valid pattern IDs from our library
    const validPatternIds = [
      "bull-flag", "bear-flag", "ascending-triangle", "descending-triangle",
      "symmetrical-triangle", "pennant", "cup-and-handle", "head-and-shoulders",
      "inverse-head-and-shoulders", "double-top", "double-bottom", "triple-top",
      "triple-bottom", "diamond", "rising-wedge", "falling-wedge", "rounding-bottom",
      "bullish-engulfing", "bearish-engulfing"
    ];

    if (Array.isArray(patterns)) {
      const mappedPatterns: DetectedPatternResult[] = [];
      for (const p of patterns) {
        const rawId = p.patternId || p.pattern_id || "";
        const normalizedId = rawId.toLowerCase().replace(/_/g, "-").replace(/\s+/g, "-");
        const patternId = validPatternIds.includes(normalizedId) ? normalizedId : null;
        
        if (patternId) {
          mappedPatterns.push({
            patternId,
            patternName: p.patternName || p.pattern_name || "Unknown Pattern",
            type: p.type || "continuation",
            direction: canonicalDirectionForPatternId(patternId),
            confidence: Math.min(100, Math.max(0, p.confidence || 50)),
            entryPrice: p.entryPrice || p.entry_price,
            stopLoss: p.stopLoss || p.stop_loss,
            takeProfit: p.takeProfit || p.take_profit,
            description: p.description || "",
          });
        }
      }
      return mappedPatterns;
    }

    return [];
  } catch (error) {
    console.error("Pattern analysis error:", error);
    // Return empty array on error - don't store demo patterns as real detections
    return [];
  }
}

function normalizeMarketCoin(symbol: string): string | null {
  let s = symbol.trim().toUpperCase();
  if (s.includes(":")) s = s.split(":").pop()!;
  s = s.replace(/\/USDT$/i, "").replace(/USDT$/i, "").replace(/\//g, "");
  if (s.startsWith("@")) return null;
  return s || "BTC";
}

const EMPTY_MARKET: MarketCondition = {
  symbol: "",
  currentPrice: 0,
  sma21_1m: 0,
  sma200_1m: 0,
  sma200_5m: 0,
  trend: "neutral",
  crossoverActive: false,
  above5mSma200: false,
};

/** Live SMMA 21/200 from Binance USDT (Crypto Lifer), not Hyperliquid USDC. */
export async function getMarketCondition(symbol: string): Promise<MarketCondition> {
  const coin = normalizeMarketCoin(symbol);
  if (!coin) {
    return { ...EMPTY_MARKET, symbol };
  }

  try {
    const [u1, u5] = await Promise.all([
      getBinanceUsdtCandles(coin, "1m", 250),
      getBinanceUsdtCandles(coin, "5m", 250),
    ]);
    const s1 = calculateStrategySMA(undefined, u1, "1m");
    const s5 = calculateStrategySMA(undefined, u5, "5m");
    if (!s1 || !s5) {
      return { ...EMPTY_MARKET, symbol: coin };
    }

    const currentPrice = s1.price;
    const crossoverActive = s1.sma21 > s1.sma200;
    const above5mSma200 = currentPrice > s5.sma200;

    let trend: "bullish" | "bearish" | "neutral";
    if (crossoverActive && above5mSma200) trend = "bullish";
    else if (!crossoverActive && !above5mSma200) trend = "bearish";
    else trend = "neutral";

    return {
      symbol: coin,
      currentPrice,
      sma21_1m: s1.sma21,
      sma200_1m: s1.sma200,
      sma200_5m: s5.sma200,
      trend,
      crossoverActive,
      above5mSma200,
    };
  } catch (e) {
    console.error("[getMarketCondition]", coin, e);
    return { ...EMPTY_MARKET, symbol: coin };
  }
}
