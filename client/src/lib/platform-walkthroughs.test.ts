import { describe, expect, it } from "vitest";
import {
  PLATFORM_WALKTHROUGHS,
  isPlatformWalkthroughUrl,
  walkthroughPublicUrl,
} from "./platform-walkthroughs";

describe("platform walkthroughs", () => {
  it("covers every main page clip", () => {
    expect(PLATFORM_WALKTHROUGHS).toHaveLength(18);
    expect(PLATFORM_WALKTHROUGHS[0]?.id).toBe("00_welcome");
    expect(walkthroughPublicUrl("02_trading.mp4")).toBe("/walkthroughs/02_trading.mp4");
    expect(isPlatformWalkthroughUrl("/walkthroughs/09_heatmap.mp4")).toBe(true);
    expect(isPlatformWalkthroughUrl("https://www.equilibrium-trading.xyz/walkthroughs/01_dashboard.mp4")).toBe(true);
    expect(isPlatformWalkthroughUrl("/api/uploads/files/abc")).toBe(false);
  });
});
