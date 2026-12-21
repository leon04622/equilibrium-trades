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

export type StopPocket = {
  price: number;
  kind: "sell_stops" | "buy_stops";
  reason: string;
};

export type LiquidityBriefing = {
  push: "up" | "down" | "two-sided";
  squeezeCall: "short_squeeze" | "long_squeeze" | "none";
  headline: string;
  readAloud: string;
  paragraphs: string[];
  sellStopsBelow: StopPocket[];
  buyStopsAbove: StopPocket[];
  watch: string;
  /** True when this call is carried forward so the page does not rewrite every poll. */
  held: boolean;
  heldSince: number;
};

export type SqueezeThesis = {
  squeezeCall: LiquidityBriefing["squeezeCall"];
  heldSince: number;
};

/** Keep a directional read on screen long enough to finish it. */
export const SQUEEZE_HOLD_MS = 60_000;
/** Flip short↔long only after the opposite call has lasted this long. */
export const SQUEEZE_REVERSE_MS = 15_000;
const PUSH_MARGIN = 2;

export type LiquidityRadarReport = {
  mid: number;
  walls: LiquidityWall[];
  nearestBidWall: LiquidityWall | null;
  nearestAskWall: LiquidityWall | null;
  squeeze: SqueezeBias;
  squeezeScore: number;
  events: RadarEvent[];
  summary: string;
  briefing: LiquidityBriefing;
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

export function roundNumberStep(mid: number): number {
  if (mid >= 50_000) return 500;
  if (mid >= 10_000) return 100;
  if (mid >= 1_000) return 50;
  if (mid >= 100) return 10;
  if (mid >= 10) return 1;
  return 0.1;
}

export function nearbyRoundLevels(mid: number, countEachSide = 3): number[] {
  const step = roundNumberStep(mid);
  if (step <= 0 || mid <= 0) return [];
  const base = Math.round(mid / step) * step;
  const out: number[] = [];
  for (let i = -countEachSide; i <= countEachSide; i++) {
    if (i === 0) continue;
    const price = +(base + i * step).toFixed(8);
    if (price > 0) out.push(price);
  }
  return out;
}

function formatLevel(price: number): string {
  if (price >= 1000) return price.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (price >= 1) return price.toFixed(2);
  return price.toFixed(5);
}

export function inferStopPockets(
  mid: number,
  nearestBidWall: LiquidityWall | null,
  nearestAskWall: LiquidityWall | null,
): { sellStopsBelow: StopPocket[]; buyStopsAbove: StopPocket[] } {
  const sellStopsBelow: StopPocket[] = [];
  const buyStopsAbove: StopPocket[] = [];
  const tick = Math.max(mid * 0.00012, roundNumberStep(mid) * 0.01);

  if (nearestBidWall) {
    sellStopsBelow.push({
      price: nearestBidWall.price - Math.max(tick, nearestBidWall.price * 0.00015),
      kind: "sell_stops",
      reason: `Just under the bid wall at ${formatLevel(nearestBidWall.price)} — that is where long stop-losses often rest if the bid is the last defence.`,
    });
  }
  if (nearestAskWall) {
    buyStopsAbove.push({
      price: nearestAskWall.price + Math.max(tick, nearestAskWall.price * 0.00015),
      kind: "buy_stops",
      reason: `Just over the offer wall at ${formatLevel(nearestAskWall.price)} — shorts' buy-stops often sit a tick beyond that size.`,
    });
  }

  for (const round of nearbyRoundLevels(mid, 2)) {
    if (round < mid && sellStopsBelow.length < 3) {
      sellStopsBelow.push({
        price: round - Math.max(tick, round * 0.0001),
        kind: "sell_stops",
        reason: `Round ${formatLevel(round)} below: a common magnet for long stop-losses and liquidation clustering.`,
      });
    }
    if (round > mid && buyStopsAbove.length < 3) {
      buyStopsAbove.push({
        price: round + Math.max(tick, round * 0.0001),
        kind: "buy_stops",
        reason: `Round ${formatLevel(round)} above: a common magnet for short stop-losses if offers get lifted.`,
      });
    }
  }

  sellStopsBelow.sort((a, b) => b.price - a.price);
  buyStopsAbove.sort((a, b) => a.price - b.price);
  return {
    sellStopsBelow: sellStopsBelow.slice(0, 3),
    buyStopsAbove: buyStopsAbove.slice(0, 3),
  };
}

/** While the thesis is held, keep the last readable copy instead of rewriting magnets. */
export function freezeHeldBriefing(
  next: LiquidityBriefing,
  previous: LiquidityBriefing | null | undefined,
): LiquidityBriefing {
  if (!next.held || !previous || previous.squeezeCall !== next.squeezeCall) return next;
  return {
    ...next,
    push: previous.push,
    headline: previous.headline,
    readAloud: previous.readAloud,
    paragraphs: previous.paragraphs,
    sellStopsBelow: previous.sellStopsBelow,
    buyStopsAbove: previous.buyStopsAbove,
    watch: previous.watch,
  };
}

export function shouldReplaceHeldRead(
  current: Pick<LiquidityBriefing, "squeezeCall" | "headline">,
  incoming: Pick<LiquidityBriefing, "squeezeCall" | "headline">,
  heldForMs: number,
): boolean {
  if (incoming.squeezeCall === current.squeezeCall && incoming.headline === current.headline) return false;
  if (current.squeezeCall === "none" && incoming.squeezeCall !== "none") return true;
  const reversed =
    (current.squeezeCall === "short_squeeze" && incoming.squeezeCall === "long_squeeze") ||
    (current.squeezeCall === "long_squeeze" && incoming.squeezeCall === "short_squeeze");
  if (reversed && heldForMs >= SQUEEZE_REVERSE_MS) return true;
  return heldForMs >= SQUEEZE_HOLD_MS;
}

export function holdSqueezeThesis(
  rawCall: LiquidityBriefing["squeezeCall"],
  previous: SqueezeThesis | null | undefined,
  now = Date.now(),
): SqueezeThesis & { held: boolean } {
  if (!previous) return { squeezeCall: rawCall, heldSince: now, held: false };
  if (rawCall === previous.squeezeCall) {
    return { squeezeCall: rawCall, heldSince: previous.heldSince, held: true };
  }
  if (previous.squeezeCall === "none" && rawCall !== "none") {
    return { squeezeCall: rawCall, heldSince: now, held: false };
  }
  const heldFor = now - previous.heldSince;
  const reversed =
    (previous.squeezeCall === "short_squeeze" && rawCall === "long_squeeze") ||
    (previous.squeezeCall === "long_squeeze" && rawCall === "short_squeeze");
  if (reversed && heldFor >= SQUEEZE_REVERSE_MS) {
    return { squeezeCall: rawCall, heldSince: now, held: false };
  }
  if (heldFor >= SQUEEZE_HOLD_MS) {
    return { squeezeCall: rawCall, heldSince: now, held: false };
  }
  return { squeezeCall: previous.squeezeCall, heldSince: previous.heldSince, held: true };
}

function thinBonus(wall: LiquidityWall | null): boolean {
  return wall?.status === "thinning" || wall?.status === "imminent" || wall?.status === "pulled";
}

export function scorePush(input: {
  nearestBidWall: LiquidityWall | null;
  nearestAskWall: LiquidityWall | null;
  squeeze: SqueezeBias;
  squeezeScore: number;
  events: RadarEvent[];
}): { up: number; down: number; push: LiquidityBriefing["push"] } {
  const { nearestBidWall, nearestAskWall, squeeze, squeezeScore, events } = input;
  const askDist = nearestAskWall ? Math.abs(nearestAskWall.distanceBps) : 999;
  const bidDist = nearestBidWall ? Math.abs(nearestBidWall.distanceBps) : 999;
  const askThin = thinBonus(nearestAskWall);
  const bidThin = thinBonus(nearestBidWall);

  let up = 0;
  let down = 0;
  if (squeeze === "short_squeeze") up += 2 + squeezeScore;
  if (squeeze === "long_squeeze") down += 2 + squeezeScore;

  if (askThin && bidThin) {
    const askEaten = nearestAskWall?.sizeChangePct ?? 0;
    const bidEaten = nearestBidWall?.sizeChangePct ?? 0;
    if (askEaten <= bidEaten - 12) up += 1.5;
    else if (bidEaten <= askEaten - 12) down += 1.5;
    else if (askDist + 1.5 < bidDist) up += 0.6;
    else if (bidDist + 1.5 < askDist) down += 0.6;
  } else {
    if (askThin) up += 1.5;
    if (bidThin) down += 1.5;
  }

  if (nearestBidWall && !bidThin && bidDist < askDist) up += 0.8;
  if (nearestAskWall && !askThin && askDist < bidDist) down += 0.8;

  const askSweep = events.some((e) => e.kind === "ask_sweep");
  const bidSweep = events.some((e) => e.kind === "bid_sweep");
  if (askSweep && !bidSweep) up += 1;
  if (bidSweep && !askSweep) down += 1;

  const push: LiquidityBriefing["push"] =
    up - down >= PUSH_MARGIN ? "up" : down - up >= PUSH_MARGIN ? "down" : "two-sided";
  return { up, down, push };
}

export function buildLiquidityBriefing(input: {
  mid: number;
  walls: LiquidityWall[];
  nearestBidWall: LiquidityWall | null;
  nearestAskWall: LiquidityWall | null;
  squeeze: SqueezeBias;
  squeezeScore: number;
  events: RadarEvent[];
  previousThesis?: SqueezeThesis | null;
  now?: number;
}): LiquidityBriefing {
  const { mid, nearestBidWall, nearestAskWall, squeeze, squeezeScore, events } = input;
  const now = input.now ?? Date.now();
  const pockets = inferStopPockets(mid, nearestBidWall, nearestAskWall);
  const { push: rawPush } = scorePush({
    nearestBidWall,
    nearestAskWall,
    squeeze,
    squeezeScore,
    events,
  });

  const magnetUp = pockets.buyStopsAbove[0]?.price ?? nearestAskWall?.price ?? null;
  const magnetDown = pockets.sellStopsBelow[0]?.price ?? nearestBidWall?.price ?? null;

  const rawCall: LiquidityBriefing["squeezeCall"] =
    rawPush === "up" ? "short_squeeze" : rawPush === "down" ? "long_squeeze" : "none";
  const held = holdSqueezeThesis(rawCall, input.previousThesis, now);
  const squeezeCall = held.squeezeCall;
  const push: LiquidityBriefing["push"] =
    squeezeCall === "short_squeeze" ? "up" : squeezeCall === "long_squeeze" ? "down" : "two-sided";
  const askThin = thinBonus(nearestAskWall);
  const bidThin = thinBonus(nearestBidWall);

  const headline =
    squeezeCall === "short_squeeze" && magnetUp != null
      ? `Short squeeze — likely push UP toward ${formatLevel(magnetUp)}`
      : squeezeCall === "long_squeeze" && magnetDown != null
        ? `Long squeeze — likely push DOWN toward ${formatLevel(magnetDown)}`
        : "No clean squeeze — two-sided hunt";

  const readAloud =
    squeezeCall === "short_squeeze"
      ? `They're hunting the shorts. Path of least resistance is UP` +
        (magnetUp != null ? ` into ${formatLevel(magnetUp)}` : "") +
        `. Offers ${askThin ? "are thinning" : "are the first supply"}. ` +
        (nearestBidWall ? `As long as the bid at ${formatLevel(nearestBidWall.price)} holds, that squeeze can run. If that bid pulls, the read is dead.` : "If bids pull, stand down.")
      : squeezeCall === "long_squeeze"
        ? `They're hunting the longs. Path of least resistance is DOWN` +
          (magnetDown != null ? ` into ${formatLevel(magnetDown)}` : "") +
          `. Bids ${bidThin ? "are getting eaten" : "are the last defence"}. ` +
          (nearestAskWall ? `As long as offers at ${formatLevel(nearestAskWall.price)} hold, that squeeze can run. If those offers pull and buyers lift, the read is dead.` : "If offers pull, stand down.")
        : `No clean squeeze yet. Liquidity sits on both sides. Wait for a wall to thin or pull before calling the push.`;

  const paragraphs: string[] = [];
  paragraphs.push(
    `Price is ${formatLevel(mid)}. We cannot see private stop-loss tickets. We infer where people are likely to get pushed from resting limit orders, round numbers, and crowding (funding / open interest).`,
  );

  if (nearestBidWall) {
    paragraphs.push(
      `Buyers have resting orders (a bid wall) at ${formatLevel(nearestBidWall.price)}, ${Math.abs(nearestBidWall.distanceBps).toFixed(1)} bps below mid` +
        (nearestBidWall.status === "pulled"
          ? ". That size has already pulled — if it was the last defence, long stops underneath can fire and force a fast move down."
          : nearestBidWall.status === "thinning" || nearestBidWall.status === "imminent"
            ? ". That bid is being eaten. If it breaks, sell-stops under it can cascade and push price down."
            : ". If that bid is real, it can catch price. If it is spoofed and pulls, the path of least resistance is down through the sell-stop pocket."),
    );
  }

  if (nearestAskWall) {
    paragraphs.push(
      `Sellers have resting offers at ${formatLevel(nearestAskWall.price)}, ${Math.abs(nearestAskWall.distanceBps).toFixed(1)} bps above mid` +
        (nearestAskWall.status === "pulled"
          ? ". Offers just vanished. If buyers keep lifting, short buy-stops overhead can fuel a push up."
          : nearestAskWall.status === "thinning" || nearestAskWall.status === "imminent"
            ? ". Those offers are thinning. A lift through them can trip short stops and squeeze price up."
            : ". That is the first real supply. A hold there caps the tape; a break can run stops higher."),
    );
  }

  if (pockets.sellStopsBelow[0]) {
    paragraphs.push(
      `Inferred long stop-losses (sell stops) sit around ${formatLevel(pockets.sellStopsBelow[0].price)}. ${pockets.sellStopsBelow[0].reason}`,
    );
  }
  if (pockets.buyStopsAbove[0]) {
    paragraphs.push(
      `Inferred short stop-losses (buy stops) sit around ${formatLevel(pockets.buyStopsAbove[0].price)}. ${pockets.buyStopsAbove[0].reason}`,
    );
  }

  if (squeeze === "short_squeeze") {
    paragraphs.push(
      "Crowding leans short (negative funding / more shorts than longs). That raises the chance that a push through offers becomes a short squeeze.",
    );
  } else if (squeeze === "long_squeeze") {
    paragraphs.push(
      "Crowding leans long (positive funding / more longs). That raises the chance that a break of the bid becomes a long squeeze downward.",
    );
  }

  const watch =
    push === "up"
      ? `Next 5–15 minutes: if the bid at ${nearestBidWall ? formatLevel(nearestBidWall.price) : "the last defence"} holds, look for a lift into ${magnetUp != null ? formatLevel(magnetUp) : "the next offer"}. If that bid pulls, stand down — the up-push thesis is invalid.`
      : push === "down"
        ? `Next 5–15 minutes: if offers at ${nearestAskWall ? formatLevel(nearestAskWall.price) : "the first supply"} hold, look for a drive into ${magnetDown != null ? formatLevel(magnetDown) : "the next bid"}. If those offers pull and buyers lift, the down-push thesis is invalid.`
        : "Next 5–15 minutes: wait for a wall to thin or pull. Until then, treat both stop pockets as live and do not chase either side.";

  return {
    push,
    squeezeCall,
    headline,
    readAloud,
    paragraphs,
    sellStopsBelow: pockets.sellStopsBelow,
    buyStopsAbove: pockets.buyStopsAbove,
    watch,
    held: held.held,
    heldSince: held.heldSince,
  };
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
  previousThesis?: SqueezeThesis | null;
  previousBriefing?: LiquidityBriefing | null;
  trades?: AggressorTrade[];
  venue: VenueFunding;
  now?: number;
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
  const briefing = freezeHeldBriefing(
    buildLiquidityBriefing({
      mid,
      walls,
      nearestBidWall,
      nearestAskWall,
      squeeze: squeeze.bias,
      squeezeScore: squeeze.score,
      events,
      previousThesis: input.previousThesis,
      now: input.now,
    }),
    input.previousBriefing,
  );
  const summary = briefing.headline + " — " + briefing.paragraphs[0];

  return {
    mid,
    walls,
    nearestBidWall,
    nearestAskWall,
    squeeze: squeeze.bias,
    squeezeScore: squeeze.score,
    events,
    summary,
    briefing,
  };
}
