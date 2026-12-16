import { blogPostMarkdown, markdownResponse } from "@/lib/agent-markdown";
import { getAllBlogSlugs, getBlogPost } from "@/lib/blog";

export const dynamicParams = false;

export function generateStaticParams() {
  return getAllBlogSlugs().map((slug) => ({ slug }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) {
    return new Response(
      "Post not found. See https://www.datapeek.dev/llms.txt\n",
      {
        status: 404,
        headers: { "Content-Type": "text/markdown; charset=utf-8" },
      },
    );
  }
  return markdownResponse(blogPostMarkdown(post), `/blog/${slug}`);
}
