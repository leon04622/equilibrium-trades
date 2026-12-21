import type { PatternSketch } from "@shared/pattern-sketch";

export const MAX_ENTRY_PATTERN_PINS = 8;
export const ENTRY_PATTERN_PINS_KEY_PREFIX = "eq_entry_pattern_pins_";

export type LockedEntryPattern = {
  id: string;
  coin: string;
  timeframe: string;
  side: "long" | "short";
  patternName: string;
  bias: "bullish" | "bearish" | "neutral";
  sketch: PatternSketch;
  fillPrice: number;
  pinnedAt: string;
};

export function entryPatternFingerprint(
  p: Pick<LockedEntryPattern, "coin" | "timeframe" | "patternName" | "sketch">,
): string {
  const first = p.sketch.lines[0]?.a;
  return `${p.coin}|${p.timeframe}|${p.patternName}|${first?.time ?? 0}|${first?.price ?? 0}`;
}

export function clonePatternSketch(sketch: PatternSketch): PatternSketch {
  return JSON.parse(JSON.stringify(sketch)) as PatternSketch;
}

export function canPinEntryPattern(sketch: PatternSketch | null | undefined): boolean {
  return (sketch?.lines.length ?? 0) >= 2;
}

export function liveSketchIsPinned(
  pins: LockedEntryPattern[],
  live: Pick<LockedEntryPattern, "coin" | "timeframe" | "patternName" | "sketch">,
): boolean {
  const fp = entryPatternFingerprint(live);
  return pins.some((p) => entryPatternFingerprint(p) === fp);
}

export function mergePinnedEntryPattern(
  existing: LockedEntryPattern[],
  next: LockedEntryPattern,
): LockedEntryPattern[] {
  const fp = entryPatternFingerprint(next);
  if (existing.some((p) => entryPatternFingerprint(p) === fp)) {
    return existing.filter((p) => p.coin !== next.coin || entryPatternFingerprint(p) === fp);
  }
  const rest = existing.filter((p) => p.coin !== next.coin);
  return [{ ...next, sketch: clonePatternSketch(next.sketch) }, ...rest].slice(0, MAX_ENTRY_PATTERN_PINS);
}

export function pinsForChart(
  pins: LockedEntryPattern[],
  coin: string,
  timeframe: string,
): LockedEntryPattern[] {
  const onChart = pins.filter((p) => p.coin === coin && p.timeframe === timeframe);
  return onChart
    .slice()
    .sort((a, b) => Date.parse(b.pinnedAt) - Date.parse(a.pinnedAt))
    .slice(0, 1);
}

export function withoutChartPins(
  pins: LockedEntryPattern[],
  coin: string,
  timeframe: string,
): LockedEntryPattern[] {
  return pins.filter((p) => p.coin !== coin || p.timeframe !== timeframe);
}

export function withoutCoinPins(pins: LockedEntryPattern[], coin: string): LockedEntryPattern[] {
  return pins.filter((p) => p.coin !== coin);
}

export function storageKeyForWallet(wallet: string): string {
  return `${ENTRY_PATTERN_PINS_KEY_PREFIX}${wallet.trim().toLowerCase()}`;
}

export function parseStoredEntryPins(raw: string | null): LockedEntryPattern[] {
  if (!raw?.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row): row is LockedEntryPattern => {
      if (!row || typeof row !== "object") return false;
      const p = row as Partial<LockedEntryPattern>;
      return (
        typeof p.id === "string" &&
        typeof p.coin === "string" &&
        typeof p.timeframe === "string" &&
        (p.side === "long" || p.side === "short") &&
        typeof p.patternName === "string" &&
        !!p.sketch &&
        Array.isArray(p.sketch.lines) &&
        p.sketch.lines.length >= 2
      );
    });
  } catch {
    return [];
  }
}
