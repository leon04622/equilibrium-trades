import {
  closeDemoPosition,
  DEMO_MODE_KEY,
  DEMO_STORAGE_KEY,
  emptyDemoAccount,
  openDemoPosition,
  type DemoAccount,
  type DemoSide,
} from "@shared/demo-trading";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isDemoMode(): boolean {
  try {
    return localStorage.getItem(DEMO_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDemoMode(on: boolean): void {
  try {
    localStorage.setItem(DEMO_MODE_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function loadDemoAccount(): DemoAccount {
  const acct = readJson<DemoAccount>(DEMO_STORAGE_KEY, emptyDemoAccount());
  if (!acct || typeof acct.cash !== "number" || !Array.isArray(acct.positions)) {
    return emptyDemoAccount();
  }
  return {
    cash: acct.cash,
    positions: acct.positions ?? [],
    closed: acct.closed ?? [],
  };
}

export function saveDemoAccount(account: DemoAccount): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(account));
  } catch {
    /* ignore */
  }
}

export function resetDemoAccount(): DemoAccount {
  const next = emptyDemoAccount();
  saveDemoAccount(next);
  return next;
}

export function placeDemoTrade(input: {
  coin: string;
  side: DemoSide;
  size: number;
  price: number;
  leverage: number;
  sl?: number | null;
  tp?: number | null;
}): ReturnType<typeof openDemoPosition> {
  const result = openDemoPosition(loadDemoAccount(), input);
  if (result.ok) saveDemoAccount(result.account);
  return result;
}

export function flattenDemoTrade(id: string, mark: number): ReturnType<typeof closeDemoPosition> {
  const result = closeDemoPosition(loadDemoAccount(), id, mark);
  if (result.ok) saveDemoAccount(result.account);
  return result;
}
