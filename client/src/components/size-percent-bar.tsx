import { cn } from "@/lib/utils";

/** Hyperliquid-style 0–100% drag bar with clickable quarter ticks. */
export function SizePercentBar({
  value,
  onChange,
  disabled,
  testId = "slider-size-percent",
  tickTestIdPrefix = "size-pct",
}: {
  value: number;
  onChange: (pct: number) => void;
  disabled?: boolean;
  testId?: string;
  tickTestIdPrefix?: string;
}) {
  const pct = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  return (
    <div className="space-y-1">
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={pct}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer accent-primary disabled:opacity-50"
        data-testid={testId}
        aria-label="Size percent"
      />
      <div className="flex justify-between">
        {[0, 25, 50, 75, 100].map((p) => (
          <button
            key={p}
            type="button"
            disabled={disabled}
            onClick={() => onChange(p)}
            className={cn(
              "text-[10px] font-mono tabular-nums text-muted-foreground hover:text-foreground disabled:opacity-50",
              Math.round(pct) === p && "font-semibold text-foreground",
            )}
            data-testid={`${tickTestIdPrefix}-${p}`}
          >
            {p}%
          </button>
        ))}
      </div>
    </div>
  );
}
