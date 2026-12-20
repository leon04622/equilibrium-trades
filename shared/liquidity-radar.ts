export type BookSide = "bid" | "ask";

export type BookLevel = {
  price: number;
  size: number;
  side: BookSide;
};

export type AggressorTrade = {
  price: number;
  size: number;
  side: BookSide;
  timestamp: number;
};

export type VenueFunding = {
  hyperliquidFunding: number | null;
  hyperliquidOpenInterest: number | null;
  hyperliquidPremium: number | null;
  binanceOpenInterest: number | null;
  binanceFunding: number | null;
  binanceLongShortRatio: number | null;
  binanceTakerBuySellRatio: number | null;
};

export type LiquidityWall = {
  price: number;
  size: number;
  side: BookSide;
  distanceBps: number;
  multipleOfMedian: number;
  status: "resting" | "thinning" | "imminent" | "pulled";
  sizeChangePct: number | null;
};

export type SqueezeBias = "short_squeeze" | "long_squeeze" | "balanced";

export type RadarEvent = {
  kind: "ask_sweep" | "bid_sweep" | "short_squeeze" | "long_squeeze" | "pull";
  title: string;
  detail: string;
  price: number | null;
  confidence: number;
  urgency: "now" | "soon" | "watch";
};

export type LiquidityRadarReport = {
  mid: number;
  walls: LiquidityWall[];
  nearestBidWall: LiquidityWall | null;
  nearestAskWall: LiquidityWall | null;
  squeeze: SqueezeBias;
  squeezeScore: number;
  events: RadarEvent[];
  summary: string;
};

export type LiquidityRadarPayload = {
  coin: string;
  updatedAt: number;
  sources: {
    hyperliquid: boolean;
    binance: boolean;
    bybit: boolean;
    okx: boolean;
  };
  venue: VenueFunding;
  report: LiquidityRadarReport;
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function distanceBps(price: number, mid: number): number {
  if (mid <= 0) return 0;
  return ((price - mid) / mid) * 10_000;
}

export function detectWalls(
  levels: BookLevel[],
  mid: number,
  wallMultiple = 3,
): LiquidityWall[] {
  const sizes = levels.map((l) => l.size).filter((s) => s > 0);
  const med = median(sizes);
  if (med <= 0) return [];

  const walls: LiquidityWall[] = [];
  for (const level of levels) {
    const multiple = level.size / med;
    if (multiple < wallMultiple) continue;
    walls.push({
      price: level.price,
      size: level.size,
      side: level.side,
      distanceBps: distanceBps(level.price, mid),
      multipleOfMedian: multiple,
      status: "resting",
      sizeChangePct: null,
    });
  }

  walls.sort((a, b) => Math.abs(a.distanceBps) - Math.abs(b.distanceBps));
  return walls.slice(0, 16);
}

function findMatchingWall(
  wall: LiquidityWall,
  previous: LiquidityWall[],
  priceTolBps: number,
): LiquidityWall | undefined {
  return previous.find(
    (p) =>
      p.side === wall.side &&
      Math.abs(distanceBps(p.price, wall.price)) <= priceTolBps,
  );
}

export function annotateWallEvolution(
  current: LiquidityWall[],
  previous: LiquidityWall[],
  imminentBps = 12,
): LiquidityWall[] {
  const annotated = current.map((wall) => {
    const prior = findMatchingWall(wall, previous, 4);
    let sizeChangePct: number | null = null;
    let status: LiquidityWall["status"] = "resting";
    if (prior && prior.size > 0) {
      sizeChangePct = ((wall.size - prior.size) / prior.size) * 100;
      if (sizeChangePct <= -18) status = "thinning";
    }
    if (Math.abs(wall.distanceBps) <= imminentBps && (status === "thinning" || Math.abs(wall.distanceBps) <= 6)) {
      status = "imminent";
    }
    return { ...wall, sizeChangePct, status };
  });

  const pulled: LiquidityWall[] = [];
  for (const prior of previous) {
    const still = findMatchingWall(prior, current, 4);
    if (!still && Math.abs(prior.distanceBps) < 80) {
      pulled.push({ ...prior, status: "pulled", sizeChangePct: -100 });
    }
  }

  return [...annotated, ...pulled].slice(0, 20);
}

function tradePressure(trades: AggressorTrade[], mid: number): { buy: number; sell: number } {
  let buy = 0;
  let sell = 0;
  const cutoff = Date.now() - 30_000;
  for (const t of trades) {
    if (t.timestamp < cutoff) continue;
    if (Math.abs(distanceBps(t.price, mid)) > 40) continue;
    if (t.side === "bid") buy += t.size;
    else sell += t.size;
  }
  return { buy, sell };
}

export function scoreSqueeze(venue: VenueFunding, pressure: { buy: number; sell: number }): {
  bias: SqueezeBias;
  score: number;
} {
  let shortScore = 0;
  let longScore = 0;

  const hlFunding = venue.hyperliquidFunding;
  if (hlFunding != null) {
    if (hlFunding < -0.00005) shortScore += 2;
    else if (hlFunding < 0) shortScore += 1;
    if (hlFunding > 0.00005) longScore += 2;
    else if (hlFunding > 0) longScore += 1;
  }

  const bnFunding = venue.binanceFunding;
  if (bnFunding != null) {
    if (bnFunding < -0.00005) shortScore += 1;
    if (bnFunding > 0.00005) longScore += 1;
  }

  const lsr = venue.binanceLongShortRatio;
  if (lsr != null) {
    if (lsr < 0.9) shortScore += 2;
    else if (lsr < 1) shortScore += 1;
    if (lsr > 1.15) longScore += 2;
    else if (lsr > 1) longScore += 1;
  }

  const taker = venue.binanceTakerBuySellRatio;
  if (taker != null) {
    if (taker > 1.15) shortScore += 1;
    if (taker < 0.87) longScore += 1;
  }

  const total = pressure.buy + pressure.sell;
  if (total > 0) {
    const buyShare = pressure.buy / total;
    if (buyShare > 0.62) shortScore += 1;
    if (buyShare < 0.38) longScore += 1;
  }

  const delta = shortScore - longScore;
  if (delta >= 2) return { bias: "short_squeeze", score: Math.min(1, delta / 7) };
  if (delta <= -2) return { bias: "long_squeeze", score: Math.min(1, Math.abs(delta) / 7) };
  return { bias: "balanced", score: 0 };
}

function confidenceFromWall(wall: LiquidityWall): number {
  const closeness = Math.max(0, 1 - Math.abs(wall.distanceBps) / 25);
  const sizeBoost = Math.min(1, wall.multipleOfMedian / 8);
  const thinBoost = wall.status === "imminent" ? 0.25 : wall.status === "thinning" ? 0.15 : 0;
  return Math.min(0.97, 0.25 + closeness * 0.45 + sizeBoost * 0.25 + thinBoost);
}

export function buildLiquidityRadar(input: {
  mid: number;
  bids: BookLevel[];
  asks: BookLevel[];
  previousWalls?: LiquidityWall[];
  trades?: AggressorTrade[];
  venue: VenueFunding;
}): LiquidityRadarReport {
  const { mid, venue } = input;
  const levels = [
    ...input.bids.map((l) => ({ ...l, side: "bid" as const })),
    ...input.asks.map((l) => ({ ...l, side: "ask" as const })),
  ];
  const rawWalls = detectWalls(levels, mid);
  const walls = annotateWallEvolution(rawWalls, input.previousWalls ?? []);
  const liveWalls = walls.filter((w) => w.status !== "pulled");
  const nearestBidWall =
    liveWalls.filter((w) => w.side === "bid").sort((a, b) => b.price - a.price)[0] ?? null;
  const nearestAskWall =
    liveWalls.filter((w) => w.side === "ask").sort((a, b) => a.price - b.price)[0] ?? null;

  const pressure = tradePressure(input.trades ?? [], mid);
  const squeeze = scoreSqueeze(venue, pressure);

  const events: RadarEvent[] = [];

  if (nearestAskWall && (nearestAskWall.status === "imminent" || nearestAskWall.status === "thinning")) {
    events.push({
      kind: "ask_sweep",
      title: "Ask liquidity sweep",
      detail: `Offers at ${nearestAskWall.price} are ${nearestAskWall.status} (${Math.abs(nearestAskWall.distanceBps).toFixed(1)} bps above mid).`,
      price: nearestAskWall.price,
      confidence: confidenceFromWall(nearestAskWall),
      urgency: nearestAskWall.status === "imminent" ? "now" : "soon",
    });
  }

  if (nearestBidWall && (nearestBidWall.status === "imminent" || nearestBidWall.status === "thinning")) {
    events.push({
      kind: "bid_sweep",
      title: "Bid liquidity sweep",
      detail: `Bids at ${nearestBidWall.price} are ${nearestBidWall.status} (${Math.abs(nearestBidWall.distanceBps).toFixed(1)} bps below mid).`,
      price: nearestBidWall.price,
      confidence: confidenceFromWall(nearestBidWall),
      urgency: nearestBidWall.status === "imminent" ? "now" : "soon",
    });
  }

  for (const pulled of walls.filter((w) => w.status === "pulled").slice(0, 3)) {
    events.push({
      kind: "pull",
      title: `${pulled.side === "ask" ? "Offer" : "Bid"} wall pulled`,
      detail: `Resting size at ${pulled.price} vanished without remaining on the book.`,
      price: pulled.price,
      confidence: 0.55,
      urgency: "watch",
    });
  }

  if (squeeze.bias === "short_squeeze") {
    events.push({
      kind: "short_squeeze",
      title: "Short squeeze watch",
      detail: "Crowded shorts (negative funding / low long-short ratio) with buy pressure into offers.",
      price: nearestAskWall?.price ?? null,
      confidence: squeeze.score,
      urgency: squeeze.score > 0.55 ? "soon" : "watch",
    });
  }

  if (squeeze.bias === "long_squeeze") {
    events.push({
      kind: "long_squeeze",
      title: "Long squeeze watch",
      detail: "Crowded longs (positive funding / high long-short ratio) with sell pressure into bids.",
      price: nearestBidWall?.price ?? null,
      confidence: squeeze.score,
      urgency: squeeze.score > 0.55 ? "soon" : "watch",
    });
  }

  events.sort((a, b) => {
    const u = { now: 0, soon: 1, watch: 2 };
    return u[a.urgency] - u[b.urgency] || b.confidence - a.confidence;
  });

  const headline = events[0];
  const summary = headline
    ? `${headline.title} — ${headline.detail}`
    : liveWalls[0]
      ? `Largest rest at ${liveWalls[0].price} (${liveWalls[0].side}, ${Math.abs(liveWalls[0].distanceBps).toFixed(1)} bps).`
      : "No concentrated liquidity walls on the visible book.";

  return {
    mid,
    walls,
    nearestBidWall,
    nearestAskWall,
    squeeze: squeeze.bias,
    squeezeScore: squeeze.score,
    events,
    summary,
  };
}
