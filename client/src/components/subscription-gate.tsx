import type { ReactNode } from "react";
import type { PremiumFeature } from "@/hooks/use-subscription";

interface SubscriptionGateProps {
  feature: PremiumFeature;
  children: ReactNode;
  title?: string;
  description?: string;
  variant?: "card" | "overlay";
}

/** Pro tools render for every visitor. Live send still needs a wallet on the ticket. */
export function SubscriptionGate({ children }: SubscriptionGateProps) {
  return <>{children}</>;
}
