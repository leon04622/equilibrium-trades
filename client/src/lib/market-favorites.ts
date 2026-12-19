/** Shared starred markets for the trade picker and Market scanner. */

export const MARKET_FAVORITES_KEY = "hl_favorites";
const MARKET_FAVORITES_EVENT = "eq-market-favorites";
const DEFAULT_FAVORITES = ["BTC", "ETH", "SOL"] as const;

function parseFavoriteCoins(raw: string | null): string[] {
  if (!raw) return [...DEFAULT_FAVORITES];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_FAVORITES];
    return parsed.map((c) => String(c).trim()).filter(Boolean);
  } catch {
    return [...DEFAULT_FAVORITES];
  }
}

export function loadMarketFavorites(): Set<string> {
  if (typeof window === "undefined") return new Set(DEFAULT_FAVORITES);
  try {
    return new Set(parseFavoriteCoins(localStorage.getItem(MARKET_FAVORITES_KEY)));
  } catch {
    return new Set(DEFAULT_FAVORITES);
  }
}

export function saveMarketFavorites(favs: Set<string> | Iterable<string>): Set<string> {
  const next = new Set([...favs].map((c) => c.trim()).filter(Boolean));
  if (typeof window !== "undefined") {
    localStorage.setItem(MARKET_FAVORITES_KEY, JSON.stringify([...next]));
    window.dispatchEvent(new CustomEvent(MARKET_FAVORITES_EVENT));
  }
  return next;
}

export function toggleMarketFavorite(coin: string): Set<string> {
  const next = loadMarketFavorites();
  const id = coin.trim();
  if (!id) return next;
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return saveMarketFavorites(next);
}

export function mergeMarketFavorites(coins: Iterable<string>): Set<string> {
  const next = loadMarketFavorites();
  for (const c of coins) {
    const id = String(c).trim();
    if (id) next.add(id);
  }
  return saveMarketFavorites(next);
}

export function subscribeMarketFavorites(onChange: (favs: Set<string>) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const emit = () => onChange(loadMarketFavorites());
  const onStorage = (e: StorageEvent) => {
    if (e.key === MARKET_FAVORITES_KEY) emit();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(MARKET_FAVORITES_EVENT, emit);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(MARKET_FAVORITES_EVENT, emit);
  };
}
