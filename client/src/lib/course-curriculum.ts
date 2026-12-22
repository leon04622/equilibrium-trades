/**
 * Courses curriculum (`/learn`).
 *
 * To attach a video you record later:
 * 1. Put the file in `client/public/videos/courses/<lesson-id>.mp4`
 * 2. Set `videoPath` on that lesson to `/videos/courses/<lesson-id>.mp4`
 *
 * Numeric ids "1"–"18" stay so existing localStorage progress still counts.
 */
import {
  PLATFORM_WALKTHROUGH_DURATION,
  PLATFORM_WALKTHROUGH_PATH,
  PLATFORM_WALKTHROUGH_POSTER,
  PLATFORM_WALKTHROUGH_TITLE,
} from "@shared/platform-walkthrough";

export type CourseLessonDef = {
  id: string;
  title: string;
  duration: string;
  summary: string;
  /** Same-origin mp4 (or YouTube/Vimeo URL). Empty = outline only until you add the file. */
  videoPath?: string;
  posterPath?: string;
  patternId?: string;
};

export type CourseModuleDef = {
  id: string;
  title: string;
  description: string;
  lessonIds: string[];
};

export const COURSE_LESSONS: CourseLessonDef[] = [
  {
    id: "walkthrough",
    title: PLATFORM_WALKTHROUGH_TITLE,
    duration: PLATFORM_WALKTHROUGH_DURATION,
    summary:
      "Official tour of the workspace: dashboard, charts, demo, live ticket, scanner, liquidity, journal, and help. Watch this first — no wallet required.",
    videoPath: PLATFORM_WALKTHROUGH_PATH,
    posterPath: PLATFORM_WALKTHROUGH_POSTER,
  },
  {
    id: "desks",
    title: "Dashboard, demo, and live desks",
    duration: "8 min",
    summary:
      "Demo and live stay on separate pages so paper fills never look like Hyperliquid fills. Use demo to practise the ticket; live still needs a signer.",
  },
  {
    id: "wallet-pace",
    title: "Connect a wallet without rushing a trade",
    duration: "6 min",
    summary:
      "You can browse charts, scanner, and lessons without a wallet. Connect only when you are ready to send, deposit, or journal against an address.",
  },

  { id: "1", title: "Introduction to Technical Analysis", duration: "5 min", summary: "Price, time, and structure — what the chart is actually showing before you add indicators." },
  { id: "2", title: "Understanding Candlesticks", duration: "8 min", summary: "Open, high, low, close, and why a single candle is not a setup on its own." },
  { id: "3", title: "Support and Resistance", duration: "10 min", summary: "Where orders tend to rest, and how those levels fail when liquidity is taken." },
  { id: "4", title: "Trend Lines and Channels", duration: "12 min", summary: "Swing structure, rising/falling channels, and when a break is real versus a wick." },

  { id: "5", title: "Understanding Moving Averages", duration: "7 min", summary: "SMAs lag price on purpose. Use them as a filter, not as a crystal ball." },
  { id: "6", title: "The 21 SMA — Fast Signal", duration: "6 min", summary: "The short average that reacts first. Crosses only matter in context of the 200." },
  { id: "7", title: "The 200 SMA — Trend Filter", duration: "8 min", summary: "Bias: above the 200 you favour longs; below it you favour shorts. Do not fight it on the 1-minute." },
  { id: "8", title: "5-Minute Confirmation", duration: "10 min", summary: "Wait for the 5-minute (or your higher TF) to agree before you size the 1-minute trigger." },
  { id: "9", title: "Putting It All Together", duration: "15 min", summary: "21/200 alignment, pattern at the right edge, then a defined stop and target on the ticket." },

  { id: "10", title: "Bull Flags", duration: "10 min", summary: "Impulse, orderly pullback, and continuation — only with bullish SMA bias.", patternId: "bull-flag" },
  { id: "11", title: "Bear Flags", duration: "10 min", summary: "The inverse: impulse down, tight bounce, continuation lower.", patternId: "bear-flag" },
  { id: "12", title: "Ascending Triangles", duration: "12 min", summary: "Flat top, rising lows. Measure the height for a realistic target.", patternId: "ascending-triangle" },
  { id: "13", title: "Descending Triangles", duration: "12 min", summary: "Flat floor, falling highs. Same geometry, opposite bias.", patternId: "descending-triangle" },
  { id: "14", title: "Pennants", duration: "8 min", summary: "A tight coil after an impulse — if it drifts into a sloppy range, skip it.", patternId: "pennant" },

  { id: "15", title: "Double Tops & Bottoms", duration: "12 min", summary: "Failed retests at the same level. Wait for the neckline, not the second wick.", patternId: "double-top" },
  { id: "16", title: "Head and Shoulders", duration: "15 min", summary: "Left shoulder, head, right shoulder, neckline. Common at 21/200 rolls.", patternId: "head-and-shoulders" },
  { id: "17", title: "Wedges", duration: "10 min", summary: "Rising wedge often resolves down; falling wedge often resolves up.", patternId: "wedge-rising" },
  { id: "18", title: "Diamond Patterns", duration: "12 min", summary: "Broadening then contracting. Rare — only take a clean textbook shape.", patternId: "diamond" },

  {
    id: "size-bar",
    title: "Position size and the drag bar",
    duration: "8 min",
    summary: "Size like Hyperliquid: percent of buying power, then the same bar to close part or all of the position.",
  },
  {
    id: "tpsl-before",
    title: "Stop loss and take profit before you click buy",
    duration: "10 min",
    summary: "Type TP and SL on the ticket, or drag them on the chart after fill. Invalid levels should block the order.",
  },
  {
    id: "confirm-order",
    title: "Confirm the order, then manage",
    duration: "6 min",
    summary: "Nothing opens until you confirm. After fill, the entry pattern stays on that timeframe until you close or cancel the pin.",
  },
  {
    id: "one-position",
    title: "One net position per coin",
    duration: "6 min",
    summary: "Hyperliquid nets. Two BTC buys are one row, not two. Do not try to run a long and a short on the same asset.",
  },

  {
    id: "scanner-what",
    title: "What the Market Scanner is (and is not)",
    duration: "8 min",
    summary: "It ranks structure and SMA alignment. It is not a signal service and it is not named AI on the platform.",
  },
  {
    id: "scanner-quality",
    title: "Forming vs high-probability setups",
    duration: "10 min",
    summary: "New patterns stay vivid. A pattern you already traded goes faint until you flatten. Skip crowded, low-quality flags.",
  },
  {
    id: "scanner-timeframes",
    title: "Timeframes and pinning the entry",
    duration: "8 min",
    summary: "Take the setup on the TF it formed. The pin stays on that TF with an X to clear it — it should not follow you to every interval.",
  },

  {
    id: "liquidity-read",
    title: "Liquidity read in one page",
    duration: "10 min",
    summary: "Where longs or shorts are likely to get squeezed. Use it before you size, not after you are already in.",
  },
  {
    id: "heatmap",
    title: "Heatmap and book pressure",
    duration: "10 min",
    summary: "Resting liquidity, trades, and last print. Zoom the price axis like a Bookmap-style read, then wait — do not chase a thin print.",
  },
  {
    id: "sweeps",
    title: "Sweeps, stops, and fake breaks",
    duration: "8 min",
    summary: "A wick through a level that immediately reclaims is often a stop run, not a breakout. Combine with 21/200 bias.",
  },

  {
    id: "journal-record",
    title: "Recording every trade",
    duration: "8 min",
    summary: "Demo and live fills should land in the journal automatically. If a row is missing, you cannot review it later.",
  },
  {
    id: "journal-review",
    title: "Reviewing losers without rewriting history",
    duration: "8 min",
    summary: "Grade the process: did you have SMA bias, a pattern, a stop, and a size you can live with? P&L is the score, not the lesson.",
  },
  {
    id: "alerts",
    title: "Alerts that actually fire",
    duration: "6 min",
    summary: "Settings toggles: pattern, SMA, trade, and education. In-app toasts always; desktop needs browser permission. Telegram is optional on the server.",
  },

  {
    id: "funding",
    title: "Funding with USDC on Arbitrum",
    duration: "10 min",
    summary: "Same EVM wallets Hyperliquid users already use. Gas, minimums, and waiting for the deposit to show on the ticket.",
  },
  {
    id: "demo-then-live",
    title: "Demo first, then size down live",
    duration: "8 min",
    summary: "Prove the workflow on paper. First live trades should be smaller than demo, not larger because you 'know it now'.",
  },
];

export const COURSE_MODULES: CourseModuleDef[] = [
  {
    id: "start-here",
    title: "Start here",
    description: "How the platform is laid out. Watch the walkthrough, then the two short desk lessons.",
    lessonIds: ["walkthrough", "desks", "wallet-pace"],
  },
  {
    id: "basics",
    title: "Trading basics",
    description: "Candles, levels, and channels — the language the rest of the course uses.",
    lessonIds: ["1", "2", "3", "4"],
  },
  {
    id: "sma-strategy",
    title: "The Equilibrium SMA strategy",
    description: "21/200 bias, 5-minute confirmation, and only then a pattern.",
    lessonIds: ["5", "6", "7", "8", "9"],
  },
  {
    id: "continuation",
    title: "Continuation patterns",
    description: "Flags, triangles, and pennants that agree with the trend filter.",
    lessonIds: ["10", "11", "12", "13", "14"],
  },
  {
    id: "reversal",
    title: "Reversal patterns",
    description: "Doubles, head and shoulders, wedges, and diamonds — still filtered by the 200.",
    lessonIds: ["15", "16", "17", "18"],
  },
  {
    id: "ticket",
    title: "Risk, size, and the order ticket",
    description: "Percent size, TP/SL before entry, confirm, and one net position per coin.",
    lessonIds: ["size-bar", "tpsl-before", "confirm-order", "one-position"],
  },
  {
    id: "scanner",
    title: "Market Scanner",
    description: "How to read scanner quality, timeframes, and the entry-pattern pin.",
    lessonIds: ["scanner-what", "scanner-quality", "scanner-timeframes"],
  },
  {
    id: "liquidity",
    title: "Liquidity and heatmap",
    description: "Squeeze reading, book pressure, and stop runs — the Tools pages in practice.",
    lessonIds: ["liquidity-read", "heatmap", "sweeps"],
  },
  {
    id: "journal",
    title: "Journal, review, and alerts",
    description: "Store the trade, review the process, and keep notifications connected.",
    lessonIds: ["journal-record", "journal-review", "alerts"],
  },
  {
    id: "live",
    title: "Going live",
    description: "Funding and the jump from demo size to a smaller first live size.",
    lessonIds: ["funding", "demo-then-live"],
  },
];

const LESSON_BY_ID = new Map(COURSE_LESSONS.map((l) => [l.id, l]));

export function courseLessonById(id: string): CourseLessonDef | undefined {
  return LESSON_BY_ID.get(id);
}

export function isCourseLessonReady(lesson: CourseLessonDef): boolean {
  return Boolean(lesson.videoPath?.trim() || lesson.patternId);
}
