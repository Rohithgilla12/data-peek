import { homeMarkdown, markdownResponse } from "@/lib/agent-markdown";
import { getCurrentRelease } from "@/lib/release";

export const revalidate = 86400;

export async function GET() {
  return markdownResponse(homeMarkdown(await getCurrentRelease()), "/");
}
