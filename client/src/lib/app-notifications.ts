import { toast } from "@/hooks/use-toast";

export const NOTIFICATION_STORAGE_KEY = "equilibrium_notifications";
export const NOTIFICATION_PREFS_EVENT = "eq-notification-prefs";

export type AlertKind = "pattern" | "sma" | "trade" | "edu";

export type NotificationSettings = {
  patternAlerts: boolean;
  smaAlerts: boolean;
  tradeAlerts: boolean;
  eduAlerts: boolean;
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  patternAlerts: true,
  smaAlerts: true,
  tradeAlerts: true,
  eduAlerts: false,
};

const KIND_TO_PREF: Record<AlertKind, keyof NotificationSettings> = {
  pattern: "patternAlerts",
  sma: "smaAlerts",
  trade: "tradeAlerts",
  edu: "eduAlerts",
};

const lastFired = new Map<string, number>();
const DEDUP_MS = 45_000;
let memoryPrefs: NotificationSettings | null = null;

export function loadNotificationSettings(): NotificationSettings {
  try {
    const stored = localStorage.getItem(NOTIFICATION_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<NotificationSettings>;
      return { ...DEFAULT_NOTIFICATION_SETTINGS, ...parsed };
    }
  } catch {
    /* node / private mode */
  }
  return { ...(memoryPrefs ?? DEFAULT_NOTIFICATION_SETTINGS) };
}

export function saveNotificationSettings(next: NotificationSettings): void {
  memoryPrefs = { ...next };
  try {
    localStorage.setItem(NOTIFICATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  try {
    window.dispatchEvent(new Event(NOTIFICATION_PREFS_EVENT));
  } catch {
    /* ignore */
  }
}

export function isAlertEnabled(kind: AlertKind, prefs = loadNotificationSettings()): boolean {
  return Boolean(prefs[KIND_TO_PREF[kind]]);
}

export function alertDedupKey(kind: AlertKind, title: string, description?: string): string {
  return `${kind}|${title}|${description ?? ""}`;
}

export function shouldFireAlert(kind: AlertKind, title: string, description?: string, now = Date.now()): boolean {
  if (!isAlertEnabled(kind)) return false;
  const key = alertDedupKey(kind, title, description);
  const prev = lastFired.get(key);
  if (prev != null && now - prev < DEDUP_MS) return false;
  lastFired.set(key, now);
  return true;
}

/** For tests. */
export function resetAlertDedup(): void {
  lastFired.clear();
  memoryPrefs = null;
}

export async function ensureBrowserNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "granted" || Notification.permission === "denied") {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function pushAppAlert(input: {
  kind: AlertKind;
  title: string;
  description?: string;
}): boolean {
  if (!shouldFireAlert(input.kind, input.title, input.description)) return false;
  toast({ title: input.title, description: input.description });
  if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(input.title, { body: input.description, silent: true });
    } catch {
      /* ignore */
    }
  }
  return true;
}
