import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useWallet } from "@/lib/wallet-context";
import {
  canPinEntryPattern,
  clonePatternSketch,
  mergePinnedEntryPattern,
  parseStoredEntryPins,
  pinsForChart,
  storageKeyForWallet,
  withoutChartPins,
  withoutCoinPins,
  type LockedEntryPattern,
} from "@/lib/entry-pattern-pins";
import type { PatternSketch } from "@shared/pattern-sketch";

type PinInput = {
  coin: string;
  timeframe: string;
  side: "long" | "short";
  patternName: string;
  bias: "bullish" | "bearish" | "neutral";
  sketch: PatternSketch;
  fillPrice: number;
};

type Ctx = {
  pins: LockedEntryPattern[];
  pinOnFill: (input: PinInput) => LockedEntryPattern | null;
  removePin: (id: string) => void;
  clearPins: () => void;
  clearChartPins: (coin: string, timeframe: string) => void;
  clearCoinPins: (coin: string) => void;
  pinsOnChart: (coin: string, timeframe: string) => LockedEntryPattern[];
};

const EntryPatternPinsContext = createContext<Ctx | null>(null);

export function EntryPatternPinsProvider({ children }: { children: ReactNode }) {
  const { address } = useWallet();
  const storageId = address?.trim() || "guest";
  const [pins, setPins] = useState<LockedEntryPattern[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    try {
      setPins(parseStoredEntryPins(localStorage.getItem(storageKeyForWallet(storageId))));
    } catch {
      setPins([]);
    }
    setLoadedFor(storageId);
  }, [storageId]);

  useEffect(() => {
    if (loadedFor !== storageId) return;
    try {
      localStorage.setItem(storageKeyForWallet(storageId), JSON.stringify(pins));
    } catch {
      /* quota */
    }
  }, [storageId, pins, loadedFor]);

  const pinOnFill = useCallback((input: PinInput): LockedEntryPattern | null => {
    if (!canPinEntryPattern(input.sketch)) return null;
    const next: LockedEntryPattern = {
      ...input,
      sketch: clonePatternSketch(input.sketch),
      id: `trade-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      pinnedAt: new Date().toISOString(),
    };
    setPins((cur) => mergePinnedEntryPattern(cur, next));
    return next;
  }, []);

  const removePin = useCallback((id: string) => {
    setPins((cur) => cur.filter((p) => p.id !== id));
  }, []);

  const clearPins = useCallback(() => setPins([]), []);
  const clearChartPins = useCallback((coin: string, timeframe: string) => {
    setPins((cur) => withoutChartPins(cur, coin, timeframe));
  }, []);
  const clearCoinPins = useCallback((coin: string) => {
    setPins((cur) => withoutCoinPins(cur, coin));
  }, []);

  const value = useMemo<Ctx>(
    () => ({
      pins,
      pinOnFill,
      removePin,
      clearPins,
      clearChartPins,
      clearCoinPins,
      pinsOnChart: (coin, timeframe) => pinsForChart(pins, coin, timeframe),
    }),
    [pins, pinOnFill, removePin, clearPins, clearChartPins, clearCoinPins],
  );

  return <EntryPatternPinsContext.Provider value={value}>{children}</EntryPatternPinsContext.Provider>;
}

const EMPTY: Ctx = {
  pins: [],
  pinOnFill: () => null,
  removePin: () => undefined,
  clearPins: () => undefined,
  clearChartPins: () => undefined,
  clearCoinPins: () => undefined,
  pinsOnChart: () => [],
};

export function useEntryPatternPins() {
  return useContext(EntryPatternPinsContext) ?? EMPTY;
}
