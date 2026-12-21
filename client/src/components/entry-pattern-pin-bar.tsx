import React from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { LockedEntryPattern } from "@/lib/entry-pattern-pins";

export function EntryPatternPinBar({
  pins,
  onRemove,
  onClearAll,
  className,
}: {
  pins: LockedEntryPattern[];
  onRemove: (id: string) => void;
  onClearAll: () => void;
  className?: string;
}) {
  if (pins.length === 0) return null;
  return (
    <div
      className={cn(
        "absolute bottom-8 left-2 z-40 flex max-w-[min(92vw,420px)] flex-wrap items-center gap-1 pointer-events-auto",
        className,
      )}
      data-testid="entry-pattern-pins"
    >
      {pins.map((pin) => (
        <button
          key={pin.id}
          type="button"
          onClick={() => onRemove(pin.id)}
          className="inline-flex items-center gap-1 rounded-full border border-yellow-500/40 bg-[#1a2035]/95 px-2 py-0.5 text-[10px] text-yellow-200 hover:bg-yellow-500/15"
          title="Remove this taken-trade pattern"
          aria-label={`Remove ${pin.patternName} entry pattern`}
          data-testid={`entry-pattern-pin-${pin.id}`}
        >
          <span className="truncate max-w-[140px]">
            {pin.side === "long" ? "Long" : "Short"} · {pin.patternName}
          </span>
          <X className="h-3 w-3 shrink-0 opacity-80" />
        </button>
      ))}
      {pins.length > 1 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 px-2 text-[10px] border-yellow-500/30 bg-[#1b2035] text-yellow-100"
          onClick={onClearAll}
          aria-label="Clear all entry patterns"
          data-testid="entry-pattern-pins-clear"
        >
          Clear all
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-6 px-2 text-[10px] border-yellow-500/30 bg-[#1b2035] text-yellow-100"
          onClick={onClearAll}
          aria-label="Clear entry pattern"
          data-testid="entry-pattern-pins-clear"
        >
          Clear pin
        </Button>
      )}
    </div>
  );
}
