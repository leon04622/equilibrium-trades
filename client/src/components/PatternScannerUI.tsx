import { useState, useEffect, useMemo, useRef } from "react";
import { RefreshCw, Activity, Search, X, Star, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SCAN_ALL_TIMEFRAMES, type ScanTimeframe } from "@shared/scan-timeframes";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useWallet } from "@/lib/wallet-context";
import { Input } from "@/components/ui/input";
import {
  PatternResults,
  type PatternSignal,
  type PatternScanSource,
} from "@/components/PatternResults";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  loadMarketFavorites,
  subscribeMarketFavorites,
  toggleMarketFavorite,
} from "@/lib/market-favorites";

export type { PatternSignal };

type PatternScanPayload = {
  patterns: PatternSignal[];
  meta: {
    coinCount: number;
    durationMs: number;
    signalCount: number;
    cached: boolean;
    source: PatternScanSource;
    coinsPreview: string;
    volumeCapMax: number | null;
    skippedNoUsdtPair?: number;
  };
};

function scannerAuthHeaders(wallet: string | null | undefined): HeadersInit {
  if (!wallet?.trim()) return {};
  return {
    "x-wallet-address": wallet.trim(),
    Authorization: `Bearer ${wallet.trim()}`,
  };
}

const FAST_TRACK_TFS = ["1m", "3m", "5m"] as const;

const ALL_TF_LIST = [...SCAN_ALL_TIMEFRAMES];
const SCANNER_SESSION_KEY = "eq_pattern_scanner_session_v1";

type ScannerTfSelection = "all" | ScanTimeframe;
type ScannerResultTab = "all" | "forming" | "developed";
type AssetDirTab = "all" | "favorites";

type ScannerSessionState = {
  selectedTimeframe: ScannerTfSelection;
  selectedMarketLabels: string[];
  searchInput: string;
  activeTab: ScannerResultTab;
  assetDirTab: AssetDirTab;
  scanFavoritesOnly: boolean;
  scrollTop: number;
};

function readScannerSession(): ScannerSessionState | null {
  try {
    const raw = sessionStorage.getItem(SCANNER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScannerSessionState>;
    const selectedTimeframe =
      parsed.selectedTimeframe === "all" || ALL_TF_LIST.includes(parsed.selectedTimeframe as ScanTimeframe)
        ? (parsed.selectedTimeframe as ScannerTfSelection)
        : "all";
    const selectedMarketLabels = Array.isArray(parsed.selectedMarketLabels)
      ? parsed.selectedMarketLabels.filter((label): label is string => typeof label === "string").slice(0, 50)
      : [];
    const searchInput = typeof parsed.searchInput === "string" ? parsed.searchInput : "";
    const activeTab =
      parsed.activeTab === "all" || parsed.activeTab === "forming" || parsed.activeTab === "developed"
        ? parsed.activeTab
        : "all";
    const assetDirTab = parsed.assetDirTab === "favorites" ? "favorites" : "all";
    const scanFavoritesOnly = parsed.scanFavoritesOnly === true;
    const scrollTop = typeof parsed.scrollTop === "number" && Number.isFinite(parsed.scrollTop) ? parsed.scrollTop : 0;
    return {
      selectedTimeframe,
      selectedMarketLabels,
      searchInput,
      activeTab,
      assetDirTab,
      scanFavoritesOnly,
      scrollTop,
    };
  } catch {
    return null;
  }
}

function writeScannerSession(state: ScannerSessionState): void {
  try {
    sessionStorage.setItem(SCANNER_SESSION_KEY, JSON.stringify(state));
  } catch {
    /* ignore session storage issues */
  }
}

function isFastTf(tf: string): boolean {
  return (FAST_TRACK_TFS as readonly string[]).includes(tf);
}

type ScannerMarketsPayload = { tickers: string[]; displayByCoin?: Record<string, string> };
type ScannerWatchlistPayload = {
  allMarkets: boolean;
  coins: string[];
  mongoConfigured: boolean;
  watchlistVaultConnected: boolean;
  storageBackend: string;
};

async function fetchPatternScanPayload(
  timeframes: string,
  wallet: string | null | undefined,
  nocache: boolean,
  coinsParam?: string,
): Promise<PatternScanPayload> {
  const qs =
    `timeframes=${encodeURIComponent(timeframes)}` +
    (nocache ? "&nocache=1" : "") +
    (coinsParam?.trim() ? `&coins=${encodeURIComponent(coinsParam)}` : "");
  const response = await fetch(`/api/signals/patterns?${qs}`, {
    headers: scannerAuthHeaders(wallet),
  });
  if (!response.ok) throw new Error("Failed to fetch patterns");
  const srcRaw = (response.headers.get("X-Pattern-Scan-Source") || "universe").trim();
  const source: PatternScanSource =
    srcRaw === "query" || srcRaw === "watchlist" || srcRaw === "universe" || srcRaw === "top_volume"
      ? srcRaw
      : "universe";
  const capHdr = response.headers.get("X-Pattern-Scan-Volume-Cap");
  const capN = capHdr != null && capHdr !== "" ? Number(capHdr) : NaN;
  const meta = {
    coinCount: Number(response.headers.get("X-Pattern-Scan-Coins") || 0),
    durationMs: Number(response.headers.get("X-Pattern-Scan-Duration-Ms") || 0),
    signalCount: Number(response.headers.get("X-Pattern-Scan-Signals") || 0),
    cached: response.headers.get("X-Pattern-Scan-Cached") === "1",
    source,
    coinsPreview: (response.headers.get("X-Pattern-Scan-Coins-Preview") || "").trim(),
    volumeCapMax: Number.isFinite(capN) && capN > 0 ? capN : null,
    skippedNoUsdtPair: (() => {
      const n = Number(response.headers.get("X-Pattern-Scan-No-Usdt") || 0);
      return Number.isFinite(n) && n > 0 ? n : 0;
    })(),
  };
  const patterns = (await response.json()) as PatternSignal[];
  return { patterns, meta };
}

function normalizeScanText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

function buildScannerMarketLabel(coin: string, displayByCoin?: Record<string, string>): string {
  return displayByCoin?.[coin]?.trim() || coin;
}

/** Scans all listed perp and spot markets; optional single-timeframe view; lists forming / developed setups. */
export function PatternScannerUI() {
  const initialSession = useMemo(() => readScannerSession(), []);
  const { address } = useWallet();
  const queryClient = useQueryClient();
  const forceNocacheRef = useRef(false);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const assetPickerRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date());
  const [selectedTimeframe, setSelectedTimeframe] = useState<ScannerTfSelection>(
    initialSession?.selectedTimeframe ?? "all",
  );
  const [selectedMarketLabels, setSelectedMarketLabels] = useState<string[]>(
    initialSession?.selectedMarketLabels ?? [],
  );
  const [searchInput, setSearchInput] = useState(initialSession?.searchInput ?? "");
  const [searchOpen, setSearchOpen] = useState(false);
  const [saveStatus, setSaveStatus] = useState<string>("");
  const [isSavingSet, setIsSavingSet] = useState(false);
  const [isApplyingSavedSet, setIsApplyingSavedSet] = useState(false);
  const [activeTab, setActiveTab] = useState<ScannerResultTab>(initialSession?.activeTab ?? "all");
  const [assetDirTab, setAssetDirTab] = useState<AssetDirTab>(initialSession?.assetDirTab ?? "all");
  const [scanFavoritesOnly, setScanFavoritesOnly] = useState(initialSession?.scanFavoritesOnly ?? false);
  const [assetFilter, setAssetFilter] = useState("");
  const [assetPickerOpen, setAssetPickerOpen] = useState(false);
  const [favorites, setFavorites] = useState<Set<string>>(loadMarketFavorites);

  const marketsQuery = useQuery<ScannerMarketsPayload>({
    queryKey: ["/api/scanner/markets"],
    queryFn: async () => {
      const res = await fetch("/api/scanner/markets");
      if (!res.ok) throw new Error("Failed to load markets");
      return (await res.json()) as ScannerMarketsPayload;
    },
    staleTime: 60_000,
    retry: 1,
  });
  const savedSetQuery = useQuery<ScannerWatchlistPayload>({
    queryKey: ["/api/scanner/watchlist", address ?? ""],
    enabled: !!address,
    queryFn: async () => {
      const res = await fetch("/api/scanner/watchlist", {
        headers: scannerAuthHeaders(address),
      });
      if (!res.ok) throw new Error("Failed to load saved scan set");
      return (await res.json()) as ScannerWatchlistPayload;
    },
    staleTime: 30_000,
    retry: 1,
  });

  const universeCount = marketsQuery.data?.tickers?.length ?? null;
  const displayByCoin = marketsQuery.data?.displayByCoin;
  const tickers = marketsQuery.data?.tickers ?? [];
  const savedSetCoinCount = savedSetQuery.data?.allMarkets
    ? 0
    : (savedSetQuery.data?.coins.length ?? 0);
  const favoriteCoins = useMemo(
    () => tickers.filter((coin) => favorites.has(coin)),
    [tickers, favorites],
  );
  const searchTerms = useMemo(
    () => [...selectedMarketLabels, searchInput.trim()].filter(Boolean),
    [selectedMarketLabels, searchInput],
  );
  const matchedScanCoins = useMemo(() => {
    if (scanFavoritesOnly && favorites.size > 0 && searchTerms.length === 0) {
      return favoriteCoins.length > 0 ? favoriteCoins : [...favorites];
    }
    if (searchTerms.length === 0) return [];
    const pool = scanFavoritesOnly && favorites.size > 0
      ? (favoriteCoins.length > 0 ? favoriteCoins : [...favorites])
      : tickers;
    const out = new Set<string>();
    for (const term of searchTerms) {
      const norm = normalizeScanText(term);
      for (const coin of pool) {
        const label = displayByCoin?.[coin] || coin;
        const rawNorm = normalizeScanText(coin);
        const labelNorm = normalizeScanText(label);
        if (
          rawNorm === norm ||
          labelNorm === norm ||
          rawNorm.includes(norm) ||
          labelNorm.includes(norm)
        ) {
          out.add(coin);
        }
      }
    }
    return [...out];
  }, [searchTerms, tickers, displayByCoin, scanFavoritesOnly, favoriteCoins, favorites]);
  const scopedCoinsParam = matchedScanCoins.join(",");
  const usingSearchScope = searchTerms.length > 0 || (scanFavoritesOnly && favorites.size > 0);
  const noSearchMatches = usingSearchScope && matchedScanCoins.length === 0;
  const effectiveUniverseCount = usingSearchScope ? matchedScanCoins.length : universeCount;
  const autocompleteOptions = useMemo(() => {
    const fragment = normalizeScanText(searchInput);
    if (!fragment) return [];
    const ranked = tickers
      .map((coin) => {
        const label = buildScannerMarketLabel(coin, displayByCoin);
        if (
          selectedMarketLabels.some((selected) => normalizeScanText(selected) === normalizeScanText(label))
        ) {
          return null;
        }
        const rawNorm = normalizeScanText(coin);
        const labelNorm = normalizeScanText(label);
        const exact = rawNorm === fragment || labelNorm === fragment;
        const starts =
          rawNorm.startsWith(fragment) || labelNorm.startsWith(fragment);
        const includes =
          rawNorm.includes(fragment) || labelNorm.includes(fragment);
        if (!exact && !starts && !includes) return null;
        return {
          coin,
          label,
          score: exact ? 0 : starts ? 1 : 2,
        };
      })
      .filter((v): v is { coin: string; label: string; score: number } => v !== null)
      .sort((a, b) => {
        if (a.score !== b.score) return a.score - b.score;
        return a.label.localeCompare(b.label);
      });
    return ranked.slice(0, 12);
  }, [searchInput, tickers, displayByCoin, selectedMarketLabels]);

  const currentScopedCoins = useMemo(() => {
    if (matchedScanCoins.length === 0) return [];
    return matchedScanCoins;
  }, [matchedScanCoins]);

  const assetCatalog = useMemo(() => {
    const fragment = normalizeScanText(assetFilter);
    const rows = tickers.map((coin) => {
      const label = buildScannerMarketLabel(coin, displayByCoin);
      return {
        coin,
        label,
        isSpot: coin.startsWith("@"),
        starred: favorites.has(coin),
      };
    });
    const filtered = rows.filter((row) => {
      if (assetDirTab === "favorites" && !row.starred) return false;
      if (!fragment) return true;
      return (
        normalizeScanText(row.coin).includes(fragment) ||
        normalizeScanText(row.label).includes(fragment)
      );
    });
    filtered.sort((a, b) => {
      if (assetDirTab === "all" && a.starred !== b.starred) return a.starred ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
    return filtered;
  }, [tickers, displayByCoin, favorites, assetFilter, assetDirTab]);

  const assetPreviewLabels = useMemo(() => {
    const starred = tickers
      .filter((coin) => favorites.has(coin))
      .map((coin) => buildScannerMarketLabel(coin, displayByCoin));
    const source = starred.length > 0
      ? starred
      : tickers.slice(0, 3).map((coin) => buildScannerMarketLabel(coin, displayByCoin));
    return source.slice(0, 3);
  }, [tickers, favorites, displayByCoin]);

  const fastTfParam = useMemo(() => {
    if (selectedTimeframe === "all") {
      return ALL_TF_LIST.filter((tf) => isFastTf(tf)).join(",");
    }
    return isFastTf(selectedTimeframe) ? selectedTimeframe : "";
  }, [selectedTimeframe]);

  const slowTfParam = useMemo(() => {
    if (selectedTimeframe === "all") {
      return ALL_TF_LIST.filter((tf) => !isFastTf(tf)).join(",");
    }
    return !isFastTf(selectedTimeframe) ? selectedTimeframe : "";
  }, [selectedTimeframe]);

  const timeframeScopeLabel =
    selectedTimeframe === "all" ? "all timeframes" : `${selectedTimeframe} only`;

  const fastQuery = useQuery<PatternScanPayload>({
    queryKey: ["/api/signals/patterns", "fast", fastTfParam, scopedCoinsParam, address ?? ""],
    enabled: fastTfParam.length > 0 && !noSearchMatches,
    queryFn: () =>
      fetchPatternScanPayload(fastTfParam, address, forceNocacheRef.current, scopedCoinsParam),
    refetchInterval: (q) =>
      q.state.status === "error" || !fastTfParam ? false : 10_000,
    staleTime: 5_000,
    retry: 1,
  });

  const slowQuery = useQuery<PatternScanPayload>({
    queryKey: ["/api/signals/patterns", "slow", slowTfParam, scopedCoinsParam, address ?? ""],
    enabled: slowTfParam.length > 0 && !noSearchMatches,
    queryFn: () =>
      fetchPatternScanPayload(slowTfParam, address, forceNocacheRef.current, scopedCoinsParam),
    refetchInterval: (q) =>
      q.state.status === "error" || !slowTfParam ? false : 180_000,
    staleTime: 120_000,
    retry: 1,
  });

  const refetchAll = async () => {
    forceNocacheRef.current = true;
    try {
      const ps: Promise<unknown>[] = [];
      if (fastTfParam) ps.push(fastQuery.refetch());
      if (slowTfParam) ps.push(slowQuery.refetch());
      await Promise.all(ps);
    } finally {
      forceNocacheRef.current = false;
    }
  };

  const isError = useMemo(() => {
    const fDead = !!fastTfParam && fastQuery.isError && !fastQuery.data;
    const sDead = !!slowTfParam && slowQuery.isError && !slowQuery.data;
    if (!fastTfParam && !slowTfParam) return false;
    if (fastTfParam && slowTfParam) return fDead && sDead;
    if (fastTfParam) return fDead;
    return sDead;
  }, [fastTfParam, slowTfParam, fastQuery.isError, fastQuery.data, slowQuery.isError, slowQuery.data]);

  const error = fastQuery.error ?? slowQuery.error;

  const isLoading =
    (!!fastTfParam && fastQuery.isPending && !fastQuery.data) ||
    (!!slowTfParam && slowQuery.isPending && !slowQuery.data);

  const isFetching =
    (!!fastTfParam && fastQuery.isFetching) || (!!slowTfParam && slowQuery.isFetching);

  const signals = useMemo(() => {
    if (isError) return [];
    const map = new Map<string, PatternSignal>();
    const dedupeKey = (p: PatternSignal) =>
      `${p.coin}|${p.timeframe}|${p.patternName}|${p.patternStatus}`;
    for (const p of fastQuery.data?.patterns ?? []) map.set(dedupeKey(p), p);
    for (const p of slowQuery.data?.patterns ?? []) map.set(dedupeKey(p), p);
    const merged = [...map.values()].sort(
      (a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime(),
    );
    if (!displayByCoin || Object.keys(displayByCoin).length === 0) return merged;
    return merged.map((s) => {
      const fromServer = s.coinDisplay?.trim();
      if (fromServer) return s;
      const fromMap = displayByCoin[s.coin]?.trim();
      if (!fromMap) return s;
      return { ...s, coinDisplay: fromMap };
    });
  }, [isError, fastQuery.data, slowQuery.data, displayByCoin]);

  const scanMeta = useMemo(() => {
    if (isError) return null;
    const parts = [fastQuery.data?.meta, slowQuery.data?.meta].filter(Boolean) as PatternScanPayload["meta"][];
    if (parts.length === 0) return null;
    return {
      coinCount: Math.max(...parts.map((p) => p.coinCount)),
      durationMs: parts.reduce((s, p) => s + p.durationMs, 0),
      signalCount: signals.length,
      cached: parts.every((p) => p.cached),
      source: parts[0]!.source,
      coinsPreview: parts[0]!.coinsPreview || parts[1]?.coinsPreview || "",
      volumeCapMax: parts[0]!.volumeCapMax ?? parts[1]?.volumeCapMax ?? null,
      skippedNoUsdtPair: Math.max(...parts.map((p) => p.skippedNoUsdtPair ?? 0)),
    };
  }, [isError, fastQuery.data, slowQuery.data, signals.length]);

  const scanHasCompleted = !isError && !!scanMeta && scanMeta.coinCount > 0;

  useEffect(() => {
    if (!isFetching) {
      setLastUpdate(new Date());
    }
  }, [isFetching]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (!searchBoxRef.current?.contains(target)) {
        setSearchOpen(false);
      }
      if (!assetPickerRef.current?.contains(target)) {
        setAssetPickerOpen(false);
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setAssetPickerOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  useEffect(() => {
    const node = rootRef.current;
    const initialScrollTop = initialSession?.scrollTop ?? 0;
    if (!node || initialScrollTop <= 0) return;
    const id = window.requestAnimationFrame(() => {
      if (rootRef.current) rootRef.current.scrollTop = initialScrollTop;
    });
    return () => window.cancelAnimationFrame(id);
  }, [initialSession?.scrollTop]);

  useEffect(() => subscribeMarketFavorites(setFavorites), []);

  useEffect(() => {
    writeScannerSession({
      selectedTimeframe,
      selectedMarketLabels,
      searchInput,
      activeTab,
      assetDirTab,
      scanFavoritesOnly,
      scrollTop: rootRef.current?.scrollTop ?? 0,
    });
  }, [selectedTimeframe, selectedMarketLabels, searchInput, activeTab, assetDirTab, scanFavoritesOnly]);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const onScroll = () => {
      writeScannerSession({
        selectedTimeframe,
        selectedMarketLabels,
        searchInput,
        activeTab,
        assetDirTab,
        scanFavoritesOnly,
        scrollTop: node.scrollTop,
      });
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, [selectedTimeframe, selectedMarketLabels, searchInput, activeTab, assetDirTab, scanFavoritesOnly]);

  function applySearchSelection(label: string) {
    setSelectedMarketLabels((prev) => {
      if (prev.some((selected) => normalizeScanText(selected) === normalizeScanText(label))) {
        return prev;
      }
      return [...prev, label];
    });
    setSearchInput("");
    setSearchOpen(false);
  }

  function starAsset(coin: string) {
    setFavorites(toggleMarketFavorite(coin));
  }

  function removeSelectedMarket(label: string) {
    setSelectedMarketLabels((prev) =>
      prev.filter((selected) => normalizeScanText(selected) !== normalizeScanText(label)),
    );
  }

  async function saveCurrentScanSet() {
    if (!address) {
      setSaveStatus("Connect your wallet first to save a scan set.");
      return;
    }
    if (currentScopedCoins.length === 0) {
      setSaveStatus("Pick at least one market before saving.");
      return;
    }
    setIsSavingSet(true);
    setSaveStatus("");
    try {
      const res = await fetch("/api/scanner/watchlist", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...scannerAuthHeaders(address),
        },
        body: JSON.stringify({ allMarkets: false, coins: currentScopedCoins }),
      });
      if (!res.ok) {
        throw new Error("Failed to save scan set");
      }
      await queryClient.invalidateQueries({ queryKey: ["/api/scanner/watchlist", address] });
      setSaveStatus(`Saved ${currentScopedCoins.length} market${currentScopedCoins.length === 1 ? "" : "s"} to your scan set.`);
    } catch (error) {
      setSaveStatus(error instanceof Error ? error.message : "Failed to save scan set.");
    } finally {
      setIsSavingSet(false);
    }
  }

  function labelsFromCoins(coins: string[]): string[] {
    return coins.map((coin) => buildScannerMarketLabel(coin, displayByCoin));
  }

  function applySavedScanSet() {
    setIsApplyingSavedSet(true);
    try {
      const saved = savedSetQuery.data;
      if (!saved) {
        setSaveStatus("No saved scan set available yet.");
        return;
      }
      if (saved.allMarkets || saved.coins.length === 0) {
        setSelectedMarketLabels([]);
        setSearchInput("");
        setSaveStatus("Saved scan set uses the full market universe.");
        return;
      }
      setSelectedMarketLabels(labelsFromCoins(saved.coins));
      setSearchInput("");
      setSaveStatus(`Loaded saved scan set (${saved.coins.length} market${saved.coins.length === 1 ? "" : "s"}).`);
    } finally {
      setIsApplyingSavedSet(false);
    }
  }

  async function clearSavedScanSet() {
    if (!address) return;
    setIsSavingSet(true);
    setSaveStatus("");
    try {
      const res = await fetch("/api/scanner/watchlist", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...scannerAuthHeaders(address),
        },
        body: JSON.stringify({ allMarkets: true, coins: [] }),
      });
      if (!res.ok) throw new Error("Failed to clear saved scan set");
      await queryClient.invalidateQueries({ queryKey: ["/api/scanner/watchlist", address] });
      setSaveStatus("Saved scan set cleared back to all markets.");
    } catch (error) {
      setSaveStatus(error instanceof Error ? error.message : "Failed to clear saved scan set.");
    } finally {
      setIsSavingSet(false);
    }
  }

  const tabRows = useMemo(() => {
    const formingSignals = signals.filter((s) => s.patternStatus === "forming");
    const developedSignals = signals.filter(
      (s) => s.patternStatus === "developed" || s.patternStatus === "breakout_watch",
    );
    return {
      all: signals,
      formingSignals,
      developedSignals,
    };
  }, [signals]);

  return (
    <div ref={rootRef} className="p-3 md:p-6 space-y-4 md:space-y-6 overflow-y-auto">
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Activity className="h-6 w-6 md:h-8 md:w-8 text-primary" />
          <h1 className="text-xl md:text-3xl font-display font-bold">Market scanner</h1>
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs md:text-sm text-muted-foreground">
            Scans all listed perps and spot markets
            {universeCount != null ? (
              <>
                {" "}
                (<strong>{universeCount}</strong> symbols)
              </>
            ) : null}
            . Choose a timeframe to see only that chart interval; leave <strong>All TF</strong> for everything (
            {ALL_TF_LIST.join(", ")}). Patterns stay grouped as forming or developed.
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[10px] md:text-xs text-muted-foreground hidden sm:inline">
              Last: {lastUpdate.toLocaleTimeString()}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void refetchAll();
              }}
              disabled={isFetching}
              className="h-7 text-xs px-2"
              data-testid="button-refresh-signals"
            >
              <RefreshCw className={cn("h-3 w-3 mr-1", isFetching && "animate-spin")} />
              Scan
            </Button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[10px] md:text-xs">
        <div className="rounded-full border bg-card/40 px-3 py-1.5 text-muted-foreground">
          Universe: <strong className="text-foreground">{effectiveUniverseCount ?? "..."}</strong> markets
          {scanFavoritesOnly ? " (favorites)" : null}
        </div>
        <div className="rounded-full border bg-card/40 px-3 py-1.5 text-muted-foreground">
          Mode: <strong className="text-foreground">{selectedTimeframe === "all" ? "All timeframes" : selectedTimeframe}</strong>
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="text-[10px] md:text-xs text-muted-foreground font-medium uppercase tracking-wide">Scan markets</p>
        <div ref={searchBoxRef} className="relative max-w-xl">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setSearchOpen(false);
                return;
              }
              if (e.key === "Backspace" && !searchInput && selectedMarketLabels.length > 0) {
                setSelectedMarketLabels((prev) => prev.slice(0, -1));
                return;
              }
              if (e.key === "Enter" && autocompleteOptions.length > 0) {
                e.preventDefault();
                applySearchSelection(autocompleteOptions[0]!.label);
              }
            }}
            placeholder={
              selectedMarketLabels.length > 0
                ? "Add another market..."
                : "Type BTC, ETH, SOL, BTC-USDC, or any market name"
            }
            className="pl-9"
            data-testid="input-scan-markets"
          />
          {searchOpen && autocompleteOptions.length > 0 ? (
            <div className="absolute z-30 mt-2 w-full rounded-md border bg-popover p-1 shadow-lg">
              {autocompleteOptions.map((option) => (
                <button
                  key={option.coin}
                  type="button"
                  className="flex w-full items-center justify-between rounded-sm px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                  onClick={() => applySearchSelection(option.label)}
                >
                  <span className="truncate">{option.label}</span>
                  <span className="ml-3 shrink-0 text-xs text-muted-foreground">{option.coin}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {selectedMarketLabels.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {selectedMarketLabels.map((label) => (
              <button
                key={label}
                type="button"
                className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-xs text-foreground"
                onClick={() => removeSelectedMarket(label)}
                aria-label={`Remove ${label}`}
              >
                <span>{label}</span>
                <X className="h-3 w-3 text-muted-foreground" />
              </button>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setSelectedMarketLabels([])}
            >
              Clear
            </Button>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 px-2 text-xs"
            onClick={() => {
              void saveCurrentScanSet();
            }}
            disabled={isSavingSet || currentScopedCoins.length === 0}
          >
            {isSavingSet ? "Saving..." : "Save current set"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={applySavedScanSet}
            disabled={isApplyingSavedSet || savedSetQuery.isPending || !address}
          >
            {isApplyingSavedSet ? "Loading..." : `Load saved${savedSetCoinCount > 0 ? ` (${savedSetCoinCount})` : ""}`}
          </Button>
          {address && savedSetCoinCount > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => {
                void clearSavedScanSet();
              }}
              disabled={isSavingSet}
            >
              Clear saved
            </Button>
          ) : null}
          {saveStatus ? (
            <span className="text-[10px] md:text-xs text-muted-foreground">{saveStatus}</span>
          ) : null}
        </div>
        <p className="text-[10px] md:text-xs text-muted-foreground">
          Leave blank to scan the whole universe, or open the market list and star what you use most.
        </p>
        {usingSearchScope ? (
          <p className="text-[10px] md:text-xs text-muted-foreground">
            {matchedScanCoins.length > 0 ? (
              <>
                Scope: {matchedScanCoins.length} market{matchedScanCoins.length === 1 ? "" : "s"} in this scan.
                {isLoading && signals.length === 0
                  ? " Running scan…"
                  : signals.length > 0
                    ? ` ${signals.length} setup${signals.length === 1 ? "" : "s"} below — one card per pattern (several on the same coin/timeframe is normal).`
                    : scanHasCompleted
                      ? " No setups matched the current timeframe/filters yet."
                      : null}
              </>
            ) : (
              "No markets matched that search yet."
            )}
          </p>
        ) : null}
      </div>

      <div ref={assetPickerRef} className="relative max-w-xl space-y-1.5">
        <p className="text-[10px] md:text-xs text-muted-foreground font-medium uppercase tracking-wide">
          Markets
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAssetPickerOpen((open) => !open)}
            aria-expanded={assetPickerOpen}
            aria-haspopup="listbox"
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-left transition-colors hover:bg-accent/60",
              assetPickerOpen && "border-primary/50 bg-accent/40",
            )}
            data-testid="button-open-asset-picker"
          >
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/20">
              <span className="text-[10px] font-bold text-primary">
                {(assetPreviewLabels[0] || "M").slice(0, 1)}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold">
                  {assetPreviewLabels[0] || "All markets"}
                </span>
                <ChevronDown
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
                    assetPickerOpen && "rotate-180",
                  )}
                />
              </div>
              <p className="truncate text-[10px] text-muted-foreground">
                {assetPreviewLabels.length > 0
                  ? assetPreviewLabels.join(" · ")
                  : `${tickers.length || "…"} markets`}
                {" · "}
                <span className="font-medium text-primary">Click for more</span>
              </p>
            </div>
          </button>
          <Button
            type="button"
            size="sm"
            variant={scanFavoritesOnly ? "secondary" : "outline"}
            className="h-8 px-2 text-xs shrink-0"
            onClick={() => setScanFavoritesOnly((v) => !v)}
            disabled={favorites.size === 0}
            data-testid="button-scan-favorites"
          >
            {scanFavoritesOnly ? "Scanning favorites" : "Scan favorites"}
          </Button>
        </div>

        {assetPickerOpen ? (
          <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border border-border bg-card shadow-2xl">
            <div className="flex items-center gap-2 border-b border-border p-1.5">
              <div className="relative flex-1">
                <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={assetFilter}
                  onChange={(e) => setAssetFilter(e.target.value)}
                  placeholder="Search markets…"
                  className="h-7 pl-7 text-xs"
                  data-testid="input-asset-directory"
                  autoFocus
                />
              </div>
              <span className="pr-1 text-[10px] text-muted-foreground whitespace-nowrap">
                {favorites.size} ★
              </span>
            </div>
            <div className="flex items-center gap-0 px-2">
              {([
                { id: "all" as const, label: `All (${tickers.length || "…"})` },
                { id: "favorites" as const, label: `Favorites (${favorites.size})` },
              ]).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAssetDirTab(tab.id)}
                  className={cn(
                    "px-2.5 py-1.5 text-[11px] font-medium border-b-2 transition-colors",
                    assetDirTab === tab.id
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="max-h-[240px] overflow-y-auto">
              {marketsQuery.isLoading ? (
                <p className="px-3 py-5 text-center text-xs text-muted-foreground">Loading markets…</p>
              ) : assetCatalog.length === 0 ? (
                <p className="px-3 py-5 text-center text-xs text-muted-foreground">
                  {assetDirTab === "favorites"
                    ? "Star markets you use most. They stay here and in the trade picker."
                    : "No markets matched that filter."}
                </p>
              ) : (
                assetCatalog.map((row) => (
                  <div
                    key={row.coin}
                    className="flex items-center gap-1 border-b border-border/30 px-1.5 py-1 last:border-b-0 hover:bg-accent/50"
                  >
                    <button
                      type="button"
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded",
                        row.starred ? "text-yellow-400" : "text-muted-foreground/35 hover:text-yellow-300",
                      )}
                      aria-label={row.starred ? `Unfavorite ${row.label}` : `Favorite ${row.label}`}
                      onClick={() => starAsset(row.coin)}
                      data-testid={`star-scanner-${row.coin}`}
                    >
                      <Star className="h-3 w-3" fill={row.starred ? "currentColor" : "none"} />
                    </button>
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                      onClick={() => applySearchSelection(row.label)}
                    >
                      <span className="truncate text-xs font-semibold">{row.label}</span>
                      <span className="flex shrink-0 items-center gap-1 text-[9px] text-muted-foreground">
                        {row.isSpot ? (
                          <span className="rounded border border-blue-400/30 bg-blue-400/10 px-1 text-blue-400">
                            Spot
                          </span>
                        ) : (
                          <span className="rounded border px-1">Perp</span>
                        )}
                      </span>
                    </button>
                  </div>
                ))
              )}
            </div>
            <p className="border-t border-border/60 px-2 py-1 text-[10px] text-muted-foreground">
              Star to favorite · click a name to add it to this scan
            </p>
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <p className="text-[10px] md:text-xs text-muted-foreground font-medium uppercase tracking-wide">Timeframe</p>
        <ToggleGroup
          type="single"
          value={selectedTimeframe}
          onValueChange={(v) => {
            if (v) setSelectedTimeframe(v as ScannerTfSelection);
          }}
          variant="outline"
          size="sm"
          className="flex flex-wrap justify-start gap-1.5 h-auto p-0 bg-transparent"
        >
          <ToggleGroupItem value="all" className="text-[10px] md:text-xs px-2.5 py-1.5 shrink-0" aria-label="All timeframes">
            All TF
          </ToggleGroupItem>
          {ALL_TF_LIST.map((tf) => (
            <ToggleGroupItem key={tf} value={tf} className="text-[10px] md:text-xs px-2.5 py-1.5 shrink-0">
              {tf}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {!usingSearchScope && universeCount != null && universeCount < 25 ? (
        <Alert className="border-amber-500/40 bg-amber-500/[0.06]">
          <AlertTitle className="text-sm">Limited market universe ({universeCount} symbols)</AlertTitle>
          <AlertDescription className="text-xs text-muted-foreground">
            This deployment is using a reduced fallback universe instead of the full live market list.
            Fewer markets means fewer setups. Once the host can load the live HL universe reliably, this count should
            jump much higher automatically.
          </AlertDescription>
        </Alert>
      ) : null}

      {noSearchMatches ? (
        <Alert>
          <AlertTitle className="text-sm">No matching markets</AlertTitle>
          <AlertDescription className="text-xs text-muted-foreground">
            Try a broader search like <code>BTC</code> or <code>ETH</code>, or clear the input to scan the full universe.
          </AlertDescription>
        </Alert>
      ) : null}

      {!noSearchMatches ? (
        <PatternResults
          signals={signals}
          tabRows={tabRows}
          isLoading={isLoading}
          isFetching={isFetching}
          isError={isError}
          error={error}
          scanMeta={scanMeta}
          scanHasCompleted={scanHasCompleted}
          refetchAll={refetchAll}
          timeframeScopeLabel={timeframeScopeLabel}
          singleFastTimeframeOnly={selectedTimeframe !== "all" && isFastTf(selectedTimeframe)}
          activeTab={activeTab}
          onActiveTabChange={setActiveTab}
        />
      ) : null}
    </div>
  );
}
