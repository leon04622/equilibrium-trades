export const PLATFORM_WALKTHROUGH_HEADING = "Platform walkthroughs";

export type PlatformWalkthrough = {
  id: string;
  title: string;
  description: string;
  file: string;
};

export const PLATFORM_WALKTHROUGHS: PlatformWalkthrough[] = [
  { id: "00_welcome", title: "Welcome", description: "How the sidebar and workspace are laid out.", file: "00_welcome.mp4" },
  { id: "01_dashboard", title: "Dashboard", description: "Home screen, shortcuts, and orientation.", file: "01_dashboard.mp4" },
  { id: "02_trading", title: "Trading", description: "Live chart, size, and the order ticket.", file: "02_trading.mp4" },
  { id: "03_patterns", title: "Pattern Library", description: "Setup language and invalidation.", file: "03_patterns.mp4" },
  { id: "04_candles", title: "Candlesticks", description: "How candle behaviour is taught in-app.", file: "04_candles.mp4" },
  { id: "05_courses", title: "Courses", description: "SMA method and pattern modules.", file: "05_courses.mp4" },
  { id: "06_videos", title: "Videos / vault", description: "Where Pro lessons live.", file: "06_videos.mp4" },
  { id: "07_signals", title: "AI Signals", description: "Scanner with context, not blind alerts.", file: "07_signals.mp4" },
  { id: "08_liquidity", title: "Liquidity read", description: "Squeeze reading in one page.", file: "08_liquidity.mp4" },
  { id: "09_heatmap", title: "Heatmap", description: "Bookmap-style order-book heat.", file: "09_heatmap.mp4" },
  { id: "10_journal", title: "Journal", description: "Review decisions after the session.", file: "10_journal.mp4" },
  { id: "11_funding", title: "Funding", description: "Deposit and withdraw USDC.", file: "11_funding.mp4" },
  { id: "12_portfolio", title: "Portfolio", description: "Balances and exposure.", file: "12_portfolio.mp4" },
  { id: "13_deposit_guide", title: "Deposit guide", description: "USDC on Arbitrum, step by step.", file: "13_deposit_guide.mp4" },
  { id: "14_docs", title: "Docs", description: "Written reference for workflows.", file: "14_docs.mp4" },
  { id: "15_pricing", title: "Subscription", description: "Membership and Pro access.", file: "15_pricing.mp4" },
  { id: "16_settings", title: "Settings", description: "Workspace preferences.", file: "16_settings.mp4" },
  { id: "17_trading_account", title: "Trading Account", description: "Wallet, builder, and Hyperliquid account.", file: "17_trading_account.mp4" },
];

export function walkthroughPublicUrl(file: string): string {
  return `/walkthroughs/${file}`;
}

export function isPlatformWalkthroughUrl(url: string): boolean {
  try {
    const path = url.includes("://") ? new URL(url).pathname : url;
    return path.startsWith("/walkthroughs/");
  } catch {
    return url.includes("/walkthroughs/");
  }
}
