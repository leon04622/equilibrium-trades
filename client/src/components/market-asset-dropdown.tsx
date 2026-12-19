import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type MarketAssetTab = "all" | "favorites";

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

export function marketAssetLabel(coin: string, displayByCoin?: Record<string, string>): string {
  return displayByCoin?.[coin]?.trim() || coin;
}

type MarketAssetDropdownProps = {
  tickers: string[];
  displayByCoin?: Record<string, string>;
  loading?: boolean;
  favorites: Set<string>;
  onToggleFavorite: (coin: string) => void;
  onSelect: (label: string, coin: string) => void;
  selectedLabels?: string[];
  scanFavoritesOnly?: boolean;
  onScanFavoritesToggle?: () => void;
  triggerTestId?: string;
};

export function MarketAssetDropdown({
  tickers,
  displayByCoin,
  loading,
  favorites,
  onToggleFavorite,
  onSelect,
  selectedLabels = [],
  scanFavoritesOnly = false,
  onScanFavoritesToggle,
  triggerTestId = "button-open-asset-picker",
}: MarketAssetDropdownProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<MarketAssetTab>("all");
  const [filter, setFilter] = useState("");

  useEffect(() => {
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const previewLabels = useMemo(() => {
    const starred = tickers
      .filter((coin) => favorites.has(coin))
      .map((coin) => marketAssetLabel(coin, displayByCoin));
    const source =
      starred.length > 0
        ? starred
        : tickers.slice(0, 3).map((coin) => marketAssetLabel(coin, displayByCoin));
    return source.slice(0, 3);
  }, [tickers, favorites, displayByCoin]);

  const rows = useMemo(() => {
    const fragment = normalize(filter);
    const list = tickers.map((coin) => {
      const label = marketAssetLabel(coin, displayByCoin);
      return {
        coin,
        label,
        isSpot: coin.startsWith("@"),
        starred: favorites.has(coin),
      };
    });
    const filtered = list.filter((row) => {
      if (tab === "favorites" && !row.starred) return false;
      if (!fragment) return true;
      return normalize(row.coin).includes(fragment) || normalize(row.label).includes(fragment);
    });
    filtered.sort((a, b) => {
      if (tab === "all" && a.starred !== b.starred) return a.starred ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
    return filtered;
  }, [tickers, displayByCoin, favorites, filter, tab]);

  function pickFirstMatch() {
    const first = rows[0];
    if (!first) return;
    onSelect(first.label, first.coin);
    setFilter("");
  }

  return (
    <div ref={rootRef} className="relative max-w-xl space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="listbox"
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-left transition-colors hover:bg-accent/60",
            open && "border-primary/50 bg-accent/40",
          )}
          data-testid={triggerTestId}
        >
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/20">
            <span className="text-[10px] font-bold text-primary">
              {(previewLabels[0] || "M").slice(0, 1)}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-sm font-semibold">
                {selectedLabels[0] || previewLabels[0] || "All markets"}
              </span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
                  open && "rotate-180",
                )}
              />
            </div>
            <p className="truncate text-[10px] text-muted-foreground">
              {tickers.length || "…"} markets
              {favorites.size > 0 ? ` · ${favorites.size} starred` : ""}
              {" · "}
              <span className="font-medium text-primary">Click for more</span>
            </p>
          </div>
        </button>
        {onScanFavoritesToggle ? (
          <Button
            type="button"
            size="sm"
            variant={scanFavoritesOnly ? "secondary" : "outline"}
            className="h-8 shrink-0 px-2 text-xs"
            onClick={onScanFavoritesToggle}
            disabled={favorites.size === 0}
            data-testid="button-scan-favorites"
          >
            {scanFavoritesOnly ? "Scanning favorites" : "Scan favorites"}
          </Button>
        ) : null}
      </div>

      {open ? (
        <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-lg border border-border bg-card shadow-2xl">
          <div className="flex items-center gap-2 border-b border-border p-1.5">
            <div className="relative flex-1">
              <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    pickFirstMatch();
                  }
                }}
                placeholder="Search markets…"
                className="h-7 pl-7 text-xs"
                data-testid="input-asset-directory"
                autoFocus
              />
            </div>
            <span className="whitespace-nowrap pr-1 text-[10px] text-muted-foreground">{favorites.size} ★</span>
          </div>
          <div className="flex items-center gap-0 px-2">
            {(
              [
                { id: "all" as const, label: `All (${tickers.length || "…"})` },
                { id: "favorites" as const, label: `Favorites (${favorites.size})` },
              ]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  "border-b-2 px-2.5 py-1.5 text-[11px] font-medium transition-colors",
                  tab === item.id
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="max-h-[240px] overflow-y-auto">
            {loading ? (
              <p className="px-3 py-5 text-center text-xs text-muted-foreground">Loading markets…</p>
            ) : rows.length === 0 ? (
              <p className="px-3 py-5 text-center text-xs text-muted-foreground">
                {tab === "favorites"
                  ? "Star markets you use most. They stay here and in the trade picker."
                  : "No markets matched that filter."}
              </p>
            ) : (
              rows.map((row) => (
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
                    onClick={() => onToggleFavorite(row.coin)}
                    data-testid={`star-scanner-${row.coin}`}
                  >
                    <Star className="h-3 w-3" fill={row.starred ? "currentColor" : "none"} />
                  </button>
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                    onClick={() => onSelect(row.label, row.coin)}
                  >
                    <span className="truncate text-xs font-semibold">{row.label}</span>
                    {row.isSpot ? (
                      <span className="shrink-0 rounded border border-blue-400/30 bg-blue-400/10 px-1 text-[9px] text-blue-400">
                        Spot
                      </span>
                    ) : (
                      <span className="shrink-0 rounded border px-1 text-[9px] text-muted-foreground">Perp</span>
                    )}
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
  );
}
