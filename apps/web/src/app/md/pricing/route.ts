import { markdownResponse, pricingMarkdown } from "@/lib/agent-markdown";

export const dynamic = "force-static";

export function GET() {
  return markdownResponse(pricingMarkdown(), "/pricing");
}
