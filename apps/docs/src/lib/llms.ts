import { llms, type InferPageType } from "fumadocs-core/source";
import { flattenTree, type Item, type Node } from "fumadocs-core/page-tree";
import { source } from "./source";
import { DOCS_CONFIG, markdownUrl } from "./seo";

type DocsPage = InferPageType<typeof source>;

const SUMMARY =
  "data-peek is a free (for personal and commercial use) desktop SQL client for PostgreSQL, MySQL, SQL Server, SQLite, and ClickHouse (beta), for macOS, Windows, and Linux.";

export function markdownResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    // Docs URLs serve HTML or Markdown depending on Accept.
    headers: { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept" },
  });
}

async function pageMarkdown(page: DocsPage): Promise<string> {
  return [
    `# ${page.data.title}`,
    page.data.description,
    `Source: ${DOCS_CONFIG.url}${page.url}`,
    (await page.data.getText("processed")).trim(),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function pageMarkdownResponse(slugs: string[]): Promise<Response> {
  const page = source.getPage(slugs);
  if (!page) {
    return markdownResponse(
      `# Not found\n\nNo documentation page exists at this path. The page index is at ${DOCS_CONFIG.url}/llms.txt\n`,
      404,
    );
  }
  return markdownResponse(await pageMarkdown(page));
}

function linkItemToMarkdown(item: Item): Item {
  return { ...item, url: markdownUrl(item.url) };
}

function linkTreeToMarkdown(node: Node): Node {
  switch (node.type) {
    case "page":
      return linkItemToMarkdown(node);
    case "folder":
      return {
        ...node,
        index: node.index && linkItemToMarkdown(node.index),
        children: node.children.map(linkTreeToMarkdown),
      };
    default:
      return node;
  }
}

// The sidebar groups pages as separator + folder pairs. llms.txt groups links
// under H2 sections, so each separator becomes a heading and each folder's
// pages are listed directly beneath it.
export function llmsIndex(): string {
  const index = llms(source);
  const sections = source.getPageTree().children.map((node) => {
    switch (node.type) {
      case "separator":
        return `\n## ${node.name}\n`;
      case "folder":
        return [...(node.index ? [node.index] : []), ...node.children]
          .map((child) => index.indexNode(linkTreeToMarkdown(child)))
          .join("\n");
      case "page":
        return index.indexNode(linkTreeToMarkdown(node));
    }
  });
  return [
    "# data-peek documentation",
    `> ${SUMMARY}`,
    `Every link below points at a page's Markdown. Any docs URL also returns Markdown when requested with \`Accept: text/markdown\` or with \`.md\` appended. All pages in one file: ${DOCS_CONFIG.url}/llms-full.txt`,
    "## Overview",
    `${sections.join("\n").trim()}\n`,
  ].join("\n\n");
}

export async function llmsFull(): Promise<string> {
  const sidebarOrder = flattenTree(source.getPageTree().children).map(
    (item) => item.url,
  );
  const rank = (page: DocsPage) => {
    const position = sidebarOrder.indexOf(page.url);
    return position === -1 ? sidebarOrder.length : position;
  };
  const pages = [...source.getPages()].sort((a, b) => rank(a) - rank(b));
  return (await Promise.all(pages.map(pageMarkdown))).join("\n\n---\n\n");
}
