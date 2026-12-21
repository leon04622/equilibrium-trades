export function normalizeAppPath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname || "/";
}

export function isLiveTradingPath(pathname: string): boolean {
  const p = normalizeAppPath(pathname);
  return p === "/trading" || p === "/trade";
}

export function isDemoTradingPath(pathname: string): boolean {
  return normalizeAppPath(pathname) === "/demo";
}

export function isTradingWorkspacePath(pathname: string): boolean {
  return isLiveTradingPath(pathname) || isDemoTradingPath(pathname);
}

export function demoWorkspaceHref(coin?: string): string {
  const q = coin?.trim() ? `?coin=${encodeURIComponent(coin.trim())}` : "";
  return `/demo${q}`;
}

export function liveWorkspaceHref(coin?: string): string {
  const q = coin?.trim() ? `?coin=${encodeURIComponent(coin.trim())}` : "";
  return `/trading${q}`;
}
