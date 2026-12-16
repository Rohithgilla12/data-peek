import { createFileRoute } from "@tanstack/react-router";
import { llmsIndex, markdownResponse } from "@/lib/llms";

export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: () => markdownResponse(llmsIndex()),
    },
  },
});
