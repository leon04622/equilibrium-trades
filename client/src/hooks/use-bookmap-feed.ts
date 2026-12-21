import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildHeatmapFromSnapshots,
  detectLargeRestingOrders,
  snapshotFromLevels,
  type HeatmapCell,
  type HeatmapGridMeta,
  type HeatmapTrade,
  type OrderBookSnapshot,
  type StickyPriceWindow,
} from "@shared/heatmap-grid";
import {
  BOOKMAP_FINE_MS,
  MAX_BOOKMAP_TRADES,
  bookmapIntervalMs,
  coarsenSamples,
  clusterTradesByTime,
  upsertFineSample,
  type BookSample,
  type BookmapIntervalId,
  type ClusteredVolumeDot,
} from "@shared/bookmap-time";

const HL_WS = "wss://api.hyperliquid.xyz/ws";
const POLL_MS = 800;
const LIVE_TICK_MS = 250;

type UseBookmapFeedOptions = {
  coin: string;
  rangePct: number;
  intervalId: BookmapIntervalId;
  paused?: boolean;
  enabled?: boolean;
  viewWindow?: StickyPriceWindow | null;
};

export function useBookmapFeed({
  coin,
  rangePct,
  intervalId,
  paused = false,
  enabled = true,
  viewWindow = null,
}: UseBookmapFeedOptions) {
  const [connected, setConnected] = useState(false);
  const [heatmap, setHeatmap] = useState<HeatmapCell[][]>([]);
  const [meta, setMeta] = useState<HeatmapGridMeta | null>(null);
  const [largeOrders, setLargeOrders] = useState<HeatmapTrade[]>([]);
  const [recentTrades, setRecentTrades] = useState<HeatmapTrade[]>([]);
  const [volumeDots, setVolumeDots] = useState<ClusteredVolumeDot[]>([]);
  const [midPrice, setMidPrice] = useState(0);
  const [feedSource, setFeedSource] = useState<"hyperliquid" | "rest" | "idle">("idle");
  const [liveBids, setLiveBids] = useState<OrderBookSnapshot["bids"]>([]);
  const [liveAsks, setLiveAsks] = useState<OrderBookSnapshot["asks"]>([]);

  const samplesRef = useRef<BookSample[]>([]);
  const liveRef = useRef<OrderBookSnapshot | null>(null);
  const tradesRef = useRef<HeatmapTrade[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const hlLiveRef = useRef(false);
  const rebuildTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stickyRef = useRef<StickyPriceWindow | null>(null);
  const rangePctRef = useRef(rangePct);
  rangePctRef.current = rangePct;
  const viewWindowRef = useRef<StickyPriceWindow | null>(viewWindow);
  viewWindowRef.current = viewWindow;
  const intervalIdRef = useRef(intervalId);
  intervalIdRef.current = intervalId;

  const rebuild = useCallback(() => {
    const live = liveRef.current;
    if (live) {
      setLiveBids(live.bids);
      setLiveAsks(live.asks);
    }

    const intervalMs = bookmapIntervalMs(intervalIdRef.current);
    const samples = samplesRef.current;
    const coarse = coarsenSamples(samples, intervalMs);
    const snaps: OrderBookSnapshot[] = coarse.map((s) => ({
      timestamp: s.timestamp,
      bids: s.bids,
      asks: s.asks,
    }));
    if (live) {
      const liveBucket = Math.floor(live.timestamp / intervalMs) * intervalMs;
      const last = snaps[snaps.length - 1];
      const liveSnap = { ...live, timestamp: liveBucket };
      if (last && last.timestamp === liveBucket) snaps[snaps.length - 1] = liveSnap;
      else snaps.push(liveSnap);
    }

    const override = viewWindowRef.current;
    const { heatmap: grid, meta: gridMeta } = buildHeatmapFromSnapshots(
      snaps,
      rangePctRef.current,
      override ? null : stickyRef.current,
      override,
    );
    if (gridMeta && !override) {
      stickyRef.current = { minPrice: gridMeta.minPrice, maxPrice: gridMeta.maxPrice };
    }
    setHeatmap(grid);
    setMeta(gridMeta);
    setMidPrice(gridMeta?.midPrice ?? 0);
    setLargeOrders(detectLargeRestingOrders(snaps));
    const trades = tradesRef.current;
    setRecentTrades(trades.slice(-80));
    setVolumeDots(clusterTradesByTime(trades, intervalMs));
  }, []);

  const scheduleRebuild = useCallback(() => {
    if (rebuildTimerRef.current) return;
    rebuildTimerRef.current = setTimeout(() => {
      rebuildTimerRef.current = null;
      rebuild();
    }, 80);
  }, [rebuild]);

  const ingestSnapshot = useCallback(
    (snapshot: OrderBookSnapshot) => {
      liveRef.current = snapshot;
      samplesRef.current = upsertFineSample(samplesRef.current, snapshot);
      scheduleRebuild();
    },
    [scheduleRebuild],
  );

  const pushTrade = useCallback(
    (trade: HeatmapTrade) => {
      tradesRef.current.push(trade);
      if (tradesRef.current.length > MAX_BOOKMAP_TRADES) {
        tradesRef.current = tradesRef.current.slice(-MAX_BOOKMAP_TRADES);
      }
      scheduleRebuild();
    },
    [scheduleRebuild],
  );

  useEffect(() => {
    if (!enabled || paused) return;

    samplesRef.current = [];
    tradesRef.current = [];
    liveRef.current = null;
    stickyRef.current = null;
    setHeatmap([]);
    setMeta(null);
    setLiveBids([]);
    setLiveAsks([]);
    setVolumeDots([]);
    setFeedSource("idle");

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (cancelled) return;
      const ws = new WebSocket(HL_WS);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        hlLiveRef.current = true;
        setConnected(true);
        setFeedSource("hyperliquid");
        ws.send(
          JSON.stringify({
            method: "subscribe",
            subscription: { type: "l2Book", coin, nLevels: 100 },
          }),
        );
        ws.send(
          JSON.stringify({
            method: "subscribe",
            subscription: { type: "trades", coin },
          }),
        );
      };

      ws.onmessage = (event) => {
        if (cancelled || paused) return;
        try {
          const msg = JSON.parse(event.data as string);
          const channel = msg.channel as string | undefined;
          const data = msg.data;

          if (channel === "l2Book" && data?.levels) {
            const snap = snapshotFromLevels(data.levels as unknown[][]);
            if (snap) ingestSnapshot(snap);
            return;
          }

          if (channel === "trades") {
            const list = Array.isArray(data) ? data : [data];
            for (const t of list) {
              const px = parseFloat(t.px || "0");
              const sz = parseFloat(t.sz || "0");
              if (px <= 0 || sz <= 0) continue;
              const sideRaw = String(t.side || "").toUpperCase();
              const side: HeatmapTrade["side"] =
                sideRaw === "B" || sideRaw === "BID" || sideRaw === "BUY" ? "bid" : "ask";
              pushTrade({
                price: px,
                size: sz,
                side,
                timestamp: typeof t.time === "number" ? t.time : Date.now(),
              });
            }
          }
        } catch {
          /* ignore */
        }
      };

      ws.onclose = () => {
        if (cancelled) return;
        hlLiveRef.current = false;
        setConnected(false);
        setFeedSource("idle");
        reconnectTimer = setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    const liveTick = setInterval(() => {
      if (cancelled || paused) return;
      const live = liveRef.current;
      if (!live) return;
      ingestSnapshot({
        timestamp: Date.now(),
        bids: live.bids,
        asks: live.asks,
      });
    }, Math.min(LIVE_TICK_MS, BOOKMAP_FINE_MS));

    return () => {
      clearInterval(liveTick);
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (rebuildTimerRef.current) {
        clearTimeout(rebuildTimerRef.current);
        rebuildTimerRef.current = null;
      }
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
    };
  }, [coin, enabled, paused, ingestSnapshot, pushTrade]);

  useEffect(() => {
    if (!enabled || paused) return;

    let active = true;
    const poll = async () => {
      if (!active) return;
      if (hlLiveRef.current && samplesRef.current.length > 2) return;

      try {
        const res = await fetch(`/api/hyperliquid/orderbook/${coin}`);
        if (!res.ok) return;
        const body = await res.json();
        const snap = snapshotFromLevels(body.levels as unknown[][]);
        if (snap) {
          ingestSnapshot(snap);
          if (!hlLiveRef.current) setFeedSource("rest");
          setConnected(true);
        }
      } catch {
        /* ignore */
      }
    };

    poll();
    const id = setInterval(poll, POLL_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [coin, enabled, paused, ingestSnapshot]);

  useEffect(() => {
    rebuild();
  }, [rangePct, intervalId, viewWindow?.minPrice, viewWindow?.maxPrice, rebuild]);

  return {
    connected,
    feedSource,
    heatmap,
    meta,
    largeOrders,
    recentTrades,
    volumeDots,
    midPrice,
    liveBids,
    liveAsks,
  };
}
