export type TierShape = {
  name: string;
  price: string;
  tagline: string;
  features: string[];
};

export const free: TierShape = {
  name: "Free",
  price: "$0",
  tagline: "For everyone, at home and at work. No license key needed.",
  features: [
    "Personal and commercial use",
    "All features unlocked",
    "AI on your Claude Code, Codex, or Antigravity plan, or your own key",
    "Postgres, MySQL, SQL Server, SQLite, ClickHouse",
    "Unlimited connections & history",
    "All future updates",
  ],
};
