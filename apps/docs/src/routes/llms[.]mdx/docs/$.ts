import { createFileRoute } from "@tanstack/react-router";
import { pageMarkdownResponse } from "@/lib/llms";

export const Route = createFileRoute("/llms.mdx/docs/$")({
  server: {
    handlers: {
      GET: ({ params }) =>
        pageMarkdownResponse(params._splat ? params._splat.split("/") : []),
    },
  },
});
