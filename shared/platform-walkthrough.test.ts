import { describe, expect, it } from "vitest";
import {
  PLATFORM_WALKTHROUGH_ID,
  PLATFORM_WALKTHROUGH_PATH,
  isPlatformWalkthroughId,
  isPublicLessonMediaUrl,
  platformWalkthroughApiVideo,
} from "./platform-walkthrough";

describe("platform walkthrough catalog", () => {
  it("is a public same-origin mp4", () => {
    const row = platformWalkthroughApiVideo();
    expect(row.id).toBe(PLATFORM_WALKTHROUGH_ID);
    expect(row.videoPath).toBe(PLATFORM_WALKTHROUGH_PATH);
    expect(isPlatformWalkthroughId(row.id)).toBe(true);
    expect(isPublicLessonMediaUrl(row.videoPath)).toBe(true);
    expect(isPublicLessonMediaUrl("https://example.com/videos/platform-walkthrough.mp4")).toBe(true);
    expect(isPublicLessonMediaUrl("/api/uploads/files/abc")).toBe(false);
  });
});
