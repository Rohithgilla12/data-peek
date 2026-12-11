import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "pub-84538e6ab6f94b80b94b8aa308ad1270.r2.dev",
      },
    ],
    formats: ["image/avif", "image/webp"],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
  },
  compress: true,
  poweredByHeader: false,
  reactStrictMode: true,
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  // Agents that ask for markdown get the /md route for the same page, and every
  // page with a markdown twin also answers at <path>.md.
  async rewrites() {
    const wantsMarkdown = [
      { type: "header" as const, key: "accept", value: ".*text/markdown.*" },
    ];
    return {
      // The first match wins, so the .md aliases must come before /blog/:slug,
      // which would otherwise capture "post.md" as the slug.
      beforeFiles: [
        { source: "/index.md", destination: "/md" },
        { source: "/pricing.md", destination: "/md/pricing" },
        { source: "/blog/:slug.md", destination: "/md/blog/:slug" },
        { source: "/", has: wantsMarkdown, destination: "/md" },
        { source: "/pricing", has: wantsMarkdown, destination: "/md/pricing" },
        {
          source: "/blog/:slug",
          has: wantsMarkdown,
          destination: "/md/blog/:slug",
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return ["/", "/pricing", "/blog/:slug"].map((source) => ({
      source,
      headers: [{ key: "Vary", value: "Accept" }],
    }));
  },
  // Redirect non-www to www for SEO consistency
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [
          {
            type: "host",
            value: "datapeek.dev",
          },
        ],
        destination: "https://www.datapeek.dev/:path*",
        permanent: true,
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: "rohith-gilla",
  project: "data-peek-app",
  silent: !process.env.CI,
  widenClientFileUpload: true,
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
    automaticVercelMonitors: true,
  },
});
