import { createFileRoute } from "@tanstack/react-router";
import { llmsFull, markdownResponse } from "@/lib/llms";

export const Route = createFileRoute("/llms-full.txt")({
  server: {
    handlers: {
      GET: async () => markdownResponse(await llmsFull()),
    },
  },
});
