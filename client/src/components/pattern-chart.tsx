import { useEffect, useRef, useState, memo, useCallback, useMemo, type RefObject } from "react";
import {
  createChart,
  ColorType,
  CrosshairMode,
  CandlestickSeries,
  LineSeries,
  HistogramSeries,
  LineStyle,
  type AutoscaleInfo,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { useTheme } from "@/lib/theme";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@/lib/wallet-context";
import { useTrading } from "@/lib/trading-context";
import { useDemoChartOverlay } from "@/lib/use-demo-chart-overlay";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TrendingUp, TrendingDown, AlertCircle } from "lucide-react";
import { ChartOrderLines } from "@/components/chart-order-lines";
import {
  ChartDrawingProvider,
  ChartDrawingLeftToolbar,
  ChartDrawingCanvas,
  ChartDrawingInteractionLayer,
} from "@/components/chart-drawing-overlay";
import { ChartCandleCountdown } from "@/components/chart-candle-countdown";
import { PatternAiOutline } from "@/components/pattern-ai-outline";
import { EntryPatternPinBar } from "@/components/entry-pattern-pin-bar";
import { useEntryPatternPins } from "@/components/entry-pattern-pins-context";
import { liveSketchIsPinned, type LockedEntryPattern } from "@/lib/entry-pattern-pins";
import { pickFeaturedChartSignals, formatPatternPrice, patternTrendContext, type PatternSketch } from "@shared/pattern-sketch";
import {
  applyLiveCryptoLifer,
  liveCryptoLiferReason,
  overlayHeadline,
  overlayStatusPresentation,
  selectBestSignal,
} from "@shared/pattern-signal-rank";
import { chartMarketSymbol, cn, sameMarketCoin } from "@/lib/utils";
import { ApexSovereign, ORDER_TAG_WIDTH } from "@/components/apex-sovereign";
import { ghostTpslPrices, selectTpSlOrders } from "@/lib/chart-tpsl-from-orders";
import { PremiumFeatureLock } from "@/components/premium-feature-lock";
import { isAlertEnabled, pushAppAlert } from "@/lib/app-notifications";
import { UI_FONT } from "@/lib/ui-font";
import { loadCachedCandles, saveCachedCandles } from "@/lib/chart-candle-storage";
import { chartCandlePollMs } from "@/lib/chart-candle-poll";
import {
  countTimeGaps,
  fingerprintCandleSeries,
  isFormingBarUpdate,
  mergeCandleSnapshots,
  repairCandleSeries,
} from "@/lib/chart-candle-merge";
import { mergeHlCandleIntoSeries, subscribeHyperliquidCandles } from "@/lib/hyperliquid-candle-ws";
import { computeSmmaSeries } from "@/lib/smma-worker-client";

interface EducationalPatternSignal {
  id: string;
  coin: string;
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
  detectedAt: string;
  tradeable: boolean;
  maFilterReason: string;
  counterTrend?: boolean;
  volumeConfirmed?: boolean;
  marketBiasLabel?: string;
  apexTier?: "high_probability_trend_aligned" | "standard" | "no_pattern_apex";
  sketch?: PatternSketch;
}

interface PatternChartProps {
  symbol: string;
  interval?: string;
  className?: string;
  currentPrice?: number;
  /** When true, fetches educational patterns for this symbol/timeframe and shows the top-left alert card (Pro). */
  patternScanEnabled?: boolean;
  /** When true, shows left draw toolbar + persisted pattern sketches (bull flag, lines, zones). */
  drawingEnabled?: boolean;
  hideIndicators?: boolean;
  /** Blur RSI/Stoch stack with Pro CTA (non-subscribers can still use the main candle pane). */
  lockPremiumIndicatorStack?: boolean;
}

type UsdtFeedReason = "ok" | "no_pair" | "unsupported_interval" | "fetch_error";
type UsdtCandleFeed = {
  candles: CandleData[];
  available: boolean;
  symbol: string | null;
  reason: UsdtFeedReason;
};

function parseUsdtCandleFeed(raw: unknown): UsdtCandleFeed {
  if (Array.isArray(raw)) {
    const candles = raw as CandleData[];
    return {
      candles,
      available: candles.length >= 21,
      symbol: null,
      reason: candles.length >= 21 ? "ok" : "no_pair",
    };
  }
  if (raw && typeof raw === "object") {
    const o = raw as Partial<UsdtCandleFeed>;
    const candles = Array.isArray(o.candles) ? o.candles : [];
    const reason: UsdtFeedReason =
      o.reason === "ok" || o.reason === "no_pair" || o.reason === "unsupported_interval" || o.reason === "fetch_error"
        ? o.reason
        : candles.length >= 21
          ? "ok"
          : "no_pair";
    return {
      candles,
      available: Boolean(o.available) && candles.length >= 21,
      symbol: o.symbol ?? null,
      reason,
    };
  }
  return { candles: [], available: false, symbol: null, reason: "fetch_error" };
}

const USDT_NO_PAIR_WARNING =
  "No Binance USDT pair for this Hyperliquid market. Patterns and 21/200 SMA are hidden — USDC price action would not match the USDT 21/200 chart.";
const USDT_FEED_DOWN_WARNING =
  "Binance USDT data is unavailable right now. Patterns and SMA are hidden — Hyperliquid USDC would show different price action and 21/200 levels.";

interface CandleData {
  t: number;
  o: number | string;
  h: number | string;
  l: number | string;
  c: number | string;
  v: number | string;
}

const BG = "#131722";
const BG_IND = "#1b2035";
const GRID = "#1e2535";
const BORDER = "#2a3249";
const TEXT = "#b2b5be";
const HANDLE_PX = 6;
const DEFAULT_VISIBLE_BARS = 120;
/** Room for the projected trigger + eight-bar move, without extending either SMA. */
const CHART_FUTURE_BAR_PADDING = 14;
const CHART_HISTORY_LIMITS: Record<string, number> = {
  "1m": 2500,
  "3m": 3000,
  "5m": 3000,
  "15m": 4000,
  "30m": 5000,
  "1h": 5000,
  "2h": 5000,
  "4h": 5000,
  "1d": 5000,
};

function calcSMA(vals: number[], times: Time[], period: number): { time: Time; value: number }[] {
  const out: { time: Time; value: number }[] = [];
  for (let i = period - 1; i < vals.length; i++) {
    let s = 0;
    for (let j = 0; j < period; j++) s += vals[i - j];
    out.push({ time: times[i], value: s / period });
  }
  return out;
}

function calcRSI(closes: number[], times: Time[], period = 14): { time: Time; value: number }[] {
  if (closes.length < period + 1) return [];
  let ag = 0, al = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) ag += d; else al -= d;
  }
  ag /= period; al /= period;
  const out: { time: Time; value: number }[] = [];
  out.push({ time: times[period], value: 100 - 100 / (1 + (al === 0 ? 100 : ag / al)) });
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
    out.push({ time: times[i], value: 100 - 100 / (1 + (al === 0 ? 100 : ag / al)) });
  }
  return out;
}

function calcStochRSI(rsi: { time: Time; value: number }[], period = 14, ks = 3, ds = 3) {
  if (rsi.length < period) return { k: [] as { time: Time; value: number }[], d: [] as { time: Time; value: number }[] };
  const raw: { time: Time; value: number }[] = [];
  for (let i = period - 1; i < rsi.length; i++) {
    const sl = rsi.slice(i - period + 1, i + 1).map(x => x.value);
    const mn = Math.min(...sl), mx = Math.max(...sl);
    raw.push({ time: rsi[i].time, value: mx === mn ? 50 : ((rsi[i].value - mn) / (mx - mn)) * 100 });
  }
  const k: { time: Time; value: number }[] = [];
  for (let i = ks - 1; i < raw.length; i++) {
    k.push({ time: raw[i].time, value: raw.slice(i - ks + 1, i + 1).reduce((a, x) => a + x.value, 0) / ks });
  }
  const d: { time: Time; value: number }[] = [];
  for (let i = ds - 1; i < k.length; i++) {
    d.push({ time: k[i].time, value: k.slice(i - ds + 1, i + 1).reduce((a, x) => a + x.value, 0) / ds });
  }
  return { k, d };
}

function fmtVol(v: number): string {
  if (v >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (v >= 1e3) return (v / 1e3).toFixed(2) + "K";
  return v.toFixed(2);
}

function normalizeCandlesByTime(candles: CandleData[]): CandleData[] {
  const latestByTime = new Map<number, CandleData>();
  for (const candle of candles) {
    if (!Number.isFinite(candle.t)) continue;
    latestByTime.set(candle.t, candle);
  }
  return [...latestByTime.values()].sort((a, b) => a.t - b.t);
}

type SmmaPoint = { time: Time; value: number };

function trimLineSeriesToTime<T extends { time: Time }>(points: T[], lastTime: Time): T[] {
  if (points.length === 0) return points;
  let end = points.length;
  while (end > 0 && points[end - 1]!.time > lastTime) end--;
  return end === points.length ? points : points.slice(0, end);
}

function applySmmaToChart(
  series21: ISeriesApi<"Line"> | null,
  series200: ISeriesApi<"Line"> | null,
  sma21: SmmaPoint[],
  sma200: SmmaPoint[],
  lastTime: Time,
  candleCount: number,
  mode: "full" | "tail",
): void {
  if (!series21 || !series200) return;
  const s21 = trimLineSeriesToTime(sma21, lastTime);
  const s200 = trimLineSeriesToTime(sma200, lastTime);

  if (candleCount < 21) {
    series21.setData([]);
  } else if (s21.length > 0) {
    if (mode === "full") series21.setData(s21);
    else series21.update(s21[s21.length - 1]!);
  }

  if (candleCount < 200) {
    series200.setData([]);
  } else if (s200.length > 0) {
    if (mode === "full") series200.setData(s200);
    else series200.update(s200[s200.length - 1]!);
  }
}

function visibleLogicalRangeForBarCount(barCount: number, preferredBars: number | null) {
  const visibleBars = Math.max(
    20,
    Math.min(barCount + CHART_FUTURE_BAR_PADDING, preferredBars ?? DEFAULT_VISIBLE_BARS + CHART_FUTURE_BAR_PADDING),
  );
  const rightEdge = barCount - 1 + CHART_FUTURE_BAR_PADDING;
  return {
    from: Math.max(-0.5, rightEdge - visibleBars),
    to: rightEdge,
  };
}

function patternScanAuthHeaders(wallet: string | null | undefined): HeadersInit {
  if (!wallet?.trim()) return {};
  const w = wallet.trim();
  return { "x-wallet-address": w, Authorization: `Bearer ${w}` };
}

function listSignalsForChart(
  signals: EducationalPatternSignal[] | undefined,
  coin: string,
  interval: string,
  livePrice?: number | null,
  sma21?: number | null,
  sma200?: number | null,
): EducationalPatternSignal[] {
  if (!signals?.length) return [];
  const intervalKey = interval.trim();
  const matches = applyLiveCryptoLifer(
    signals.filter(
      (signal) =>
        sameMarketCoin(signal.coin, coin) && signal.timeframe === intervalKey,
    ),
    livePrice,
    sma21,
    sma200,
  );
  const picked = selectBestSignal(matches, coin, intervalKey);
  return picked ? [picked] : pickFeaturedChartSignals(matches);
}

function ChartPatternOutlines({
  lockedPins,
  outlineSignals,
  displayCandles,
  mainChartRef,
  candleSeriesRef,
  mainContainerRef,
  chartLayoutTick,
  chartVersion,
  orderGutter,
}: {
  lockedPins: LockedEntryPattern[];
  outlineSignals: EducationalPatternSignal[];
  displayCandles: { t: number; h: number | string; l: number | string; c?: number | string }[];
  mainChartRef: RefObject<IChartApi | null>;
  candleSeriesRef: RefObject<ISeriesApi<"Candlestick"> | null>;
  mainContainerRef: RefObject<HTMLDivElement | null>;
  chartLayoutTick: number;
  chartVersion: number;
  orderGutter: number;
}) {
  const tradePin = lockedPins[0];
  const liveSignals = outlineSignals.slice(0, 1);
  return (
    <>
      {tradePin ? (
        <PatternAiOutline
          key={tradePin.id}
          sketch={tradePin.sketch}
          patternName={tradePin.patternName}
          candles={displayCandles}
          chartRef={mainChartRef}
          seriesRef={candleSeriesRef}
          paneRef={mainContainerRef}
          layoutTick={chartLayoutTick}
          chartReadyTick={chartVersion}
          frozen
          tone="trade"
          orderGutter={orderGutter}
        />
      ) : null}
      {liveSignals.map((s) => (
        <PatternAiOutline
          key={s.id}
          sketch={s.sketch}
          patternName={s.patternName}
          candles={displayCandles}
          chartRef={mainChartRef}
          seriesRef={candleSeriesRef}
          paneRef={mainContainerRef}
          layoutTick={chartLayoutTick}
          chartReadyTick={chartVersion}
          dimmed={Boolean(s.counterTrend)}
          hideLevels={Boolean(s.counterTrend)}
          orderGutter={orderGutter}
        />
      ))}
    </>
  );
}

function PatternChartComponent({
  symbol = "BTC",
  interval = "5m",
  className = "",
  currentPrice = 0,
  patternScanEnabled = false,
  drawingEnabled = false,
  hideIndicators = false,
  lockPremiumIndicatorStack = false,
}: PatternChartProps) {
  const { pinsOnChart, removePin, clearChartPins, clearCoinPins } = useEntryPatternPins();
  const outerRef = useRef<HTMLDivElement>(null);
  const chartPaneRef = useRef<HTMLDivElement>(null);
  const mainContainerRef = useRef<HTMLDivElement>(null);
  const rsiContainerRef = useRef<HTMLDivElement>(null);
  const stochContainerRef = useRef<HTMLDivElement>(null);

  const mainChartRef = useRef<IChartApi | null>(null);
  const rsiChartRef = useRef<IChartApi | null>(null);
  const stochChartRef = useRef<IChartApi | null>(null);

  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const sma21SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const sma200SeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const volumeSmaSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const stochKSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const stochDSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const isSyncingRef = useRef(false);
  const preferredVisibleBarsRef = useRef<number | null>(null);
  const smaCardRunRef = useRef(0);
  const chartSmmaRunRef = useRef(0);
  const lastChartFingerprintRef = useRef("");
  const layoutTickRafRef = useRef(0);
  const visibleRangeCacheRef = useRef<{ min: number; max: number } | null>(null);
  const heavyIndicatorTimerRef = useRef<number | null>(null);
  const heavyIndicatorRunRef = useRef(0);
  const wsRafRef = useRef(0);
  const wsPendingUpdateRef = useRef<CandleData | null>(null);

  /** Keeps optimistic TP/SL prices until openOrders refresh (Apex Sovereign + order lines contract). */
  const [nativeTpslOverride, setNativeTpslOverride] = useState<{ tp: number | null; sl: number | null }>({
    tp: null,
    sl: null,
  });

  // Tracking state for smart setData vs update()
  // Key combines coin + interval so any change to either triggers a full reload
  const prevDataKeyRef = useRef<string>("");
  const prevCandlesLenRef = useRef<number>(0);
  const prevLastTimeRef = useRef<number>(0);
  const chartDataReadyRef = useRef<boolean>(false); // true once setData called with real data
  // Incremented each time the chart is (re)created — causes the data effect to re-run even
  // when candles/coin/interval haven't changed, so the fresh chart always gets populated.
  const [chartVersion, setChartVersion] = useState(0);
  const [visiblePriceRange, setVisiblePriceRange] = useState<{ min: number; max: number } | null>(null);
  /** Bumps on throttled chart interaction so Apex Sovereign SVG resyncs after Y-scale changes. */
  const [chartLayoutTick, setChartLayoutTick] = useState(0);
  const [tpslDragging, setTpslDragging] = useState(false);

  // Pane resize state
  const [weights, setWeights] = useState([6, 2, 2]);
  const [lastVol, setLastVol] = useState<number | null>(null);
  const [lastRSI, setLastRSI] = useState<number | null>(null);
  const [lastK, setLastK] = useState<number | null>(null);
  const [lastD, setLastD] = useState<number | null>(null);
  const [smaStatus, setSmaStatus] = useState<{ sma21: number; sma200: number; isBullish: boolean } | null>(null);
  const lastPatternAlertIdRef = useRef<string | null>(null);
  const lastSmaBullishRef = useRef<boolean | null>(null);
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [lastRenderedDataKey, setLastRenderedDataKey] = useState<string>("");
  const [noDataRetryCounts, setNoDataRetryCounts] = useState<Record<string, number>>({});

  const { theme } = useTheme();
  const { address } = useWallet();
  const { positions, openOrders, isLoadingAccount, hlAccountSyncAt } = useTrading();
  const queryClient = useQueryClient();
  const coin = chartMarketSymbol(symbol);
  const { demoOn, demoPosition, demoOrders } = useDemoChartOverlay(coin, currentPrice);
  const livePosition = positions.find((p) => sameMarketCoin(p.coin, coin) && p.size > 0);
  const chartPosition = demoOn && demoPosition ? demoPosition : livePosition;
  const overlayOrders = demoOn && demoPosition ? demoOrders : openOrders;

  useEffect(() => {
    if (chartPosition) return;
    if (!demoOn && isLoadingAccount && hlAccountSyncAt == null) return;
    clearCoinPins(coin);
  }, [chartPosition, demoOn, isLoadingAccount, hlAccountSyncAt, coin, clearCoinPins]);

  // After the visible chart is loaded, quietly cache nearby TFs (not all 9 at once — that stalled first paint).
  useEffect(() => {
    const idlePrefetch = () => {
      fetch(`/api/hyperliquid/candles/${coin}/prewarm`, { method: "POST" }).catch(() => {});
      const nearby = ["5m", "15m", "1h"].filter((tf) => tf !== interval);
      nearby.forEach((tf) => {
        const limit = CHART_HISTORY_LIMITS[tf] ?? 3000;
        const key = `/api/hyperliquid/candles/${coin}?interval=${tf}&limit=${limit}`;
        queryClient.prefetchQuery({
          queryKey: [key],
          staleTime: 30000,
        });
      });
    };
    const t = window.setTimeout(idlePrefetch, 2500);
    return () => clearTimeout(t);
  }, [coin, interval, queryClient]);

  // Reset indicator stats and mark chart as needing a full reload when symbol OR interval changes.
  // Do NOT call setData([]) here — keep old candles visible until new ones arrive.
  useEffect(() => {
    chartDataReadyRef.current = false;
    prevDataKeyRef.current = "";
    lastChartFingerprintRef.current = "";
    preferredVisibleBarsRef.current = null;
    if (heavyIndicatorTimerRef.current) {
      clearTimeout(heavyIndicatorTimerRef.current);
      heavyIndicatorTimerRef.current = null;
    }
    if (wsRafRef.current) {
      cancelAnimationFrame(wsRafRef.current);
      wsRafRef.current = 0;
    }
    wsPendingUpdateRef.current = null;
    setLastVol(null);
    setLastRSI(null);
    setLastK(null);
    setLastD(null);
    setSmaStatus(null);
    setSelectedSignalId(null);
  }, [coin, interval]);

  const historyLimit = CHART_HISTORY_LIMITS[interval] ?? 3000;
  const candlePollMs = chartCandlePollMs(interval);
  const candleQueryKey = `/api/hyperliquid/candles/${coin}?interval=${interval}&limit=${historyLimit}`;
  const cachedCandles = useMemo(() => loadCachedCandles(coin, interval), [coin, interval]);

  const usdtHistoryLimit = Math.min(historyLimit, 1500);
  const usdtQueryKey = `/api/reference/usdt-candles/${coin}?interval=${interval}&limit=${usdtHistoryLimit}`;
  const {
    data: usdtFeed,
    isFetched: usdtFeedFetched,
  } = useQuery<UsdtCandleFeed>({
    queryKey: [usdtQueryKey],
    refetchInterval: candlePollMs,
    staleTime: Math.max(1_000, Math.floor(candlePollMs * 0.75)),
    retry: false,
    queryFn: async ({ signal }) => {
      const res = await fetch(usdtQueryKey, { signal, credentials: "include" });
      if (!res.ok) return parseUsdtCandleFeed(null);
      return parseUsdtCandleFeed(await res.json());
    },
  });
  const usdtCandles = usdtFeed?.candles;

  const usdtCandlesRef = useRef(usdtCandles);
  usdtCandlesRef.current = usdtCandles;
  const lastStrategyKeyRef = useRef("");

  const {
    data: candles,
    isLoading: candlesLoading,
    isFetching: candlesFetching,
    isError: candlesError,
    isFetched: candlesFetched,
    refetch: refetchCandles,
  } = useQuery<CandleData[]>({
    // candlesLoading kept for React Query semantics; UI uses cache-aware flags below
    queryKey: [candleQueryKey],
    /** Never reuse another market's candles while the query key changes — that caused ghost charts until refresh. */
    placeholderData: () => {
      if (cachedCandles.length === 0) return undefined;
      return repairCandleSeries(cachedCandles as CandleData[], interval);
    },
    refetchInterval: candlePollMs,
    staleTime: Math.max(1_000, Math.floor(candlePollMs * 0.75)),
    retry: false,
    queryFn: async ({ signal }) => {
      const attempt = async () => {
        const res = await fetch(candleQueryKey, { signal, credentials: "include" });
        if (!res.ok) throw new Error(`candles ${res.status}`);
        const raw = (await res.json()) as CandleData[];
        const prev = queryClient.getQueryData<CandleData[]>([candleQueryKey]);
        const merged = prev?.length
          ? mergeCandleSnapshots(prev, raw, interval)
          : raw;
        return repairCandleSeries(merged, interval);
      };
      try {
        const data = await attempt();
        saveCachedCandles(coin, interval, data);
        return data;
      } catch (first) {
        if (signal?.aborted) throw first;
        await new Promise<void>((r) => setTimeout(r, 2000));
        if (signal?.aborted) throw first;
        const data = await attempt();
        saveCachedCandles(coin, interval, data);
        return data;
      }
    },
  });

  const usdtStrategyLive = Boolean(usdtFeed?.available && (usdtCandles?.length ?? 0) >= 21);
  const usdtNoPair =
    coin.startsWith("@") ||
    (usdtFeedFetched &&
      (usdtFeed?.reason === "no_pair" || usdtFeed?.reason === "unsupported_interval"));
  const usdtBlocked = Boolean(usdtNoPair);
  const usdtWarning =
    usdtFeed?.reason === "fetch_error" ? USDT_FEED_DOWN_WARNING : USDT_NO_PAIR_WARNING;
  const sourceCandles = usdtStrategyLive ? usdtCandles : candles;
  const displayCandles = useMemo(
    () => repairCandleSeries(normalizeCandlesByTime(sourceCandles ?? []), interval),
    [sourceCandles, interval],
  );

  // Live Hyperliquid `candle` WebSocket — only when USDT chart is not the strategy feed.
  useEffect(() => {
    if (!coin || !interval) return;
    if ((usdtCandlesRef.current?.length ?? 0) >= 21) return;
    return subscribeHyperliquidCandles(coin, interval, (update) => {
      wsPendingUpdateRef.current = update as CandleData;
      if (wsRafRef.current) return;
      wsRafRef.current = requestAnimationFrame(() => {
        wsRafRef.current = 0;
        const tick = wsPendingUpdateRef.current;
        wsPendingUpdateRef.current = null;
        if (!tick) return;
        queryClient.setQueryData<CandleData[]>([candleQueryKey], (prev) => {
          if (!prev?.length) return prev;
          const merged = mergeHlCandleIntoSeries(prev, tick, interval);
          saveCachedCandles(coin, interval, merged);
          return merged;
        });
      });
    });
  }, [coin, interval, candleQueryKey, queryClient, usdtStrategyLive]);

  const noDataRetryKey = `${coin}:${interval}`;
  const noDataRetryCount = noDataRetryCounts[noDataRetryKey] ?? 0;
  const hasRenderableCandles = (displayCandles?.length ?? 0) > 0;
  const isRetryingEmptyCandles =
    candlesFetched &&
    !hasRenderableCandles &&
    !candlesFetching &&
    noDataRetryCount < 2;
  const showChartLoadingOverlay = (candlesFetching || isRetryingEmptyCandles) && !hasRenderableCandles;
  const showNoDataFallback =
    candlesFetched &&
    !hasRenderableCandles &&
    !candlesFetching &&
    !chartDataReadyRef.current &&
    lastRenderedDataKey !== `${coin}:${interval}` &&
    noDataRetryCount >= 2 &&
    (candlesError || !candlesLoading);

  useEffect(() => {
    setNoDataRetryCounts((prev) => (prev[noDataRetryKey] ? { ...prev, [noDataRetryKey]: 0 } : prev));
  }, [noDataRetryKey]);

  useEffect(() => {
    if (hasRenderableCandles || candlesFetching || !candlesFetched) return;
    if (noDataRetryCount >= 2) return;

    const delayMs = noDataRetryCount === 0 ? 1200 : 2500;
    const timer = window.setTimeout(() => {
      setNoDataRetryCounts((prev) => ({
        ...prev,
        [noDataRetryKey]: (prev[noDataRetryKey] ?? 0) + 1,
      }));
      void refetchCandles();
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    candlesFetched,
    candlesFetching,
    hasRenderableCandles,
    noDataRetryCount,
    noDataRetryKey,
    refetchCandles,
  ]);

  const walletForPatterns = address?.trim() ?? "";
  const {
    data: signals,
    isFetching: patternsFetching,
    isError: patternsError,
    error: patternsErrorDetail,
    refetch: refetchPatterns,
  } = useQuery<EducationalPatternSignal[]>({
    queryKey: ["trade-journal-patterns", coin, interval, walletForPatterns],
    refetchInterval: patternScanEnabled && !usdtNoPair ? 45_000 : false,
    enabled: patternScanEnabled,
    queryFn: async () => {
      const u = new URL("/api/signals/patterns", window.location.origin);
      u.searchParams.set("coins", coin);
      u.searchParams.set("timeframes", interval);
      u.searchParams.set("nocache", "1");
      const res = await fetch(u.toString(), {
        credentials: "include",
        headers: patternScanAuthHeaders(walletForPatterns),
      });
      if (!res.ok) {
        const err = new Error("Failed to load chart patterns") as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      return (await res.json()) as EducationalPatternSignal[];
    },
  });

  const parsePrice = useCallback((val: number | string): number =>
    typeof val === "string" ? parseFloat(val) : val, []);

  // ── Pointer drag-to-resize (mouse + touch) ──
  const startResizeDrag = useCallback((handleIdx: number) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const container = outerRef.current;
    if (!container) return;
    const startY = e.clientY;
    const startWeights = [...weights];
    const totalH = Math.max(1, container.clientHeight - HANDLE_PX * 2);
    const totalW = startWeights.reduce((a, b) => a + b, 0);
    const a = handleIdx;
    const b = handleIdx + 1;
    const minW = totalW * 0.07;
    const combined = startWeights[a] + startWeights[b];

    const onMove = (ev: PointerEvent) => {
      const delta = ((ev.clientY - startY) / totalH) * totalW;
      const newA = Math.max(minW, Math.min(combined - minW, startWeights[a] + delta));
      const next = [...startWeights];
      next[a] = newA;
      next[b] = combined - newA;
      setWeights(next);
    };
    const onUp = (ev: PointerEvent) => {
      try {
        el.releasePointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onUp);
    };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onUp);
  }, [weights]);

  // Binance USDT simple 21/200 SMA only.
  useEffect(() => {
    if (!usdtStrategyLive || !usdtCandles || usdtCandles.length < 21) {
      setSmaStatus(null);
      return;
    }
    const runId = ++smaCardRunRef.current;
    const sorted = [...usdtCandles].sort((a, b) => a.t - b.t);
    const closes = sorted.map((c) => parsePrice(c.c));
    const times = sorted.map((c) => (c.t / 1000) as Time);
    let cancelled = false;
    void computeSmmaSeries(closes, times).then((sm) => {
      if (cancelled || runId !== smaCardRunRef.current) return;
      const s = sm.smaStatus;
      if (s) setSmaStatus(s);
      else setSmaStatus(null);
    });
    return () => {
      cancelled = true;
    };
  }, [usdtStrategyLive, usdtCandles, parsePrice]);

  const liveUsdtPrice = useMemo(() => {
    const last = displayCandles.at(-1)?.c;
    const fromBar = last == null ? NaN : parsePrice(last);
    if (Number.isFinite(fromBar) && fromBar > 0) return fromBar;
    return currentPrice > 0 ? currentPrice : null;
  }, [displayCandles, parsePrice, currentPrice]);

  const tfPatternSignals = useMemo(
    () => listSignalsForChart(
      signals,
      coin,
      interval,
      liveUsdtPrice,
      smaStatus?.sma21,
      smaStatus?.sma200,
    ),
    [signals, coin, interval, liveUsdtPrice, smaStatus?.sma21, smaStatus?.sma200],
  );

  // Only an explicit selection should override the trend-first default after a refresh.
  const activeSignal = tfPatternSignals.find((s) => s.id === selectedSignalId) ?? tfPatternSignals[0] ?? null;

  useEffect(() => {
    lastPatternAlertIdRef.current = null;
    lastSmaBullishRef.current = null;
  }, [coin, interval]);

  useEffect(() => {
    if (!smaStatus) return;
    const prev = lastSmaBullishRef.current;
    lastSmaBullishRef.current = smaStatus.isBullish;
    if (prev == null || prev === smaStatus.isBullish) return;
    pushAppAlert({
      kind: "sma",
      title: smaStatus.isBullish ? "21 SMA crossed above 200" : "21 SMA crossed below 200",
      description: `${coin} ${interval} · ${smaStatus.isBullish ? "bullish" : "bearish"} bias`,
    });
  }, [smaStatus, coin, interval]);

  useEffect(() => {
    if (!activeSignal?.id) return;
    if (lastPatternAlertIdRef.current === activeSignal.id) return;
    const first = lastPatternAlertIdRef.current == null;
    lastPatternAlertIdRef.current = activeSignal.id;
    if (first) return;
    if (activeSignal.counterTrend || activeSignal.tradeable === false) return;
    const levels = activeSignal.sketch?.levels ?? [];
    const tp = levels.find((l) => l.role === "tp")?.price;
    const sl = levels.find((l) => l.role === "sl")?.price;
    const idea =
      tp != null && sl != null
        ? `TP ${formatPatternPrice(tp)} · SL ${formatPatternPrice(sl)}`
        : activeSignal.educationalNote?.slice(0, 120);
    if (isAlertEnabled("pattern")) {
      pushAppAlert({
        kind: "pattern",
        title: activeSignal.patternName,
        description: `${activeSignal.coin} ${activeSignal.timeframe}${idea ? ` · ${idea}` : ""}`,
      });
    } else if (isAlertEnabled("trade") && idea) {
      pushAppAlert({
        kind: "trade",
        title: `Setup · ${activeSignal.patternName}`,
        description: `${activeSignal.coin} ${activeSignal.timeframe} · ${idea}`,
      });
    }
  }, [activeSignal]);

  useEffect(() => {
    const chart = mainChartRef.current;
    if (!chart || drawingEnabled) return;
    chart.applyOptions({
      handleScroll: {
        mouseWheel: !tpslDragging,
        pressedMouseMove: !tpslDragging,
        horzTouchDrag: !tpslDragging,
        vertTouchDrag: false,
      },
      handleScale: { mouseWheel: !tpslDragging, pinch: !tpslDragging, axisPressedMouseMove: !tpslDragging },
    });
  }, [tpslDragging, drawingEnabled, chartVersion]);

  const activeSignalStatus = activeSignal
    ? overlayStatusPresentation(activeSignal.patternStatus, Boolean(activeSignal.tradeable) && !activeSignal.counterTrend)
    : null;
  const liveSmmaReason = smaStatus && usdtStrategyLive
    ? liveCryptoLiferReason(
        liveUsdtPrice,
        smaStatus.sma21,
        smaStatus.sma200,
        patternTrendContext(smaStatus.sma21, smaStatus.sma200, displayCandles).label,
      )
    : activeSignal?.maFilterReason;
  const displayedSma21 = smaStatus?.sma21 ?? activeSignal?.sma21 ?? null;
  const displayedSma200 = smaStatus?.sma200 ?? activeSignal?.sma200 ?? null;
  const smmaLabel = smaStatus ? "USDT SMA 21/200 (Binance)" : "USDT scanner snapshot";

  // ── Chart initialization — runs ONCE on mount, re-runs only if theme/hideIndicators changes ──
  useEffect(() => {
    if (!mainContainerRef.current) return;
    if (!hideIndicators && (!rsiContainerRef.current || !stochContainerRef.current)) return;


    const chartOpts = {
      layout: { background: { type: ColorType.Solid, color: BG }, textColor: TEXT, fontFamily: UI_FONT },
      grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderColor: BORDER,
        autoScale: true,
        minimumWidth: 76,
        scaleMargins: { top: 0.08, bottom: 0.12 },
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    };

    // ── Main chart ──
    const mainChart = createChart(mainContainerRef.current, {
      ...chartOpts,
      timeScale: {
        borderColor: BORDER,
        timeVisible: true,
        visible: hideIndicators,
        rightOffset: CHART_FUTURE_BAR_PADDING,
        barSpacing: 8,
      },
    });
    mainChartRef.current = mainChart;

    const candleSeries = mainChart.addSeries(CandlestickSeries, {
      upColor: "#26a69a", downColor: "#ef5350",
      borderUpColor: "#26a69a", borderDownColor: "#ef5350",
      wickUpColor: "#26a69a", wickDownColor: "#ef5350",
    });
    candleSeriesRef.current = candleSeries;

    sma21SeriesRef.current = mainChart.addSeries(LineSeries, {
      color: "#ffffff",
      lineWidth: 2,
      title: "USDT SMA 21",
      priceLineVisible: false,
      lastValueVisible: false,
    });

    sma200SeriesRef.current = mainChart.addSeries(LineSeries, {
      color: "#f5e642",
      lineWidth: 2,
      title: "USDT SMA 200",
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const volSeries = mainChart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" }, priceScaleId: "volume",
    });
    volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.72, bottom: 0.02 } });
    volumeSeriesRef.current = volSeries;

    volumeSmaSeriesRef.current = mainChart.addSeries(LineSeries, {
      color: "#f59e0b", lineWidth: 1, priceScaleId: "volume",
      priceLineVisible: false, lastValueVisible: false, title: "",
    });

    const publishVisiblePriceRange = (from: number, to: number) => {
      const min = Math.min(from, to);
      const max = Math.max(from, to);
      if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0) return;
      const prev = visibleRangeCacheRef.current;
      if (
        prev &&
        Math.abs(prev.min - min) / Math.max(prev.min, 1e-12) < 0.00015 &&
        Math.abs(prev.max - max) / Math.max(prev.max, 1e-12) < 0.00015
      ) {
        return;
      }
      visibleRangeCacheRef.current = { min, max };
      setVisiblePriceRange({ min, max });
    };

    const syncVisiblePriceRange = () => {
      const series = candleSeriesRef.current;
      if (!series) return;
      const range = series.priceScale().getVisibleRange();
      if (!range) return;
      publishVisiblePriceRange(range.from, range.to);
    };

    const scheduleLayoutTick = () => {
      if (layoutTickRafRef.current) return;
      layoutTickRafRef.current = requestAnimationFrame(() => {
        layoutTickRafRef.current = 0;
        setChartLayoutTick((t) => t + 1);
      });
    };

    const obs = (el: HTMLDivElement, chart: IChartApi) => {
      const ro = new ResizeObserver(() => {
        if (mainChartRef.current || rsiChartRef.current || stochChartRef.current) {
          try { chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }); } catch (_) {}
          syncVisiblePriceRange();
          scheduleLayoutTick();
        }
      });
      ro.observe(el);
      try { chart.applyOptions({ width: el.clientWidth, height: el.clientHeight }); } catch (_) {}
      return ro;
    };
    const r1 = obs(mainContainerRef.current!, mainChart);
    const cleanups: (() => void)[] = [];
    const container = mainContainerRef.current!;
    const onScaleDrag = (e: PointerEvent) => {
      if (e.buttons) scheduleLayoutTick();
    };
    container.addEventListener("pointermove", onScaleDrag);
    container.addEventListener("wheel", scheduleLayoutTick, { passive: true });
    cleanups.push(() => {
      container.removeEventListener("pointermove", onScaleDrag);
      container.removeEventListener("wheel", scheduleLayoutTick);
    });

    syncVisiblePriceRange();
    const onTimeScaleChange = () => {
      syncVisiblePriceRange();
      scheduleLayoutTick();
      const logicalRange = mainChart.timeScale().getVisibleLogicalRange();
      if (!logicalRange) return;
      const visibleBars = Math.round(logicalRange.to - logicalRange.from);
      if (Number.isFinite(visibleBars) && visibleBars >= 20) {
        preferredVisibleBarsRef.current = visibleBars;
      }
    };
    mainChart.timeScale().subscribeVisibleLogicalRangeChange(onTimeScaleChange);
    mainChart.timeScale().subscribeVisibleTimeRangeChange(onTimeScaleChange);
    cleanups.push(() => {
      try {
        mainChart.timeScale().unsubscribeVisibleLogicalRangeChange(onTimeScaleChange);
        mainChart.timeScale().unsubscribeVisibleTimeRangeChange(onTimeScaleChange);
      } catch (_) {}
    });

    // LW v5 has no price-scale visible-range subscription; throttle Y-range + overlay sync on tick updates.
    let lastSeriesDataSync = 0;
    const onSeriesData = () => {
      const now = performance.now();
      if (now - lastSeriesDataSync < 80) return;
      lastSeriesDataSync = now;
      syncVisiblePriceRange();
      scheduleLayoutTick();
    };
    candleSeries.subscribeDataChanged(onSeriesData);
    cleanups.push(() => {
      try {
        candleSeries.unsubscribeDataChanged(onSeriesData);
      } catch {
        /* disposed */
      }
    });

    if (!hideIndicators && rsiContainerRef.current && stochContainerRef.current) {
      const indOpts = {
        ...chartOpts,
        layout: { background: { type: ColorType.Solid, color: BG_IND }, textColor: TEXT, fontFamily: UI_FONT },
        grid: { vertLines: { color: "#252a40" }, horzLines: { color: "#252a40" } },
      };

      // ── RSI chart ──
      const rsiChart = createChart(rsiContainerRef.current, {
        ...indOpts,
        timeScale: { borderColor: BORDER, visible: false, rightOffset: 5, barSpacing: 8 },
        rightPriceScale: { borderColor: BORDER, autoScale: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
      });
      rsiChartRef.current = rsiChart;

      const rsiSeries = rsiChart.addSeries(LineSeries, {
        color: "#7b5ea7", lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      });
      rsiSeriesRef.current = rsiSeries;
      rsiSeries.createPriceLine({ price: 70, color: "rgba(255,255,255,0.35)", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "", axisLabelVisible: false });
      rsiSeries.createPriceLine({ price: 50, color: "rgba(255,255,255,0.20)", lineWidth: 1, lineStyle: LineStyle.Dotted, title: "", axisLabelVisible: false });
      rsiSeries.createPriceLine({ price: 30, color: "rgba(255,255,255,0.35)", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "", axisLabelVisible: false });

      // ── Stoch RSI chart ──
      const stochChart = createChart(stochContainerRef.current, {
        ...indOpts,
        timeScale: { borderColor: BORDER, timeVisible: true, rightOffset: 5, barSpacing: 8 },
        rightPriceScale: { borderColor: BORDER, autoScale: true, scaleMargins: { top: 0.1, bottom: 0.1 } },
      });
      stochChartRef.current = stochChart;

      const kSeries = stochChart.addSeries(LineSeries, {
        color: "#2962ff", lineWidth: 2, title: "K", priceLineVisible: false, lastValueVisible: true,
      });
      stochKSeriesRef.current = kSeries;

      const dSeries = stochChart.addSeries(LineSeries, {
        color: "#ff6d00", lineWidth: 2, title: "D", priceLineVisible: false, lastValueVisible: true,
      });
      stochDSeriesRef.current = dSeries;

      kSeries.createPriceLine({ price: 80, color: "rgba(255,255,255,0.35)", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "", axisLabelVisible: false });
      kSeries.createPriceLine({ price: 20, color: "rgba(255,255,255,0.35)", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "", axisLabelVisible: false });

      // ── Time-axis sync ──
      const sync = (src: IChartApi, targets: IChartApi[]) => {
        if (isSyncingRef.current) return;
        isSyncingRef.current = true;
        const r = src.timeScale().getVisibleLogicalRange();
        if (r) targets.forEach(t => { try { t.timeScale().setVisibleLogicalRange(r); } catch (_) {} });
        isSyncingRef.current = false;
      };
      mainChart.timeScale().subscribeVisibleLogicalRangeChange(() => sync(mainChart, [rsiChart, stochChart]));
      rsiChart.timeScale().subscribeVisibleLogicalRangeChange(() => sync(rsiChart, [mainChart, stochChart]));
      stochChart.timeScale().subscribeVisibleLogicalRangeChange(() => sync(stochChart, [mainChart, rsiChart]));

      const r2 = obs(rsiContainerRef.current!, rsiChart);
      const r3 = obs(stochContainerRef.current!, stochChart);
      cleanups.push(() => {
        r2.disconnect(); r3.disconnect();
        rsiSeriesRef.current = null;
        stochKSeriesRef.current = null;
        stochDSeriesRef.current = null;
        try { rsiChart.remove(); } catch (_) {}
        try { stochChart.remove(); } catch (_) {}
        rsiChartRef.current = null;
        stochChartRef.current = null;
      });
    }

    // Reset data-ready flag when chart is newly created
    chartDataReadyRef.current = false;
    prevDataKeyRef.current = "";

    // Signal the data effect that a fresh chart is ready — even if candles/coin/interval
    // haven't changed, the effect will re-run and call setData on the blank canvas.
    setChartVersion(v => v + 1);

    return () => {
      // Null series refs BEFORE removing chart so in-flight effects don't use disposed objects
      candleSeriesRef.current = null;
      sma21SeriesRef.current = null;
      sma200SeriesRef.current = null;
      volumeSeriesRef.current = null;
      volumeSmaSeriesRef.current = null;
      chartDataReadyRef.current = false;
      // Reset prevDataKeyRef so the next data effect treats incoming candles as a key change
      prevDataKeyRef.current = "";
      r1.disconnect();
      try { mainChart.remove(); } catch (_) {}
      mainChartRef.current = null;
      cleanups.forEach(fn => fn());
      if (layoutTickRafRef.current) cancelAnimationFrame(layoutTickRafRef.current);
      if (heavyIndicatorTimerRef.current) clearTimeout(heavyIndicatorTimerRef.current);
    };
  }, [theme, hideIndicators, coin, interval]);

  const scheduleHeavyIndicators = useCallback(
    (
      sorted: CandleData[],
      closes: number[],
      times: Time[],
      vols: number[],
      lastTime: Time,
      lastCandle: CandleData,
      hideInd: boolean,
    ) => {
      if (heavyIndicatorTimerRef.current) return;
      heavyIndicatorTimerRef.current = window.setTimeout(() => {
        heavyIndicatorTimerRef.current = null;
        const runId = ++heavyIndicatorRunRef.current;
        void (async () => {
          const usdt = usdtCandlesRef.current;
          const sm =
            usdt && usdt.length >= 21
              ? await computeSmmaSeries(closes, times)
              : { sma21: [], sma200: [], last21: null, last200: null, smaStatus: null };
          if (runId !== heavyIndicatorRunRef.current) return;
          if (!candleSeriesRef.current || !sma21SeriesRef.current || !sma200SeriesRef.current) return;
          if (!volumeSmaSeriesRef.current) return;
          if (!hideInd && (!rsiSeriesRef.current || !stochKSeriesRef.current || !stochDSeriesRef.current)) {
            return;
          }
          try {
            applySmmaToChart(
              sma21SeriesRef.current,
              sma200SeriesRef.current,
              sm.sma21,
              sm.sma200,
              lastTime,
              sorted.length,
              "tail",
            );
            if (vols.length >= 20) {
              const vs = calcSMA(vols, times, 20);
              if (vs.length > 0) volumeSmaSeriesRef.current.update(vs[vs.length - 1]!);
            }
            if (!hideInd && rsiSeriesRef.current && stochKSeriesRef.current && stochDSeriesRef.current) {
              const rsiData = calcRSI(closes, times, 14);
              if (rsiData.length > 0) {
                rsiSeriesRef.current.update(rsiData[rsiData.length - 1]!);
                setLastRSI(rsiData[rsiData.length - 1]!.value);
              }
              if (rsiData.length >= 14) {
                const { k, d } = calcStochRSI(rsiData, 14, 3, 3);
                if (k.length > 0) {
                  stochKSeriesRef.current.update(k[k.length - 1]!);
                  setLastK(k[k.length - 1]!.value);
                }
                if (d.length > 0) {
                  stochDSeriesRef.current.update(d[d.length - 1]!);
                  setLastD(d[d.length - 1]!.value);
                }
              }
            }
          } catch (e) {
            console.warn("[chart] heavy indicator refresh error:", e);
          }
        })();
      }, 220);
    },
    [],
  );

  // ── Data update — smart setData vs update(); SMA computed in Web Worker ──
  useEffect(() => {
    if (!displayCandles || displayCandles.length === 0) return;
    if (!candleSeriesRef.current || !mainChartRef.current) return;
    if (!sma21SeriesRef.current || !sma200SeriesRef.current) return;
    if (!volumeSeriesRef.current || !volumeSmaSeriesRef.current) return;
    if (!hideIndicators && (!rsiSeriesRef.current || !stochKSeriesRef.current || !stochDSeriesRef.current)) return;

    const sorted = displayCandles;
    const closes = sorted.map((c) => parsePrice(c.c));
    const times = sorted.map((c) => (c.t / 1000) as Time);
    const vols = sorted.map((c) => parsePrice(c.v));
    const lastCandle = sorted[sorted.length - 1]!;
    const lastTime = times[times.length - 1]!;

    const dataKey = `${coin}:${interval}:${usdtStrategyLive ? "usdt" : "hl"}`;
    const fingerprint = fingerprintCandleSeries(sorted, interval);
    const lastUsdt = usdtCandles?.[usdtCandles.length - 1];
    const strategyKey = `${usdtStrategyLive}:${usdtCandles?.length ?? 0}:${lastUsdt?.t ?? 0}:${lastUsdt?.c ?? ""}`;
    if (
      chartDataReadyRef.current &&
      prevDataKeyRef.current === dataKey &&
      lastChartFingerprintRef.current === fingerprint &&
      lastStrategyKeyRef.current === strategyKey
    ) {
      return;
    }

    const isKeyChange = prevDataKeyRef.current !== dataKey;
    const isFirstLoad = !chartDataReadyRef.current;
    const formingBarOnly =
      chartDataReadyRef.current &&
      !isKeyChange &&
      !isFirstLoad &&
      isFormingBarUpdate(prevCandlesLenRef.current, prevLastTimeRef.current, sorted, interval);

    if (formingBarOnly) {
      try {
        candleSeriesRef.current.update({
          time: lastTime,
          open: parsePrice(lastCandle.o),
          high: parsePrice(lastCandle.h),
          low: parsePrice(lastCandle.l),
          close: parsePrice(lastCandle.c),
        });
        volumeSeriesRef.current.update({
          time: lastTime,
          value: parsePrice(lastCandle.v),
          color:
            parsePrice(lastCandle.c) >= parsePrice(lastCandle.o)
              ? "rgba(38,166,154,0.6)"
              : "rgba(239,83,80,0.6)",
        });
        setLastVol(parsePrice(lastCandle.v));
      } catch (e) {
        console.warn("[chart] forming-bar update error:", e);
      }
      lastChartFingerprintRef.current = fingerprint;
      scheduleHeavyIndicators(sorted, closes, times, vols, lastTime, lastCandle, hideIndicators);
      return;
    }

    const runId = ++chartSmmaRunRef.current;
    if (heavyIndicatorTimerRef.current) {
      clearTimeout(heavyIndicatorTimerRef.current);
      heavyIndicatorTimerRef.current = null;
    }

    void (async () => {
      const sm = usdtStrategyLive
        ? await computeSmmaSeries(closes, times)
        : { sma21: [], sma200: [], last21: null, last200: null, smaStatus: null };
      if (runId !== chartSmmaRunRef.current) return;
      if (!candleSeriesRef.current || !mainChartRef.current) return;
      if (!sma21SeriesRef.current || !sma200SeriesRef.current) return;
      if (!volumeSeriesRef.current || !volumeSmaSeriesRef.current) return;
      if (!hideIndicators && (!rsiSeriesRef.current || !stochKSeriesRef.current || !stochDSeriesRef.current)) return;

      if (isKeyChange || isFirstLoad) {
        if (isKeyChange) preferredVisibleBarsRef.current = null;

        try {
          candleSeriesRef.current.setData(
            sorted.map((c, i) => ({
              time: times[i]!,
              open: parsePrice(c.o),
              high: parsePrice(c.h),
              low: parsePrice(c.l),
              close: parsePrice(c.c),
            })),
          );

          volumeSeriesRef.current.setData(
            sorted.map((c, i) => ({
              time: times[i]!,
              value: vols[i]!,
              color: parsePrice(c.c) >= parsePrice(c.o) ? "rgba(38,166,154,0.6)" : "rgba(239,83,80,0.6)",
            })),
          );
          setLastVol(vols[vols.length - 1] ?? null);

          if (vols.length >= 20) volumeSmaSeriesRef.current.setData(calcSMA(vols, times, 20));
          applySmmaToChart(
            sma21SeriesRef.current,
            sma200SeriesRef.current,
            sm.sma21,
            sm.sma200,
            lastTime,
            sorted.length,
            "full",
          );

          if (!hideIndicators && rsiSeriesRef.current && stochKSeriesRef.current && stochDSeriesRef.current) {
            const rsiData = calcRSI(closes, times, 14);
            if (rsiData.length > 0) {
              rsiSeriesRef.current.setData(rsiData);
              setLastRSI(rsiData[rsiData.length - 1]!.value);
            }
            if (rsiData.length >= 14) {
              const { k, d } = calcStochRSI(rsiData, 14, 3, 3);
              if (k.length > 0) {
                stochKSeriesRef.current.setData(k);
                setLastK(k[k.length - 1]!.value);
              }
              if (d.length > 0) {
                stochDSeriesRef.current.setData(d);
                setLastD(d[d.length - 1]!.value);
              }
            }
          }

          mainChartRef.current.timeScale().setVisibleLogicalRange(
            visibleLogicalRangeForBarCount(sorted.length, preferredVisibleBarsRef.current),
          );
        } catch (e) {
          console.warn("[chart] setData error:", e);
          return;
        }

        prevDataKeyRef.current = dataKey;
        prevCandlesLenRef.current = sorted.length;
        prevLastTimeRef.current = lastCandle.t;
        lastChartFingerprintRef.current = fingerprint;
        lastStrategyKeyRef.current = strategyKey;
        chartDataReadyRef.current = true;
        setLastRenderedDataKey(dataKey);
        return;
      }

      let preservedRange: { from: number; to: number } | null = null;
      try {
        preservedRange = mainChartRef.current.timeScale().getVisibleLogicalRange();
      } catch {
        preservedRange = null;
      }

      const lenChanged = sorted.length !== prevCandlesLenRef.current;
      const timeWentBackward = lastCandle.t < prevLastTimeRef.current;
      const hasGaps = countTimeGaps(sorted, interval) > 0;
      const lastBarOnly =
        !hasGaps &&
        !lenChanged &&
        !timeWentBackward &&
        lastCandle.t === prevLastTimeRef.current;

      if (!lastBarOnly) {
        try {
          candleSeriesRef.current.setData(
            sorted.map((c, i) => ({
              time: times[i]!,
              open: parsePrice(c.o),
              high: parsePrice(c.h),
              low: parsePrice(c.l),
              close: parsePrice(c.c),
            })),
          );
          volumeSeriesRef.current.setData(
            sorted.map((c, i) => ({
              time: times[i]!,
              value: vols[i]!,
              color: parsePrice(c.c) >= parsePrice(c.o) ? "rgba(38,166,154,0.6)" : "rgba(239,83,80,0.6)",
            })),
          );
          if (vols.length >= 20) volumeSmaSeriesRef.current.setData(calcSMA(vols, times, 20));
          applySmmaToChart(
            sma21SeriesRef.current,
            sma200SeriesRef.current,
            sm.sma21,
            sm.sma200,
            lastTime,
            sorted.length,
            "full",
          );
          setLastVol(vols[vols.length - 1] ?? null);

          if (!hideIndicators && rsiSeriesRef.current && stochKSeriesRef.current && stochDSeriesRef.current) {
            const rsiData = calcRSI(closes, times, 14);
            if (rsiData.length > 0) {
              rsiSeriesRef.current.setData(rsiData);
              setLastRSI(rsiData[rsiData.length - 1]!.value);
            }
            if (rsiData.length >= 14) {
              const { k, d } = calcStochRSI(rsiData, 14, 3, 3);
              if (k.length > 0) {
                stochKSeriesRef.current.setData(k);
                setLastK(k[k.length - 1]!.value);
              }
              if (d.length > 0) {
                stochDSeriesRef.current.setData(d);
                setLastD(d[d.length - 1]!.value);
              }
            }
          }

          if (preservedRange) {
            try {
              mainChartRef.current.timeScale().setVisibleLogicalRange(preservedRange);
            } catch {
              /* ignore */
            }
          }
        } catch (e) {
          console.warn("[chart] bulk setData error:", e);
        }
      } else {
        try {
          candleSeriesRef.current.update({
            time: lastTime,
            open: parsePrice(lastCandle.o),
            high: parsePrice(lastCandle.h),
            low: parsePrice(lastCandle.l),
            close: parsePrice(lastCandle.c),
          });

          volumeSeriesRef.current.update({
            time: lastTime,
            value: parsePrice(lastCandle.v),
            color: parsePrice(lastCandle.c) >= parsePrice(lastCandle.o) ? "rgba(38,166,154,0.6)" : "rgba(239,83,80,0.6)",
          });
          setLastVol(parsePrice(lastCandle.v));

          applySmmaToChart(
            sma21SeriesRef.current,
            sma200SeriesRef.current,
            sm.sma21,
            sm.sma200,
            lastTime,
            sorted.length,
            lenChanged ? "full" : "tail",
          );
          if (vols.length >= 20) {
            const vs = calcSMA(vols, times, 20);
            if (vs.length > 0) {
              if (lenChanged) volumeSmaSeriesRef.current.setData(vs);
              else volumeSmaSeriesRef.current.update(vs[vs.length - 1]!);
            }
          }

          if (!hideIndicators && rsiSeriesRef.current && stochKSeriesRef.current && stochDSeriesRef.current) {
            const rsiData = calcRSI(closes, times, 14);
            if (rsiData.length > 0) {
              rsiSeriesRef.current.update(rsiData[rsiData.length - 1]!);
              setLastRSI(rsiData[rsiData.length - 1]!.value);
            }
            if (rsiData.length >= 14) {
              const { k, d } = calcStochRSI(rsiData, 14, 3, 3);
              if (k.length > 0) {
                stochKSeriesRef.current.update(k[k.length - 1]!);
                setLastK(k[k.length - 1]!.value);
              }
              if (d.length > 0) {
                stochDSeriesRef.current.update(d[d.length - 1]!);
                setLastD(d[d.length - 1]!.value);
              }
            }
          }
        } catch (e) {
          console.warn("[chart] update error:", e);
        }
        if (preservedRange) {
          try {
            mainChartRef.current.timeScale().setVisibleLogicalRange(preservedRange);
          } catch {
            /* ignore */
          }
        }
      }

      prevCandlesLenRef.current = sorted.length;
      prevLastTimeRef.current = lastCandle.t;
      lastChartFingerprintRef.current = fingerprint;
      lastStrategyKeyRef.current = strategyKey;
      chartDataReadyRef.current = true;
      setLastRenderedDataKey(dataKey);
    })();
  }, [displayCandles, parsePrice, hideIndicators, coin, interval, chartVersion, scheduleHeavyIndicators, usdtStrategyLive, usdtCandles]);

  useEffect(() => {
    setNativeTpslOverride({ tp: null, sl: null });
  }, [coin]);

  const tpslPriceSynced = (a: number, b: number) =>
    Math.abs(a - b) <= Math.max(1e-12, Math.abs(b) * 1e-9);

  useEffect(() => {
    if (!chartPosition) {
      setNativeTpslOverride({ tp: null, sl: null });
      return;
    }
    const { tpPrice, slPrice } = selectTpSlOrders(coin, chartPosition, overlayOrders);
    setNativeTpslOverride((o) => {
      const nextTp = o.tp != null && tpPrice != null && tpslPriceSynced(o.tp, tpPrice) ? null : o.tp;
      const nextSl = o.sl != null && slPrice != null && tpslPriceSynced(o.sl, slPrice) ? null : o.sl;
      if (nextTp === o.tp && nextSl === o.sl) return o;
      return { tp: nextTp, sl: nextSl };
    });
  }, [coin, chartPosition, overlayOrders]);

  // A previous selection may still be in state for a render after a TF change.
  // Draw and scale only the current Binance scan, including developing and broken patterns.
  const lockedPins = useMemo(() => pinsOnChart(coin, interval), [pinsOnChart, coin, interval]);

  const outlineSignals = useMemo(() => {
    const live =
      patternScanEnabled && usdtStrategyLive && lastRenderedDataKey === `${coin}:${interval}:usdt`
        ? tfPatternSignals.filter((s) => (s.sketch?.lines.length ?? 0) >= 2)
        : [];
    return live.filter(
      (s) =>
        !s.sketch ||
        !liveSketchIsPinned(lockedPins, {
          coin: s.coin,
          timeframe: s.timeframe,
          patternName: s.patternName,
          sketch: s.sketch,
        }),
    );
  }, [patternScanEnabled, usdtStrategyLive, lastRenderedDataKey, coin, interval, tfPatternSignals, lockedPins]);

  useEffect(() => {
    const scale = mainChartRef.current?.timeScale();
    const range = scale?.getVisibleLogicalRange();
    if (!scale || !range || !outlineSignals.length) return;
    // Make room for long 1m/5m poles on first load. Respect a trader's zoom/pan.
    const right = prevCandlesLenRef.current - 1 + CHART_FUTURE_BAR_PADDING;
    if (Math.abs(range.to - right) > 1 || Math.abs(range.from - (right - DEFAULT_VISIBLE_BARS - CHART_FUTURE_BAR_PADDING)) > 1) return;
    const earliest = Math.min(...outlineSignals.flatMap((s) => s.sketch!.lines.map((ln) => ln.a.time)));
    const left = scale.timeToIndex(earliest as Time);
    if (left != null && left - 6 < range.from) scale.setVisibleLogicalRange({ from: left - 6, to: range.to });
  }, [outlineSignals, chartVersion]);

  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    const { tpPrice, slPrice } = selectTpSlOrders(coin, chartPosition, overlayOrders);
    const ghosts = chartPosition && ghostTpslPrices(
      chartPosition.entryPrice, chartPosition.markPrice, chartPosition.side === "long",
      (nativeTpslOverride.tp ?? tpPrice) != null, (nativeTpslOverride.sl ?? slPrice) != null,
    );
    const selectedSketch = outlineSignals[0]?.sketch;
    const extras = [
      chartPosition?.entryPrice,
      chartPosition?.liquidationPrice,
      ghosts?.ghostTp,
      ghosts?.ghostSl,
      tpPrice,
      slPrice,
      nativeTpslOverride.tp,
      nativeTpslOverride.sl,
      ...(selectedSketch?.levels ?? []).map((l) => l.price),
      ...(selectedSketch?.lines ?? []).flatMap((ln) => [ln.a.price, ln.b.price]),
      ...(lockedPins[0]?.sketch.levels ?? []).map((l) => l.price),
      ...(lockedPins[0]?.sketch.lines ?? []).flatMap((ln) => [ln.a.price, ln.b.price]),
    ].filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0);
    series.applyOptions({
      autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
        const res = original();
        if (!res?.priceRange || extras.length === 0) return res;
        let min = res.priceRange.minValue;
        let max = res.priceRange.maxValue;
        for (const px of extras) {
          min = Math.min(min, px);
          max = Math.max(max, px);
        }
        const pad = Math.max((max - min) * 0.04, max * 0.0008);
        return {
          ...res,
          priceRange: { minValue: min - pad, maxValue: max + pad },
        };
      },
    });
    // Autoscaling can move a draggable hit band without a time-range event.
    const frame = requestAnimationFrame(() => setChartLayoutTick((tick) => tick + 1));
    return () => cancelAnimationFrame(frame);
  }, [coin, chartPosition, overlayOrders, nativeTpslOverride, chartVersion, outlineSignals, activeSignal?.id, lockedPins]);

  const onTpslPendingCommit = useCallback((kind: "tp" | "sl", price: number) => {
    setNativeTpslOverride((o) => ({ ...o, [kind]: price }));
  }, []);

  const onTpslPendingClear = useCallback((kind: "tp" | "sl") => {
    setNativeTpslOverride((o) => ({ ...o, [kind]: null }));
  }, []);

  const isBullish = smaStatus?.isBullish ?? true;
  const patternOverlayLeft = drawingEnabled ? "left-12" : "left-2";
  const patternAuthStatus =
    patternsErrorDetail && typeof patternsErrorDetail === "object" && "status" in patternsErrorDetail
      ? (patternsErrorDetail as Error & { status?: number }).status
      : undefined;
  const patternsScanComplete = signals !== undefined && !patternsFetching;

  // ── Render ──
  return (
    <div ref={outerRef} className={`flex flex-col overflow-hidden ${className}`} style={{ background: BG }}>

      {/* ── Main chart pane ── */}
      <div
        style={{ flexGrow: weights[0], minHeight: 100 }}
        className="relative isolate overflow-hidden flex flex-col min-h-[100px]"
        data-chart-layout-tick={chartLayoutTick}
      >
        {drawingEnabled ? (
          <ChartDrawingProvider
            enabled={drawingEnabled}
            orderDragging={tpslDragging}
            coin={coin}
            interval={interval}
            chartRef={mainChartRef}
            seriesRef={candleSeriesRef}
            paneRef={chartPaneRef}
            layoutTick={chartLayoutTick}
            chartReadyTick={chartVersion}
          >
            <div className="flex flex-1 flex-row min-h-0 h-full">
              <ChartDrawingLeftToolbar />
              <div
                ref={chartPaneRef}
                className="relative flex-1 min-w-0 isolate overflow-hidden"
              >
                <div ref={mainContainerRef} className="absolute inset-0 z-0" data-testid="pattern-chart" />
                <ApexSovereign
                  coin={coin}
                  currentPrice={currentPrice ?? 0}
                  chartPaneRef={mainContainerRef}
                  candleSeriesRef={candleSeriesRef}
                  chartVersion={chartVersion}
                  chartLayoutTick={chartLayoutTick}
                  pendingOverride={nativeTpslOverride}
                  onPendingCommit={onTpslPendingCommit}
                  onPendingClear={onTpslPendingClear}
                  onDraggingChange={setTpslDragging}
                />
                <ChartOrderLines
                  coin={coin}
                  currentPrice={currentPrice ?? 0}
                  visiblePriceRange={visiblePriceRange}
                  tpslRenderedExternally
                  entryRenderedExternally
                  liqRenderedExternally
                />
                <ChartDrawingCanvas />
                <ChartPatternOutlines
                  lockedPins={lockedPins}
                  outlineSignals={outlineSignals}
                  displayCandles={displayCandles}
                  mainChartRef={mainChartRef}
                  candleSeriesRef={candleSeriesRef}
                  mainContainerRef={mainContainerRef}
                  chartLayoutTick={chartLayoutTick}
                  chartVersion={chartVersion}
                  orderGutter={chartPosition ? ORDER_TAG_WIDTH : 0}
                />
                <ChartDrawingInteractionLayer />
                <ChartCandleCountdown
                  interval={interval}
                  candles={candles}
                  chartRef={mainChartRef}
                  seriesRef={candleSeriesRef}
                  paneRef={chartPaneRef}
                  layoutTick={chartLayoutTick}
                />
                {showChartLoadingOverlay && (
                  <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#131722]/80 backdrop-blur-sm">
                    <div className="flex flex-col items-center gap-2">
                      <svg className="animate-spin h-7 w-7 text-[#b2b5be]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                      </svg>
                      <span className="text-[11px] text-[#b2b5be]">
                        {isRetryingEmptyCandles ? "Retrying chart data…" : "Loading chart…"}
                      </span>
                    </div>
                  </div>
                )}
                {showNoDataFallback && (
                  <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#131722]">
                    <div className="flex flex-col items-center gap-3">
                      <p className="text-[#b2b5be] text-sm">No chart data available</p>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-[#2a3249] bg-[#1b2035] text-[#b2b5be] hover:bg-[#252a40] hover:text-white"
                        onClick={() => void refetchCandles()}
                        data-testid="button-retry-chart-data"
                      >
                        Retry chart
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </ChartDrawingProvider>
        ) : (
          <div ref={chartPaneRef} className="relative flex-1 isolate overflow-hidden">
            <div ref={mainContainerRef} className="absolute inset-0 z-0" data-testid="pattern-chart" />
            <ApexSovereign
              coin={coin}
              currentPrice={currentPrice ?? 0}
              chartPaneRef={mainContainerRef}
              candleSeriesRef={candleSeriesRef}
              chartVersion={chartVersion}
              chartLayoutTick={chartLayoutTick}
              pendingOverride={nativeTpslOverride}
              onPendingCommit={onTpslPendingCommit}
              onPendingClear={onTpslPendingClear}
              onDraggingChange={setTpslDragging}
            />
            <ChartOrderLines
              coin={coin}
              currentPrice={currentPrice ?? 0}
              visiblePriceRange={visiblePriceRange}
              tpslRenderedExternally
              entryRenderedExternally
              liqRenderedExternally
            />
            <ChartPatternOutlines
              lockedPins={lockedPins}
              outlineSignals={outlineSignals}
              displayCandles={displayCandles}
              mainChartRef={mainChartRef}
              candleSeriesRef={candleSeriesRef}
              mainContainerRef={mainContainerRef}
              chartLayoutTick={chartLayoutTick}
              chartVersion={chartVersion}
              orderGutter={chartPosition ? ORDER_TAG_WIDTH : 0}
            />
            <ChartCandleCountdown
              interval={interval}
              candles={candles}
              chartRef={mainChartRef}
              seriesRef={candleSeriesRef}
              paneRef={chartPaneRef}
              layoutTick={chartLayoutTick}
            />
            {showChartLoadingOverlay && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#131722]/80 backdrop-blur-sm">
                <div className="flex flex-col items-center gap-2">
                  <svg className="animate-spin h-7 w-7 text-[#b2b5be]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                  </svg>
                  <span className="text-[11px] text-[#b2b5be]">
                    {isRetryingEmptyCandles ? "Retrying chart data…" : "Loading chart…"}
                  </span>
                </div>
              </div>
            )}
            {showNoDataFallback && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#131722]">
                <div className="flex flex-col items-center gap-3">
                  <p className="text-[#b2b5be] text-sm">No chart data available</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-[#2a3249] bg-[#1b2035] text-[#b2b5be] hover:bg-[#252a40] hover:text-white"
                    onClick={() => void refetchCandles()}
                    data-testid="button-retry-chart-data"
                  >
                    Retry chart
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Volume label */}
        <div
          className={cn(
            "absolute top-1 z-10 pointer-events-none flex items-center gap-1",
            drawingEnabled ? "left-12" : "left-1",
          )}
        >
          <span className="text-[10px] text-[#b2b5be] font-mono">Volume SMA</span>
          {lastVol !== null && <span className="text-[10px] text-[#f59e0b] font-mono">{fmtVol(lastVol)}</span>}
          {usdtStrategyLive && candles && candles.length > 0 ? (
            <span className="text-[9px] text-[#6b7a99] font-mono ml-1">
              exec HL USDC {parsePrice(candles[candles.length - 1]!.c).toFixed(2)}
            </span>
          ) : null}
        </div>

        {/* SMA legend — USDT 21/200 */}
        <div className="absolute top-1 right-8 z-10 pointer-events-none flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="inline-block w-4 h-0.5 bg-white" />
            <span className="text-[9px] text-[#b2b5be]">USDT SMA 21</span>
          </span>
          <span className="flex items-center gap-1" style={{ opacity: usdtStrategyLive && (usdtCandles?.length ?? 0) >= 200 ? 1 : 0.35 }}>
            <span className="inline-block w-4 h-0.5" style={{ background: "#f5e642" }} />
            <span className="text-[9px] text-[#b2b5be]">
              USDT SMA 200{!usdtStrategyLive || (usdtCandles?.length ?? 0) < 200 ? " (N/A)" : ""}
            </span>
          </span>
          <span className="text-[9px] font-mono text-[#8c9ab5]">
            {usdtStrategyLive ? "Binance USDT" : "USDT feed unavailable"}
          </span>
        </div>

        {/* Pattern readout — top-left on the price pane */}
        {usdtBlocked ? (
          <Card
            className={cn(
              "absolute top-2 p-3 bg-[#1a2035]/95 backdrop-blur-sm border border-amber-700/50 shadow-xl max-w-[min(92vw,300px)] z-40 pointer-events-none",
              patternOverlayLeft,
            )}
            data-testid="chart-usdt-unavailable"
          >
            <div className="flex items-center gap-1.5 mb-1.5">
              <AlertCircle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
              <span className="text-[11px] font-bold text-amber-300">USDT strategy unavailable</span>
            </div>
            <p className="text-[9px] text-[#c4cde0] leading-relaxed">{usdtWarning}</p>
          </Card>
        ) : patternScanEnabled && activeSignal ? (
          <Card
            className={cn(
              "absolute top-2 p-3 bg-[#1a2035]/95 backdrop-blur-sm border border-primary/30 shadow-xl max-w-[min(92vw,280px)] z-40 pointer-events-none",
              patternOverlayLeft,
            )}
            data-testid="chart-pattern-insight"
          >
            {/* Header */}
            <div className="flex items-center gap-1.5 mb-2">
              {activeSignal.bias === "bullish"
                ? <TrendingUp className="h-3.5 w-3.5 text-green-400 shrink-0" />
                : activeSignal.bias === "bearish"
                ? <TrendingDown className="h-3.5 w-3.5 text-red-400 shrink-0" />
                : <AlertCircle className="h-3.5 w-3.5 text-yellow-400 shrink-0" />}
              <span className={`text-[11px] font-bold ${activeSignal.counterTrend ? "text-orange-300" : activeSignal.bias === "bullish" ? "text-green-300" : activeSignal.bias === "bearish" ? "text-red-300" : "text-yellow-300"}`}>
                {overlayHeadline(activeSignal)}
              </span>
              <Badge className={`ml-auto text-[8px] px-1 shrink-0 ${activeSignalStatus?.className ?? "bg-emerald-800"}`}>
                {activeSignalStatus?.label ?? "DEVELOPED"}
              </Badge>
            </div>
            <div className="flex items-center gap-1.5 mb-2">
              <p className="text-[10px] font-medium text-[#e8ecf1]">{activeSignal.patternName}</p>
              <Badge variant="outline" className="h-4 px-1 text-[8px] leading-none shrink-0">
                {activeSignal.timeframe}
              </Badge>
            </div>
            {/* Tradeable badge */}
              <div className={`rounded px-2 py-1 mb-2 ${activeSignal.patternStatus === "forming" ? "bg-amber-900/40 border border-amber-700/50" : activeSignal.tradeable ? "bg-green-900/50 border border-green-700/50" : "bg-orange-900/30 border border-orange-700/30"}`}>
              <p className={`text-[10px] font-semibold ${activeSignal.patternStatus === "forming" ? "text-amber-200" : activeSignal.tradeable ? "text-green-300" : "text-orange-300"}`}>
                {!activeSignal.sketch
                  ? "Trend context only — no pattern entry"
                  : activeSignal.patternStatus === "forming"
                  ? "Forming — mark trigger & invalidation, wait for the close"
                  : activeSignal.patternStatus === "breakout_watch"
                    ? "Testing the trigger — wait for a decisive close"
                  : "Developed — break confirmed, don't chase"}
              </p>
            </div>

            {/* MA filter reason */}
            <p className="text-[11px] text-[#c4cde0] mb-2 leading-snug">{liveSmmaReason}</p>

            {/* SMA values */}
            <div className="flex gap-3 text-[9px] mb-2">
              <span className="flex items-center gap-1">
                <span className="w-3 h-0.5 bg-white inline-block" />
                <span className="text-[#8c9ab5]">USDT SMA 21</span>
                <span className="font-mono text-[#e8ecf1]">{displayedSma21 == null ? "N/A" : formatPatternPrice(displayedSma21)}</span>
              </span>
              <span className="flex items-center gap-1">
                <span className="w-3 h-0.5 inline-block" style={{ background: "#f5e642" }} />
                <span className="text-[#8c9ab5]">USDT SMA 200</span>
                <span className="font-mono text-[#e8ecf1]">{displayedSma200 == null ? "N/A" : formatPatternPrice(displayedSma200)}</span>
              </span>
            </div>
            <p className="text-[8px] text-[#6b7a99] mb-2">{smmaLabel}</p>

            {/* Educational note */}
            <div className="border-t border-[#2a3249] pt-1.5 space-y-1.5">
              <p className="text-[11px] text-[#b2b5be] leading-snug">{activeSignal.educationalNote}</p>
              {activeSignal.whatToWatch ? (
                <p className="text-[11px] text-amber-200/90 leading-snug">
                  <span className="font-semibold text-amber-400">Next: </span>
                  {activeSignal.whatToWatch}
                </p>
              ) : null}
              {activeSignal.invalidation ? (
                <p className="text-[11px] text-[#b2b5be] leading-snug">
                  <span className="font-semibold text-rose-300">Invalid if: </span>
                  {activeSignal.invalidation}
                </p>
              ) : null}
              {activeSignal.risks ? (
                <p className="text-[11px] text-[#b2b5be] leading-snug">
                  <span className="font-semibold text-amber-400">Risks: </span>
                  {activeSignal.risks}
                </p>
              ) : null}
            </div>
          </Card>
        ) : patternScanEnabled && patternsFetching && !activeSignal ? (
          <Card
            className={cn(
              "absolute top-2 p-2.5 bg-[#1a2035]/95 backdrop-blur-sm border border-[#2a3249] shadow-lg max-w-[min(92vw,240px)] z-40 pointer-events-none",
              patternOverlayLeft,
            )}
            data-testid="chart-pattern-scanning"
          >
            <p className="text-[10px] font-medium text-[#b2b5be]">Scanning patterns…</p>
            <p className="text-[9px] text-[#6b7a99] mt-1">
              {coin} · {interval}
            </p>
          </Card>
        ) : patternScanEnabled && patternsError ? (
          <Card
            className={cn(
              "absolute top-2 p-2.5 bg-[#1a2035]/95 backdrop-blur-sm border border-orange-700/40 shadow-lg max-w-[min(92vw,260px)] z-40 pointer-events-auto",
              patternOverlayLeft,
            )}
            data-testid="chart-pattern-error"
          >
            <p className="text-[10px] font-semibold text-orange-300">
              {patternAuthStatus === 403 ? "Pro required for the market scanner" : "Pattern scan unavailable"}
            </p>
            <p className="text-[9px] text-[#6b7a99] mt-1 leading-relaxed">
              {patternAuthStatus === 401
                ? "Connect your wallet to load pattern readouts."
                : patternAuthStatus === 403
                  ? "Upgrade to Pro to see forming pattern names on the chart."
                  : "Could not reach the pattern scanner. Try again."}
            </p>
            {patternAuthStatus !== 403 ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-2 h-7 text-[10px] border-[#2a3249] bg-[#1b2035] text-[#b2b5be]"
                onClick={() => void refetchPatterns()}
              >
                Retry scan
              </Button>
            ) : null}
          </Card>
        ) : patternScanEnabled && patternsScanComplete && !activeSignal ? (
          <Card
            className={cn(
              "absolute top-2 p-2.5 bg-[#1a2035]/90 backdrop-blur-sm border border-[#2a3249] shadow-lg max-w-[min(92vw,240px)] z-40 pointer-events-none",
              patternOverlayLeft,
            )}
            data-testid="chart-pattern-none"
          >
            <p className="text-[10px] font-medium text-[#b2b5be]">No pattern detected</p>
            <p className="text-[9px] text-[#6b7a99] mt-1">
              {coin} · {interval} — geometry scan is clear for now.
            </p>
          </Card>
        ) : smaStatus ? (
          <div
            className={cn(
              "absolute top-2 z-30 pointer-events-none max-w-[min(90vw,220px)]",
              patternOverlayLeft,
            )}
          >
            <div className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${isBullish ? "text-green-400" : "text-red-400"}`}
              style={{ background: "rgba(19,23,34,0.7)" }}>
              {isBullish ? "21 > 200 · Bullish bias" : "21 < 200 · Bearish bias"}
            </div>
          </div>
        ) : null}
        <EntryPatternPinBar
          pins={lockedPins}
          onRemove={removePin}
          onClearAll={() => clearChartPins(coin, interval)}
          className={drawingEnabled ? "left-12" : "left-2"}
        />
      </div>

      {!hideIndicators && (
        <PremiumFeatureLock
          locked={lockPremiumIndicatorStack}
          featureLabel="Pattern scanner & indicators"
          title="Upgrade to Pro"
          subtitle="Unlock RSI / Stoch RSI, Morning Star–style scans, and full pattern readouts."
          className="flex flex-col flex-1 min-h-0"
        >
          <>
            {/* ── Drag handle: main (price + volume) ↔ RSI ── */}
            <div
              role="separator"
              aria-orientation="horizontal"
              title="Drag to resize chart vs indicators"
              onPointerDown={startResizeDrag(0)}
              className="flex-shrink-0 cursor-row-resize touch-none group select-none"
              style={{ height: HANDLE_PX, background: BORDER }}
            >
              <div className="w-full h-full group-hover:bg-blue-500/60 transition-colors rounded-sm" />
            </div>

            {/* ── RSI pane ── */}
            <div style={{ flexGrow: weights[1], minHeight: 50, background: BG_IND }} className="relative overflow-hidden">
              <div ref={rsiContainerRef} className="absolute inset-0" />
              <div className="absolute top-0.5 left-1 z-10 pointer-events-none flex items-center gap-1.5">
                <span className="text-[10px] text-[#b2b5be] font-mono">RSI</span>
                <span className="text-[10px] text-[#b2b5be] font-mono">14</span>
                {lastRSI !== null && <span className="text-[10px] font-mono" style={{ color: "#a78bfa" }}>{lastRSI.toFixed(2)}</span>}
              </div>
            </div>

            {/* ── Drag handle: RSI ↔ Stoch ── */}
            <div
              role="separator"
              aria-orientation="horizontal"
              title="Drag to resize RSI vs Stoch"
              onPointerDown={startResizeDrag(1)}
              className="flex-shrink-0 cursor-row-resize touch-none group select-none"
              style={{ height: HANDLE_PX, background: BORDER }}
            >
              <div className="w-full h-full group-hover:bg-blue-500/60 transition-colors rounded-sm" />
            </div>

            {/* ── Stoch RSI pane ── */}
            <div style={{ flexGrow: weights[2], minHeight: 50, background: BG_IND }} className="relative overflow-hidden">
              <div ref={stochContainerRef} className="absolute inset-0" />
              <div className="absolute top-0.5 left-1 z-10 pointer-events-none flex items-center gap-1.5">
                <span className="text-[10px] text-[#b2b5be] font-mono">Stoch RSI</span>
                <span className="text-[10px] text-[#b2b5be] font-mono">14 14 3 3</span>
                {lastK !== null && <span className="text-[10px] font-mono" style={{ color: "#2962ff" }}>{lastK.toFixed(2)}</span>}
                {lastD !== null && <span className="text-[10px] font-mono" style={{ color: "#ff6d00" }}>{lastD.toFixed(2)}</span>}
              </div>
            </div>
          </>
        </PremiumFeatureLock>
      )}

      {/* Hidden RSI/Stoch containers — kept in DOM so refs are always mounted */}
      {hideIndicators && (
        <div style={{ display: "none" }}>
          <div ref={rsiContainerRef} />
          <div ref={stochContainerRef} />
        </div>
      )}
    </div>
  );
}

export const PatternChart = memo(PatternChartComponent);
