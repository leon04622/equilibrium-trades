import type { ReactNode } from "react";

/**
 * Pro tools are browseable without a wallet so the product can be recorded and walked through.
 * Live Hyperliquid orders still require a connected signer on the ticket.
 */
export function SubscriptionGuard({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
