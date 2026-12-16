import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from "@tanstack/react-start";
import { isMarkdownPreferred } from "fumadocs-core/negotiation";
import { pageMarkdownResponse } from "@/lib/llms";

const DOCS_PATH = /^\/docs(?:\/(.+?))?(\.mdx?)?\/?$/;

const markdownMiddleware = createMiddleware().server(
  ({ request, pathname, next }) => {
    const match = DOCS_PATH.exec(pathname);
    if (!match) return next();
    const [, splat, extension] = match;
    if (!extension && !isMarkdownPreferred(request)) return next();
    return pageMarkdownResponse(splat ? splat.split("/") : []);
  },
);

export const startInstance = createStart(() => ({
  requestMiddleware: [
    // A start instance replaces Start's default request middleware, which
    // includes this CSRF guard for server functions.
    createCsrfMiddleware({
      filter: (ctx) => ctx.handlerType === "serverFn",
    }),
    markdownMiddleware,
  ],
}));
