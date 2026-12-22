/** Built-in platform intro — public, no wallet or Pro gate. */

export const PLATFORM_WALKTHROUGH_ID = "platform-walkthrough";
export const PLATFORM_WALKTHROUGH_PATH = "/videos/platform-walkthrough.mp4";
export const PLATFORM_WALKTHROUGH_POSTER = "/videos/platform-walkthrough.jpg";
export const PLATFORM_WALKTHROUGH_TITLE = "How Equilibrium works";
export const PLATFORM_WALKTHROUGH_DESCRIPTION =
  "Official walkthrough of the platform: how the workspace, demo, live trading, scanner, and journal fit together. Open to everyone — no wallet or subscription required.";
export const PLATFORM_WALKTHROUGH_DURATION = "21 min";
export const PLATFORM_WALKTHROUGH_CATEGORY = "Start here";

export function platformWalkthroughApiVideo() {
  return {
    id: PLATFORM_WALKTHROUGH_ID,
    title: PLATFORM_WALKTHROUGH_TITLE,
    description: PLATFORM_WALKTHROUGH_DESCRIPTION,
    duration: PLATFORM_WALKTHROUGH_DURATION,
    category: PLATFORM_WALKTHROUGH_CATEGORY,
    youtubeId: null as string | null,
    videoPath: PLATFORM_WALKTHROUGH_PATH,
    thumbnailPath: PLATFORM_WALKTHROUGH_POSTER,
    academySection: "live_sessions" as const,
    createdAt: "2026-12-22T00:00:00.000Z",
  };
}

export function isPlatformWalkthroughId(id: string | null | undefined): boolean {
  return id === PLATFORM_WALKTHROUGH_ID;
}

export function isPublicLessonMediaUrl(url: string): boolean {
  const t = url.trim();
  if (!t) return false;
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const u = t.startsWith("http://") || t.startsWith("https://") ? new URL(t) : new URL(t, base);
    return u.pathname.startsWith("/videos/") && /\.(mp4|webm|ogg)$/i.test(u.pathname);
  } catch {
    return t.startsWith("/videos/") && /\.(mp4|webm|ogg)$/i.test(t);
  }
}
