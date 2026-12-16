import type { BlogPost, BlogPostMeta } from "./blog";
import { faqs } from "./faqs";
import { personal, pro, type TierShape } from "./pricing-tiers";
import type { CurrentRelease } from "./release";
import { formatUsd, PRICES_AS_OF, PRO_PRICE_CENTS } from "./sale";
import { SITE_CONFIG } from "./seo";

const SITE = SITE_CONFIG.url;
const DOCS = "https://docs.datapeek.dev";

const SUMMARY = `data-peek is a fast, keyboard-first desktop SQL client for PostgreSQL, MySQL, Microsoft SQL Server, SQLite, and ClickHouse (beta), available for macOS, Windows, and Linux. It is free for personal use with every feature unlocked; commercial use inside a for-profit team of two or more needs a Pro license, a single ${formatUsd(PRO_PRICE_CENTS)} payment that includes 12 months of updates on 3 devices. Its AI assistant runs on an existing Claude Code, Codex, or Antigravity subscription, on your own API key, or on a local Ollama model. Queries run directly from your machine to your database, credentials live in the OS keychain, and there is no telemetry. The source is MIT-licensed on GitHub.`;

type PageLink = { title: string; url: string; note: string };

const KEY_PAGES: { section: string; links: PageLink[] }[] = [
  {
    section: "Product",
    links: [
      {
        title: "Overview",
        url: `${SITE}/index.md`,
        note: "What data-peek is, pricing, and FAQ, in markdown",
      },
      {
        title: "Download",
        url: `${SITE}/download`,
        note: "Installers for macOS, Windows, and Linux",
      },
      {
        title: "Pricing",
        url: `${SITE}/pricing.md`,
        note: "Personal (free) and Pro tiers, and what counts as commercial use",
      },
      {
        title: "AI on your Claude Code subscription",
        url: `${SITE}/ai/claude-code-subscription`,
        note: "Use the AI assistant on an existing Claude Code, Codex, or Antigravity plan",
      },
      {
        title: "Students and open source",
        url: `${SITE}/community`,
        note: "Free licenses for students, educators, and OSS contributors",
      },
    ],
  },
  {
    section: "Databases",
    links: [
      {
        title: "Supported databases",
        url: `${SITE}/databases`,
        note: "PostgreSQL, MySQL, SQL Server, SQLite, and ClickHouse (beta)",
      },
      {
        title: "PostgreSQL",
        url: `${SITE}/databases/postgresql`,
        note: "PostgreSQL support, including EXPLAIN ANALYZE and custom types",
      },
      {
        title: "MySQL",
        url: `${SITE}/databases/mysql`,
        note: "MySQL and MariaDB support",
      },
      {
        title: "SQL Server",
        url: `${SITE}/databases/sql-server`,
        note: "Microsoft SQL Server and Azure SQL support",
      },
      {
        title: "SQLite",
        url: `${SITE}/databases/sqlite`,
        note: "Local SQLite files",
      },
      {
        title: "ClickHouse",
        url: `${SITE}/databases/clickhouse`,
        note: "Beta: querying and browsing ClickHouse over HTTP",
      },
      {
        title: "Compare",
        url: `${SITE}/compare`,
        note: "How data-peek differs from pgAdmin, DBeaver, and other clients",
      },
    ],
  },
  {
    section: "Documentation",
    links: [
      {
        title: "Docs index for LLMs",
        url: `${DOCS}/llms.txt`,
        note: "Every documentation page, linked as markdown",
      },
      {
        title: "Documentation",
        url: `${DOCS}/docs`,
        note: "Installation, connections, features, and keyboard shortcuts",
      },
      {
        title: "Source code",
        url: "https://github.com/Rohithgilla12/data-peek",
        note: "MIT-licensed source and issue tracker",
      },
    ],
  },
];

const OPTIONAL: PageLink[] = [
  { title: "Privacy", url: `${SITE}/privacy`, note: "Privacy policy" },
  { title: "Terms", url: `${SITE}/terms`, note: "Terms of service" },
];

function isoDay(value: string): string {
  return new Date(value).toISOString().slice(0, 10);
}

function linkList(links: PageLink[]): string {
  return links
    .map((link) => `- [${link.title}](${link.url}): ${link.note}`)
    .join("\n");
}

function releaseLine(release: CurrentRelease): string {
  const date = release.publishedAt && isoDay(release.publishedAt);
  return date
    ? `Current version: v${release.version}, released ${date}.`
    : `Current version: v${release.version}.`;
}

function tierMarkdown(tier: TierShape): string {
  const price = tier.priceMeta
    ? `${tier.price} (${tier.priceMeta})`
    : tier.price;
  return [
    `### ${tier.name}: ${price}`,
    "",
    tier.tagline,
    "",
    ...tier.features.map((feature) => `- ${feature}`),
  ].join("\n");
}

function pricingSection(): string {
  return [
    "## How much does data-peek cost?",
    "",
    `Prices in US dollars, as of ${PRICES_AS_OF}. Nothing renews automatically.`,
    "",
    tierMarkdown(personal),
    "",
    tierMarkdown({ ...pro, oldPrice: undefined, badge: undefined }),
  ].join("\n");
}

function faqSection(): string {
  return [
    "## Frequently asked questions",
    "",
    ...faqs.flatMap((faq) => [`### ${faq.q}`, "", faq.a, ""]),
  ].join("\n");
}

export function llmsTxt(
  release: CurrentRelease,
  posts: BlogPostMeta[],
): string {
  const blogLinks: PageLink[] = posts.map((post) => ({
    title: post.title,
    url: `${SITE}/blog/${post.slug}.md`,
    note: `${post.description} (published ${isoDay(post.date)})`,
  }));

  return [
    "# data-peek",
    "",
    `> ${SUMMARY}`,
    "",
    releaseLine(release),
    "",
    ...KEY_PAGES.flatMap(({ section, links }) => [
      `## ${section}`,
      "",
      linkList(links),
      "",
    ]),
    "## Blog",
    "",
    linkList(blogLinks),
    "",
    "## Optional",
    "",
    linkList(OPTIONAL),
    "",
  ].join("\n");
}

export function homeMarkdown(release: CurrentRelease): string {
  return [
    "# data-peek: a fast SQL client for developers",
    "",
    SUMMARY,
    "",
    releaseLine(release),
    "",
    `Download: ${SITE}/download`,
    `Documentation: ${DOCS}/docs`,
    "",
    pricingSection(),
    "",
    faqSection(),
  ].join("\n");
}

export function pricingMarkdown(): string {
  return ["# data-peek pricing", "", pricingSection(), "", faqSection()].join(
    "\n",
  );
}

export function blogPostMarkdown(post: BlogPost): string {
  const dates = post.updated
    ? `Published ${isoDay(post.date)}, updated ${isoDay(post.updated)}.`
    : `Published ${isoDay(post.date)}.`;
  return [
    `# ${post.title}`,
    "",
    `> ${post.description}`,
    "",
    `${dates} By ${post.author}. Canonical: ${SITE}/blog/${post.slug}`,
    "",
    post.content.trim(),
    "",
  ].join("\n");
}

export function markdownResponse(
  body: string,
  canonicalPath: string,
): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${SITE}${canonicalPath}>; rel="canonical"`,
      Vary: "Accept",
    },
  });
}
