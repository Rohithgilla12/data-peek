import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Pricing } from "@/components/marketing/pricing";
import { homeMarkdown, llmsTxt, pricingMarkdown } from "../agent-markdown";
import { faqs } from "../faqs";
import { getSoftwareApplicationStructuredData } from "../seo";

// Wording that would tell someone they have to pay to use data-peek at work.
const PAID =
  /\$29|\$99|get pro|(needs?|requires?) an? (pro |commercial )?licen[cs]e/i;

const release = { version: "1.0.0" };

describe("data-peek is free for commercial use", () => {
  it("shows one free plan and nothing to buy on the pricing section", () => {
    const { container } = render(<Pricing />);
    expect(screen.getByText("Personal and commercial use")).toBeInTheDocument();
    expect(screen.getByText("$0")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Download — free" }),
    ).toHaveAttribute("href", "/download");
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).not.toMatch(PAID);
  });

  it.each([
    ["home markdown", homeMarkdown(release)],
    ["pricing markdown", pricingMarkdown()],
    ["llms.txt", llmsTxt(release, [])],
    ["FAQs", faqs.map((faq) => `${faq.q} ${faq.a}`).join("\n")],
  ])("does not ask for a paid license in the %s", (_name, text) => {
    expect(text).toContain("personal and commercial use");
    expect(text).not.toMatch(PAID);
  });

  it("offers the app at no cost in the structured data", () => {
    const data = getSoftwareApplicationStructuredData() as unknown as {
      offers: { price: string }[];
    };
    expect(data.offers.map((offer) => offer.price)).toEqual(["0"]);
  });
});
