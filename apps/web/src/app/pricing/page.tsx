import { Metadata } from "next";
import { Header } from "@/components/marketing/header";
import { Pricing } from "@/components/marketing/pricing";
import { Faq } from "@/components/marketing/faq";
import { Footer } from "@/components/marketing/footer";
import { generateMetadata as generateSeoMetadata } from "@/lib/seo";

const seoMetadata = generateSeoMetadata({
  title: "Pricing",
  description:
    "data-peek is free for personal use. Pro for commercial use is one $29 payment for a year of updates on 3 devices. Your version keeps working forever, and nothing renews automatically.",
  keywords: [
    "data-peek pricing",
    "data-peek license",
    "database client pricing",
    "SQL client license",
    "buy data-peek",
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
