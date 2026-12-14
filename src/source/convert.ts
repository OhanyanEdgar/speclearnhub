import { Readability } from "@mozilla/readability";
import { gfm } from "@joplin/turndown-plugin-gfm";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import { parse as parseYaml } from "yaml";

export interface ConvertedSource {
  markdown: string;
  title?: string;
  author?: string;
  published?: string;
}

function clean(value: string | null | undefined): string | undefined {
  const text = value?.replace(/\s+/g, " ").trim();
  return text ? text : undefined;
}

function tidy(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/^(\s*(?:[-*+]|\d{1,9}[.)]))[ \t]{2,}/gm, "$1 ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Page furniture that is not part of the article: edit links, footnote marks, print-hidden notes. */
const FURNITURE_CLASSES = ["mw-editsection", "reference", "noprint", "sr-only", "visually-hidden"];

function isFurniture(node: { getAttribute?: (name: string) => string | null }): boolean {
  const classes = (node.getAttribute?.("class") ?? "").split(/\s+/);
  return FURNITURE_CLASSES.some((name) => classes.includes(name));
}

function withTitle(markdown: string, title: string | undefined): string {
  if (!title || /^\s{0,3}#\s/.test(markdown)) return markdown;
  return `# ${title}\n\n${markdown}`;
}

/** Extracts the article from a web page and renders it as Markdown. No network, no LLM. */
export function htmlToMarkdown(html: string): ConvertedSource {
  const { document } = parseHTML(html);
  const pageTitle = clean(document.querySelector("title")?.textContent);
  const article = new Readability(document, { keepClasses: true }).parse();
  const content = article?.content ?? document.querySelector("body")?.innerHTML ?? html;

  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    hr: "---",
  });
  turndown.use(gfm);
  turndown.remove(["script", "style", "noscript", "iframe", "form", "button"]);
  turndown.remove((node) => isFurniture(node));
  turndown.addRule("plainLink", {
    filter: (node) => node.nodeName === "A" && Boolean(node.getAttribute("href")),
    replacement: (content, node) => {
      const href = (node as { getAttribute(name: string): string | null }).getAttribute("href") ?? "";
      if (!content.trim()) return "";
      return href.startsWith("#") ? content : `[${content}](${href.replace(/([()\s])/g, encodeURIComponent)})`;
    },
  });

  const title = clean(article?.title) ?? pageTitle;
  const author = clean(article?.byline);
  const published = clean(article?.publishedTime);
  return {
    markdown: withTitle(tidy(turndown.turndown(content)), title),
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ...(published ? { published } : {}),
  };
}

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Reads title, author and date from a Markdown or plain-text source and drops its frontmatter. */
export function readMarkdown(text: string): ConvertedSource {
  let body = text;
  let details: Record<string, unknown> = {};
  const match = FRONTMATTER.exec(text);
  if (match) {
    try {
      const parsed: unknown = parseYaml(match[1] ?? "");
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        details = parsed as Record<string, unknown>;
        body = text.slice(match[0].length);
      }
    } catch {
      // Not frontmatter after all; keep the text as it is.
    }
  }
  const heading = /^\s{0,3}#\s+(.+?)\s*#*\s*$/m.exec(body);
  const pick = (key: string): string | undefined =>
    typeof details[key] === "string" || typeof details[key] === "number"
      ? clean(String(details[key]))
      : undefined;
  const title = pick("title") ?? clean(heading?.[1]);
  const author = pick("author");
  const published = pick("published") ?? pick("date");
  return {
    markdown: tidy(body),
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ...(published ? { published } : {}),
  };
}

export function slugify(text: string, limit = 60): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= limit) return slug;
  const cut = slug.slice(0, limit);
  const boundary = cut.lastIndexOf("-");
  return (boundary > 20 ? cut.slice(0, boundary) : cut).replace(/-+$/g, "");
}

export function humanize(slug: string): string {
  const words = slug.replace(/-/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
