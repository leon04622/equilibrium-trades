import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isTelegramConfigured,
  notifyTelegramApexHighProbability,
  notifyTelegramFromSupportMessage,
  notifyTelegramUserSupportMessage,
} from "./telegram-notify";

describe("telegram notify", () => {
  afterEach(() => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_CHAT_ID;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reports unconfigured when env is missing", () => {
    expect(isTelegramConfigured()).toBe(false);
  });

  it("skips admin support messages", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "token";
    process.env.TELEGRAM_CHAT_ID = "123";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    notifyTelegramFromSupportMessage({
      senderType: "admin",
      message: "hello from admin",
      walletAddress: "0xabc",
    });
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns not configured for outbound without env", async () => {
    const result = await notifyTelegramUserSupportMessage("0xabc", "help");
    expect(result.ok).toBe(false);
    expect(result.error).toBe("Telegram not configured");
  });

  it("skips apex alerts that are not high-probability 1h/4h", async () => {
    process.env.TELEGRAM_BOT_TOKEN = "token";
    process.env.TELEGRAM_CHAT_ID = "123";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await notifyTelegramApexHighProbability({
      coin: "BTC",
      timeframe: "15m",
      patternName: "Bull Flag",
      apexTier: "high_probability_trend_aligned",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
