import { Metadata } from "next";
import { Header } from "@/components/marketing/header";
import { Pricing } from "@/components/marketing/pricing";
import { Faq } from "@/components/marketing/faq";
import { Footer } from "@/components/marketing/footer";
import { generateMetadata as generateSeoMetadata } from "@/lib/seo";

const seoMetadata = generateSeoMetadata({
  title: "Pricing",
  description:
    "data-peek is free for personal and commercial use, with every feature included and no license key. Sponsorship is optional.",
  keywords: [
    "data-peek pricing",
    "free SQL client",
    "free database client",
    "free SQL client for commercial use",
  ],
  path: "/pricing",
});

export const metadata: Metadata = {
  ...seoMetadata,
  alternates: {
    ...seoMetadata.alternates,
    types: { "text/markdown": "/pricing.md" },
  },
};

export default function PricingPage() {
  return (
    <div className="neat min-h-screen">
      <Header />
      <main>
        <Pricing />
        <Faq />
      </main>
      <Footer />
    </div>
  );
}
