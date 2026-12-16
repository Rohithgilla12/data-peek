import { llmsTxt } from "@/lib/agent-markdown";
import { getBlogPosts } from "@/lib/blog";
import { getCurrentRelease } from "@/lib/release";

export const revalidate = 86400;

export async function GET() {
  const body = llmsTxt(await getCurrentRelease(), getBlogPosts());
  return new Response(body, {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
}
