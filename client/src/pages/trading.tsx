import { useState, useEffect, useMemo, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { isDemoTradingPath, isTradingWorkspacePath } from "@/lib/trading-workspace";
import { setDemoMode } from "@/lib/demo-trading-store";
import { PatternChart } from "@/components/pattern-chart";
import { TradingViewChart } from "@/components/trading-view-chart";
import { SymbolSelector } from "@/components/symbol-selector";
import { OrderBook } from "@/components/order-book";
import { RecentTrades } from "@/components/recent-trades";
import { OrderEntry, type OrderSubmitPayload } from "@/components/order-entry";
import { AccountEquity } from "@/components/account-equity";
import { ChartBalanceBar } from "@/components/chart-balance-bar";
import { TradingPnlCards } from "@/components/trading-pnl-cards";
import { BottomTradingPanel } from "@/components/bottom-trading-panel";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import { useSubscription } from "@/hooks/use-subscription";
import { usePaywall } from "@/lib/paywall-context";
import { Settings, BookOpen, Brain, ArrowUpDown, Maximize2, Minimize2, Lock, Loader2 } from "lucide-react";
import { useTrading } from "@/lib/trading-context";
import { useWallet } from "@/lib/wallet-context";
import { cn } from "@/lib/utils";
import { PoweredByHyperliquid } from "@/components/powered-by-hyperliquid";
import { coinToTradingViewSymbol } from "@/lib/tradingview-symbol";
import { persistTradingViewWorkspace } from "@/lib/tradingview-chart-url";
import { useEntryPatternPins } from "@/components/entry-pattern-pins-context";
import { pickFeaturedChartSignals, type PatternSketch } from "@shared/pattern-sketch";

const LS_COIN = "eq_trading_coin";
const LS_TF = "eq_trading_timeframe";
const LS_CHART_ENGINE = "eq_chart_engine";

type ChartEngine = "hyperliquid" | "tradingview";

const TF_TO_INTERVAL: Record<string, string> = {
  "1": "1m", "3": "3m", "5": "5m", "15": "15m", "30": "30m",
  "60": "1h", "120": "2h", "240": "4h", "D": "1d",
};

const timeframes = [
  { value: "1", label: "1m" },
  { value: "3", label: "3m" },
  { value: "5", label: "5m" },
  { value: "15", label: "15m" },
  { value: "30", label: "30m" },
  { value: "60", label: "1h" },
  { value: "120", label: "2h" },
  { value: "240", label: "4h" },
  { value: "D", label: "1D" },
];

interface TradingProps {
  visible?: boolean;
}

type MobileTab = "chart" | "orderbook" | "trades";

export default function Trading({ visible = true }: TradingProps) {
  const [coin, setCoin] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("coin");
    if (q) return q;
    try {
      const saved = localStorage.getItem(LS_COIN);
      if (saved) return saved;
    } catch { /* ignore */ }
    return "BTC";
  });
  const [timeframe, setTimeframe] = useState(() => {
    try {
      const saved = localStorage.getItem(LS_TF);
      if (saved && TF_TO_INTERVAL[saved]) return saved;
    } catch { /* ignore */ }
    return "5";
  });
  const [chartEngine, setChartEngine] = useState<ChartEngine>(() => {
    try {
      const v = localStorage.getItem(LS_CHART_ENGINE);
      if (v === "tradingview" || v === "hyperliquid") return v;
    } catch { /* ignore */ }
    return "hyperliquid";
  });
  const [showOrderBook, setShowOrderBook] = useState(false);
  const [orderBookMode, setOrderBookMode] = useState<"book" | "trades">("book");
  const [showAIChart, setShowAIChart] = useState(true);
  const [showIndicators, setShowIndicators] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>("chart");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isResolvingCoin, setIsResolvingCoin] = useState(false);
  const { pathname, search } = useLocation();
  const demoOn = isDemoTradingPath(pathname);
  const { toast } = useToast();
  const { updatePrices, refreshAccount, connected: tradingConnected } = useTrading();
  const { openPaywall } = usePaywall();
  const { hasAccess, isConnected } = useSubscription();
  const { address: walletAddr } = useWallet();
  const { pinOnFill } = useEntryPatternPins();

  useEffect(() => {
    setDemoMode(demoOn);
  }, [demoOn]);

  // When navigating to /trading?coin=XXX, /trade?coin=XXX, or /demo?coin=XXX, sync selected coin.
  useEffect(() => {
    if (!isTradingWorkspacePath(pathname)) return;
    const params = new URLSearchParams(search || window.location.search);
    if (params.get("tv_session") === "1") {
      setChartEngine("tradingview");
      try {
        localStorage.setItem(LS_CHART_ENGINE, "tradingview");
      } catch {
        /* ignore */
      }
    }
    const coinParam = params.get("coin");
    if (coinParam) {
      setIsResolvingCoin(true);
      setCoin(coinParam);
    }
  }, [pathname, search]);

  useEffect(() => {
    if (!tradingConnected) return;
    void refreshAccount({ silent: true });
  }, [coin, tradingConnected, refreshAccount]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_COIN, coin);
    } catch { /* ignore */ }
  }, [coin]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_TF, timeframe);
    } catch { /* ignore */ }
  }, [timeframe]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_CHART_ENGINE, chartEngine);
    } catch { /* ignore */ }
  }, [chartEngine]);

  const chartInterval = TF_TO_INTERVAL[timeframe] || "5m";

  const { data: eduPatternsRaw } = useQuery({
    queryKey: ["trade-journal-patterns", coin, chartInterval, walletAddr ?? ""],
    queryFn: async () => {
      const u = new URL("/api/signals/patterns", window.location.origin);
      u.searchParams.set("coins", coin);
      u.searchParams.set("timeframes", chartInterval);
      u.searchParams.set("nocache", "1");
      const headers: Record<string, string> = {};
      if (walletAddr?.trim()) {
        const w = walletAddr.trim();
        headers["x-wallet-address"] = w;
        headers.Authorization = `Bearer ${w}`;
      }
      const res = await fetch(u.toString(), { headers });
      if (!res.ok) throw new Error("Failed to load patterns");
      return res.json();
    },
    enabled: visible && hasAccess("ai_signals") && !coin.startsWith("@"),
    staleTime: 12_000,
    refetchInterval: visible && hasAccess("ai_signals") && !coin.startsWith("@") ? 25_000 : false,
  });

  const aiPatternStatusForJournal = useMemo(() => {
    const eduPatterns = Array.isArray(eduPatternsRaw) ? eduPatternsRaw : [];
    const rows = eduPatterns.filter(
      (p: { coin?: string; timeframe?: string }) => p.coin === coin && p.timeframe === chartInterval,
    );
    if (rows.length === 0) return null;
    const rank = (s: string) =>
      s === "developed" || s === "breakout_watch" ? 2 : s === "forming" ? 1 : 0;
    rows.sort(
      (a: { patternStatus?: string }, b: { patternStatus?: string }) =>
        rank(String(b.patternStatus || "")) - rank(String(a.patternStatus || "")),
    );
    const top = rows[0]?.patternStatus;
    if (top === "developed" || top === "breakout_watch" || top === "forming") return top;
    return null;
  }, [eduPatternsRaw, coin, chartInterval]);

  // Tier 1: anyone can use the native chart; Tier 2: AI scans + indicator stack are Pro-gated in-chart
  const canUseAIPatterns = hasAccess("ai_signals");
  const lockPremiumIndicatorStack = showIndicators && !canUseAIPatterns;

  const handleAIChartToggle = (checked: boolean) => {
    setShowAIChart(checked);
  };

  const switchToAiChart = useCallback(() => {
    setChartEngine("hyperliquid");
    try {
      localStorage.setItem(LS_CHART_ENGINE, "hyperliquid");
    } catch {
      /* ignore */
    }
  }, []);

  const handleTradingViewUnavailable = useCallback(() => {
    switchToAiChart();
    toast({
      title: "Switched to Chart",
      description: "TradingView was unavailable for this market or browser, so the native chart was opened instead.",
    });
  }, [toast, switchToAiChart]);

  const { data: tickers = [], dataUpdatedAt, isFetching } = useQuery<any[]>({
    queryKey: ["/api/hyperliquid/tickers"],
    refetchInterval: visible ? 3000 : false,
    enabled: visible,
  });

  // Resolve coin name → @N spot identifier if needed.
  // Spot balances from the venue return token names (e.g. "PURR"), but tickers
  // use the @N format (e.g. "@0"). When tickers load, normalise the coin.
  useEffect(() => {
    if (tickers.length === 0) return;
    const directMatch = tickers.find((t: any) => t.coin === coin);
    if (directMatch) {
      setIsResolvingCoin(false);
      return;
    }
    // Try matching by baseName (e.g. coin="PURR" → ticker with baseName="PURR" and coin="@0")
    const byBase = tickers.find((t: any) => t.baseName === coin || t.displayName?.startsWith(coin + "-"));
    if (byBase) {
      setCoin(byBase.coin);
    }
    setIsResolvingCoin(false);
  }, [tickers, coin]);

  // Log selected asset only when coin changes (not on every ticker refresh)
  useEffect(() => {
    const ticker = tickers.find((t: any) => t.coin === coin);
    console.log("[selectedAsset]", { symbol: ticker?.baseName || coin, coin });
  }, [coin]);

  // Spot markets use @N identifiers
  const isSpot = coin.startsWith("@");
  // Derive display name for spot coins (e.g. "@0" → "PURR")
  const currentTicker = tickers.find((t: any) => t.coin === coin);
  const displaySymbol = currentTicker?.baseName || (isSpot ? coin : coin);

  const tradingViewSymbol = useMemo(
    () => coinToTradingViewSymbol(coin, currentTicker?.baseName),
    [coin, currentTicker?.baseName]
  );

  useEffect(() => {
    if (chartEngine !== "tradingview") return;
    persistTradingViewWorkspace(tradingViewSymbol, timeframe);
  }, [chartEngine, tradingViewSymbol, timeframe]);

  const handleOrderSubmit = useCallback(
    (order: OrderSubmitPayload) => {
      const isLong = order.isBuy;
      const sideLabel = order.isSpot
        ? isLong
          ? "Buy"
          : "Sell"
        : isLong
          ? "Long"
          : "Short";
      toast({
        title: order.demo ? `Demo ${sideLabel} filled` : `${sideLabel} position opened`,
        description: `${order.qty} ${displaySymbol} @ ${
          order.price > 0 ? order.price.toLocaleString() : "market"
        }${order.demo ? " · practice only" : ""}`,
      });

      const eduPatterns = Array.isArray(eduPatternsRaw) ? eduPatternsRaw : [];
      const featured = pickFeaturedChartSignals(
        eduPatterns.filter(
          (p: { coin?: string; timeframe?: string; sketch?: PatternSketch }) =>
            p.coin === coin && p.timeframe === chartInterval && (p.sketch?.lines.length ?? 0) >= 2,
        ),
      )[0] as
        | {
            patternName: string;
            bias: "bullish" | "bearish" | "neutral";
            sketch: PatternSketch;
            counterTrend?: boolean;
          }
        | undefined;
      if (!featured?.sketch) return;
      if (featured.counterTrend) return;
      if (isLong && featured.bias === "bearish") return;
      if (!isLong && featured.bias === "bullish") return;
      const pinned = pinOnFill({
        coin,
        timeframe: chartInterval,
        side: isLong ? "long" : "short",
        patternName: featured.patternName,
        bias: featured.bias,
        sketch: featured.sketch,
        fillPrice: order.price,
      });
      if (pinned) {
        toast({
          title: "Entry pattern locked",
          description: `${featured.patternName} stays faint on ${coin} ${chartInterval} until you close the trade.`,
        });
      }
    },
    [toast, displaySymbol, eduPatternsRaw, coin, chartInterval, pinOnFill],
  );
  const price = currentTicker ? parseFloat(currentTicker.markPx) : 0;
  const prevPrice = currentTicker ? parseFloat(currentTicker.prevDayPx) : price;
  const priceChange = prevPrice > 0 ? price - prevPrice : 0;
  const priceChangePercent = prevPrice > 0 ? ((price - prevPrice) / prevPrice) * 100 : 0;
  const volume24h = currentTicker ? parseFloat(currentTicker.dayNtlVlm) : 0;
  const openInterest = currentTicker ? parseFloat(currentTicker.openInterest || "0") : 0;
  const fundingRate = currentTicker ? parseFloat(currentTicker.funding || "0") : 0;

  /** Mark + header stats stream from ticker poll; surface as live text (label + a11y). */
  const markIsLive =
    visible &&
    !!currentTicker &&
    price > 0 &&
    dataUpdatedAt > 0 &&
    Date.now() - dataUpdatedAt < 15_000;

  useEffect(() => {
    if (tickers.length > 0) {
      const prices: Record<string, number> = {};
      tickers.forEach((t: any) => {
        if (t.coin && t.markPx) {
          prices[t.coin] = parseFloat(t.markPx);
        }
      });
      updatePrices(prices);
    }
  }, [tickers, updatePrices]);

  // Route is hidden via display:none while browsing other pages; returning null here
  // unmounts chart, order book, and symbol list so their queries and canvas stop.
  if (!visible) {
    return null;
  }

  const formatPrice = (p: number) => {
    if (p >= 1000) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
    if (p >= 1) return p.toFixed(2);
    return p.toFixed(4);
  };

  const formatVolume = (v: number) => {
    if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
    if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
    if (v >= 1e3) return `$${(v / 1e3).toFixed(2)}K`;
    return `$${v.toFixed(0)}`;
  };

  // Show loading spinner while resolving coin from URL (e.g. spot token name → @N id)
  if (isResolvingCoin) {
    return (
      <div className="h-full flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="text-sm">Loading asset...</p>
        </div>
      </div>
    );
  }

  // Subscription pending UI is handled globally by `SubscriptionPersistenceGate` in `AuthProvider`.

  return (
    <div className={cn(
      "h-full flex flex-col bg-background",
      isFullscreen && "md:h-full chart-fullscreen"
    )}>
      {/* Top Header - Symbol info bar - hidden in fullscreen on mobile */}
      <div className={cn(
        "relative flex flex-wrap items-center gap-2 md:gap-4 px-2 md:px-3 py-2 border-b bg-card/50",
        isFullscreen && "hidden md:flex",
      )}>
        <p
          className="absolute left-1/2 top-1/2 z-[5] -translate-x-1/2 -translate-y-1/2 pointer-events-none text-center text-[10px] md:text-[11px] text-muted-foreground px-2 max-w-[min(92vw,420px)]"
          aria-live="polite"
        >
          This is not financial advice.
        </p>
        <SymbolSelector currentSymbol={coin} onSymbolChange={setCoin} />
        
        <Separator orientation="vertical" className="h-6 hidden sm:block" />
        
        {/* Price and stats — role="status" + aria-live so mark/change announce as tickers update */}
        <div
          className="flex items-center gap-3 md:gap-6 text-xs overflow-x-auto flex-1"
          role="status"
          aria-live="polite"
          aria-atomic="false"
          aria-relevant="text"
        >
          <div className="shrink-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-muted-foreground text-[10px] md:text-xs">Mark</span>
              {markIsLive && (
                <span
                  className={cn(
                    "text-[9px] font-semibold uppercase tracking-wide tabular-nums text-emerald-500/90",
                    isFetching && "opacity-70 animate-pulse",
                  )}
                  title="Mark from live ticker feed (refreshes every few seconds)"
                >
                  Live
                </span>
              )}
            </div>
            <p
              className={cn(
                "font-mono font-bold text-sm md:text-base",
                priceChangePercent >= 0 ? "text-bullish" : "text-bearish",
              )}
              aria-label={`Mark price ${formatPrice(price)}`}
            >
              {formatPrice(price)}
            </p>
          </div>
          
          <div className="shrink-0">
            <span className="text-muted-foreground text-[10px] md:text-xs">24h Change</span>
            <p
              className={cn(
                "font-mono font-semibold text-[11px] md:text-xs",
                priceChangePercent >= 0 ? "text-bullish" : "text-bearish",
              )}
              aria-label={`24 hour change ${priceChangePercent >= 0 ? "plus" : ""}${priceChangePercent.toFixed(2)} percent`}
            >
              {priceChangePercent >= 0 ? "+" : ""}{priceChangePercent.toFixed(2)}%
            </p>
          </div>
          
          <div className="hidden md:block shrink-0">
            <span className="text-muted-foreground">24h Volume</span>
            <p className="font-mono">{formatVolume(volume24h)}</p>
          </div>
          
          {!isSpot && (
            <div className="hidden lg:block shrink-0">
              <span className="text-muted-foreground">Open Interest</span>
              <p className="font-mono">{formatVolume(openInterest)}</p>
            </div>
          )}
          
          {!isSpot && (
            <div className="hidden lg:block shrink-0">
              <span className="text-muted-foreground">Funding</span>
              <p className={cn(
                "font-mono",
                fundingRate >= 0 ? "text-bullish" : "text-bearish"
              )}>
                {(fundingRate * 100).toFixed(4)}%
              </p>
            </div>
          )}

          {isSpot && (
            <div className="hidden lg:block shrink-0">
              <span className="text-muted-foreground">Type</span>
              <p className="font-mono text-blue-400">Spot</p>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <PoweredByHyperliquid compact className="hidden sm:inline-flex max-w-[140px] md:max-w-none" />
          <Button variant="ghost" size="icon" className="h-8 w-8" data-testid="button-settings">
            <Settings className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Mobile Tab Bar (Chart / Order Book / Trades) — exchange-style tabs — hidden in fullscreen */}
      <div className={cn(
        "md:hidden flex items-center border-b bg-card/30",
        isFullscreen && "hidden"
      )}>
        <button
          onClick={() => setMobileTab("chart")}
          className={cn(
            "flex-1 py-2.5 text-sm font-medium transition-colors relative",
            mobileTab === "chart" ? "text-foreground" : "text-muted-foreground"
          )}
          data-testid="mobile-tab-chart"
        >
          Chart
          {mobileTab === "chart" && (
            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />
          )}
        </button>
        <button
          onClick={() => setMobileTab("orderbook")}
          className={cn(
            "flex-1 py-2.5 text-sm font-medium transition-colors relative",
            mobileTab === "orderbook" ? "text-foreground" : "text-muted-foreground"
          )}
          data-testid="mobile-tab-orderbook"
        >
          Order Book
          {mobileTab === "orderbook" && (
            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />
          )}
        </button>
        <button
          onClick={() => setMobileTab("trades")}
          className={cn(
            "flex-1 py-2.5 text-sm font-medium transition-colors relative",
            mobileTab === "trades" ? "text-foreground" : "text-muted-foreground"
          )}
          data-testid="mobile-tab-trades"
        >
          Trades
          {mobileTab === "trades" && (
            <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />
          )}
        </button>
      </div>

      {/* Main trading area — flex row; chart overlay aligns to PatternChart height */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Chart toolbar - only show when chart tab is active on mobile */}
          <div className={cn(
            "flex flex-col gap-1.5 px-1 md:px-2 py-1 border-b shrink-0",
            mobileTab !== "chart" && !isFullscreen && "hidden md:flex"
          )}>
            {!demoOn && <ChartBalanceBar className="w-full" />}
            <TradingPnlCards className="w-full" />
          <div className="flex items-center justify-between gap-1 md:gap-2">
            {/* Fullscreen toggle for mobile - exit button when fullscreen */}
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden h-7 w-7 shrink-0"
              onClick={() => setIsFullscreen(!isFullscreen)}
              data-testid="button-fullscreen-toggle"
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </Button>

            {chartEngine === "tradingview" && (
              <span className="hidden md:inline text-[10px] text-amber-500/90 max-w-[280px] leading-tight shrink-0">
                TV embed stays here — no TV account login. Avoid clicking links inside the chart (they open tradingview.com).
              </span>
            )}

            <div className="flex items-center gap-0.5 md:gap-1 overflow-x-auto flex-1 min-w-0">
              {timeframes.map((tf) => (
                <Button
                  key={tf.value}
                  variant={timeframe === tf.value ? "secondary" : "ghost"}
                  size="sm"
                  className="h-6 md:h-7 px-1.5 md:px-2 text-[10px] md:text-xs font-mono shrink-0"
                  onClick={() => setTimeframe(tf.value)}
                  data-testid={`timeframe-${tf.value}`}
                >
                  {tf.label}
                </Button>
              ))}
            </div>
            
            <div className="flex flex-wrap items-center gap-2 md:gap-3 justify-end shrink-0">
              <div
                className="flex items-center gap-2 md:gap-3 shrink-0"
                title="Chart = native candles + TP/SL. TV = embedded TradingView on this page."
              >
                <div className="flex items-center gap-1.5">
                  <Switch
                    id="chart-engine-ai"
                    data-testid="chart-engine-ai"
                    checked={chartEngine === "hyperliquid"}
                    onCheckedChange={(on) => setChartEngine(on ? "hyperliquid" : "tradingview")}
                  />
                  <label htmlFor="chart-engine-ai" className="text-xs text-muted-foreground cursor-pointer">
                    Chart
                  </label>
                </div>
                <div className="flex items-center gap-1.5">
                  <Switch
                    id="chart-engine-tv"
                    data-testid="chart-engine-tv"
                    checked={chartEngine === "tradingview"}
                    onCheckedChange={(on) => setChartEngine(on ? "tradingview" : "hyperliquid")}
                  />
                  <label htmlFor="chart-engine-tv" className="text-xs text-muted-foreground cursor-pointer">
                    TV
                  </label>
                </div>
              </div>
              {chartEngine === "hyperliquid" && (
                <>
                  <div className="flex items-center gap-1.5">
                    <Switch 
                      checked={showAIChart} 
                      onCheckedChange={handleAIChartToggle}
                      id="ai-chart-toggle"
                      data-testid="toggle-ai-chart"
                    />
                    <label
                      htmlFor="ai-chart-toggle"
                      className="text-xs text-muted-foreground cursor-pointer flex items-center gap-1"
                      onClick={() => !canUseAIPatterns && openPaywall("Market Scanner")}
                    >
                      <Brain className="h-3 w-3" />
                      Patterns
                      {!canUseAIPatterns && <Lock className="h-3 w-3 text-muted-foreground/60" />}
                    </label>
                  </div>
                  {showAIChart && (
                    <div className="flex items-center gap-1.5">
                      <Switch 
                        checked={showIndicators} 
                        onCheckedChange={setShowIndicators}
                        id="indicators-toggle"
                      />
                      <label htmlFor="indicators-toggle" className="text-xs text-muted-foreground cursor-pointer">
                        RSI / Stoch
                      </label>
                    </div>
                  )}
                </>
              )}
              <div className="hidden md:flex items-center gap-1.5">
                <Switch 
                  checked={showOrderBook} 
                  onCheckedChange={setShowOrderBook}
                  id="orderbook-toggle"
                />
                <label htmlFor="orderbook-toggle" className="text-xs text-muted-foreground cursor-pointer flex items-center gap-1">
                  <BookOpen className="h-3 w-3" />
                  Order Book
                </label>
              </div>
            </div>
          </div>
          </div>

          {/* Chart and optional order book - fills remaining space */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Mobile: Show content based on selected tab */}
            <div className={cn(
              "md:hidden flex-1 min-w-0 min-h-0 flex flex-col",
              !isFullscreen && mobileTab !== "chart" && mobileTab !== "orderbook" && mobileTab !== "trades" && "hidden",
              isFullscreen && "chart-wrapper-mobile"
            )}>
              {(mobileTab === "chart" || isFullscreen) && (
                <div className="flex-1 relative" style={{ minHeight: "calc(100dvh - 14rem)" }}>
                  {chartEngine === "hyperliquid" ? (
                    <PatternChart 
                      symbol={coin} 
                      interval={chartInterval}
                      currentPrice={price}
                      patternScanEnabled={canUseAIPatterns && showAIChart && !isSpot}
                      hideIndicators={!showIndicators}
                      lockPremiumIndicatorStack={lockPremiumIndicatorStack}
                      className="absolute inset-0" 
                    />
                  ) : (
                    <TradingViewChart
                      key={`tv-${tradingViewSymbol}-${timeframe}`}
                      symbol={tradingViewSymbol}
                      interval={timeframe}
                      className="absolute inset-0"
                      onUnavailable={handleTradingViewUnavailable}
                      onSwitchToAiChart={switchToAiChart}
                    />
                  )}
                </div>
              )}
              {!isFullscreen && mobileTab === "orderbook" && (
                <div className="flex-1 min-h-0 overflow-y-auto">
                  <OrderBook coin={coin} />
                </div>
              )}
              {!isFullscreen && mobileTab === "trades" && (
                <div className="flex-1 min-h-0 overflow-y-auto">
                  <RecentTrades coin={coin} />
                </div>
              )}
            </div>

            {/* Desktop: Chart — always PatternChart so toggling Chart/TV never remounts the native pane */}
            <div className="hidden md:block flex-1 min-w-0 relative">
              {chartEngine === "hyperliquid" ? (
                <PatternChart 
                  symbol={coin} 
                  interval={chartInterval}
                  currentPrice={price}
                  patternScanEnabled={canUseAIPatterns && showAIChart && !isSpot}
                  hideIndicators={!showIndicators}
                  lockPremiumIndicatorStack={lockPremiumIndicatorStack}
                  className="h-full" 
                />
              ) : (
                <TradingViewChart
                  key={`tv-${tradingViewSymbol}-${timeframe}`}
                  symbol={tradingViewSymbol}
                  interval={timeframe}
                  className="h-full"
                  onUnavailable={handleTradingViewUnavailable}
                  onSwitchToAiChart={switchToAiChart}
                />
              )}
            </div>
            
            {/* Optional Order Book Panel - Desktop only */}
            {showOrderBook && (
              <div className={cn(
                "hidden md:flex border-l flex-col bg-card/30",
                chartEngine === "hyperliquid" ? "w-48 xl:w-56" : "w-56 xl:w-64",
              )}>
                <div className="flex items-center border-b">
                  <button
                    className={cn(
                      "flex-1 py-2 text-xs font-medium transition-colors",
                      orderBookMode === "book" 
                        ? "bg-muted text-foreground" 
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    onClick={() => setOrderBookMode("book")}
                  >
                    Order Book
                  </button>
                  <button
                    className={cn(
                      "flex-1 py-2 text-xs font-medium transition-colors",
                      orderBookMode === "trades" 
                        ? "bg-muted text-foreground" 
                        : "text-muted-foreground hover:text-foreground"
                    )}
                    onClick={() => setOrderBookMode("trades")}
                  >
                    Trades
                  </button>
                </div>
                <div className="flex-1 min-h-0 overflow-hidden">
                  {orderBookMode === "book" ? (
                    <OrderBook coin={coin} />
                  ) : (
                    <RecentTrades coin={coin} />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right side - Order Entry Panel */}
        <div
          className="hidden h-full min-h-0 w-72 flex-col overflow-hidden border-l bg-card/30 md:flex xl:w-80"
          data-testid="trading-order-rail"
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <OrderEntry
                coin={coin}
                currentPrice={price}
                onOrderSubmit={handleOrderSubmit}
                pairLabel={`${displaySymbol}/USDT`}
                aiPatternStatus={aiPatternStatusForJournal}
                demoWorkspace={demoOn}
              />
            </div>
            {!demoOn && (
              <div className="shrink-0 border-t px-2 py-1.5">
                <AccountEquity compact />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom — positions and orders panel — always reserved on desktop so TP/SL stays on screen */}
      <div className={cn("shrink-0", isFullscreen && "hidden md:block")}>
        <BottomTradingPanel coin={coin} currentPrice={price} onCoinChange={setCoin} />
      </div>

      {/* Mobile Order Entry Button - positioned above the collapsed bottom panel - hidden in fullscreen */}
      <div className={cn(
        "md:hidden fixed bottom-24 right-3 z-[60]",
        isFullscreen && "hidden"
      )}>
        <Sheet>
          <SheetTrigger asChild>
            <Button 
              size="lg" 
              className="h-12 w-12 rounded-full shadow-lg bg-primary hover:bg-primary/90"
              data-testid="button-mobile-order"
            >
              <ArrowUpDown className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="h-[80vh] rounded-t-xl">
            <SheetHeader className="pb-2">
              <SheetTitle className="text-center">Trade {displaySymbol}</SheetTitle>
            </SheetHeader>
            <div className="flex h-full min-h-0 flex-col pb-8">
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <OrderEntry
                  coin={coin}
                  currentPrice={price}
                  onOrderSubmit={handleOrderSubmit}
                  pairLabel={`${displaySymbol}/USDT`}
                  aiPatternStatus={aiPatternStatusForJournal}
                  demoWorkspace={demoOn}
                />
              </div>
              {!demoOn && (
                <div className="shrink-0 px-2">
                  <AccountEquity compact />
                </div>
              )}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </div>
  );
}
