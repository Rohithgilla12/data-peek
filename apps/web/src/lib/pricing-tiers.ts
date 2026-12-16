import { formatUsd, PRO_PRICE_CENTS } from "./sale";

export type TierShape = {
  name: string;
  price: string;
  priceMeta?: string;
  oldPrice?: string;
  badge?: string;
  tagline: string;
  features: string[];
};

export const personal: TierShape = {
  name: "Personal",
  price: "$0",
  tagline: "Solo devs, OSS, side projects, students.",
  features: [
    "All features unlocked",
    "AI on your Claude Code, Codex, or Antigravity plan, or your own key",
    "Postgres, MySQL, SQL Server, SQLite, ClickHouse",
    "Unlimited connections & history",
    "All future updates",
  ],
};

export const pro: TierShape = {
  name: "Pro",
  price: formatUsd(PRO_PRICE_CENTS),
  priceMeta: "1 year of updates",
  oldPrice: "$99",
  badge: "70% off",
  tagline: "Commercial use inside a for-profit team.",
  features: [
    "Everything in Personal",
    "Commercial use at work & for clients",
    "Every update for 12 months",
    "3 device activations",
    "Your version keeps working forever",
    "30-day money-back guarantee",
  ],
};
