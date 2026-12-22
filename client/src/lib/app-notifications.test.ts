import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  isAlertEnabled,
  loadNotificationSettings,
  resetAlertDedup,
  saveNotificationSettings,
  shouldFireAlert,
} from "./app-notifications";

beforeEach(() => {
  resetAlertDedup();
  try {
    localStorage.clear();
  } catch {
    /* node */
  }
});

afterEach(() => {
  resetAlertDedup();
  try {
    localStorage.clear();
  } catch {
    /* node */
  }
});

describe("app notifications", () => {
  it("defaults pattern/sma/trade on and edu off", () => {
    expect(loadNotificationSettings()).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(isAlertEnabled("pattern")).toBe(true);
    expect(isAlertEnabled("edu")).toBe(false);
  });

  it("respects saved toggles", () => {
    saveNotificationSettings({ ...DEFAULT_NOTIFICATION_SETTINGS, smaAlerts: false });
    expect(isAlertEnabled("sma")).toBe(false);
    expect(shouldFireAlert("sma", "21 crossed 200", "BTC bullish", 1_000)).toBe(false);
    saveNotificationSettings({ ...DEFAULT_NOTIFICATION_SETTINGS, smaAlerts: true });
    expect(shouldFireAlert("sma", "21 crossed 200", "BTC bullish", 1_000)).toBe(true);
  });

  it("dedupes the same alert within the cooldown window", () => {
    expect(shouldFireAlert("sma", "21 crossed 200", "BTC bullish", 1_000)).toBe(true);
    expect(shouldFireAlert("sma", "21 crossed 200", "BTC bullish", 1_000 + 1_000)).toBe(false);
    expect(shouldFireAlert("sma", "21 crossed 200", "BTC bullish", 1_000 + 50_000)).toBe(true);
  });
});
