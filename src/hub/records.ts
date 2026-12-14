import { Document, isScalar, isSeq, parse as parseYaml, visit } from "yaml";
import { z } from "zod";
import { SLUG_PATTERN } from "../schema/course-spec-v2.js";

const slug = z.string().trim().regex(SLUG_PATTERN, "Must be a kebab-case slug");
const passageId = z.string().regex(/^p\d+$/, "passage_id must look like p4");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the form YYYY-MM-DD");

export const RECORD_TYPES = ["takeaway", "term", "fact", "author", "source"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export const RECORD_FOLDERS: Record<RecordType, string> = {
  takeaway: "takeaways",
  term: "terms",
  fact: "facts",
  author: "authors",
  source: "sources",
};

export const RECORD_LABELS: Record<RecordType, string> = {
  takeaway: "Takeaway",
  term: "Term",
  fact: "Fact",
  author: "Author",
  source: "Source",
};

/** Fields every record carries. `accepted_at` and `status` are set by the CLI on accept. */
const header = {
  id: slug,
  subject: slug,
  topics: z.array(slug).min(1, "A record needs at least one topic"),
  title: z.string().trim().min(1).optional(),
  accepted_at: date.optional(),
  status: z.enum(["active", "superseded"]).optional(),
};

const links = {
  related: z.array(slug).default([]),
  conflicts_with: z.array(slug).default([]),
  supersedes: z.array(slug).default([]),
};

export const takeawaySchema = z
  .object({
    ...header,
    type: z.literal("takeaway"),
    source: slug,
    author: slug.optional(),
    url: z.string().trim().min(1).optional(),
    passage_id: passageId,
    passage: z.string().trim().min(1),
    ...links,
  })
  .strict();

export const termSchema = z
  .object({
    ...header,
    type: z.literal("term"),
    source: slug,
    passage_id: passageId,
    passage: z.string().trim().min(1),
    ...links,
  })
  .strict();

export const factPassageSchema = z
  .object({ source: slug, passage_id: passageId, passage: z.string().trim().min(1) })
  .strict();

export const factSchema = z
  .object({
    ...header,
    type: z.literal("fact"),
    sources: z.array(slug).min(1),
    passages: z.array(factPassageSchema).min(1),
    support: z.enum(["single-source", "corroborated"]).optional(),
    ...links,
  })
  .strict();

export const authorSchema = z
  .object({ ...header, type: z.literal("author"), sources: z.array(slug).min(1) })
  .strict();

export const sourceCardSchema = z
  .object({
    ...header,
    type: z.literal("source"),
    url: z.string().trim().min(1).optional(),
    author: slug.optional(),
    kind: z.enum(["article", "post", "course-module", "doc"]).default("article"),
    published: z.string().trim().min(1).optional(),
  })
  .strict();

export const recordSchema = z.discriminatedUnion("type", [
  takeawaySchema,
  termSchema,
  factSchema,
  authorSchema,
  sourceCardSchema,
]);

export type RecordData = z.infer<typeof recordSchema>;

export interface HubRecord {
  data: RecordData;
  body: string;
}

export class RecordError extends Error {
  constructor(
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
    this.name = "RecordError";
  }
}

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

/**
 * Reads a record file. A record with no subject, topic or passage does not
 * parse, and the problems say which field is missing.
 */
export function parseRecord(text: string, label: string): HubRecord {
  const match = FRONTMATTER.exec(text);
  if (!match) {
    throw new RecordError(`${label} has no YAML frontmatter`);
  }
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch (error) {
    throw new RecordError(
      `${label} has invalid YAML: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const type = (data as { type?: unknown } | null)?.type;
  if (typeof type !== "string" || !(RECORD_TYPES as readonly string[]).includes(type)) {
    throw new RecordError(`${label} is not a record`, [
      `type: must be one of ${RECORD_TYPES.join(", ")}`,
    ]);
  }
  const parsed = recordSchema.safeParse(data);
  if (!parsed.success) {
    throw new RecordError(
      `${label} is not a valid ${type} record`,
      parsed.error.issues.map(
        (issue) => `${issue.path.length > 0 ? issue.path.join(".") : "record"}: ${issue.message}`,
      ),
    );
  }
  const body = (match[2] ?? "").trim();
  const problems: string[] = [];
  if (body === "") {
    problems.push("body: the record has no text");
  } else if (parsed.data.type === "takeaway" && !/^when to apply:\s*\S/im.test(body)) {
    problems.push('body: a takeaway needs a line that starts with "When to apply:"');
  }
  if (problems.length > 0) {
    throw new RecordError(`${label} is not a valid ${type} record`, problems);
  }
  return { data: parsed.data, body };
}

const KEY_ORDER = [
  "id",
  "type",
  "title",
  "subject",
  "topics",
  "source",
  "sources",
  "author",
  "url",
  "kind",
  "published",
  "passage_id",
  "passage",
  "passages",
  "support",
  "accepted_at",
  "status",
  "related",
  "conflicts_with",
  "supersedes",
];

export function serializeRecord(record: HubRecord): string {
  const entries = Object.entries(record.data).filter(
    ([key, value]) =>
      value !== undefined && !(key === "supersedes" && Array.isArray(value) && value.length === 0),
  );
  const ordered = Object.fromEntries(
    entries.sort(([left], [right]) => KEY_ORDER.indexOf(left) - KEY_ORDER.indexOf(right)),
  );
  const document = new Document(ordered);
  visit(document, {
    Seq(_key, node) {
      if (isSeq(node) && node.items.every((item) => isScalar(item))) {
        node.flow = true;
      }
    },
  });
  return `---\n${document.toString({ lineWidth: 0, flowCollectionPadding: false })}---\n${record.body.trim()}\n`;
}

/** The name a record is shown under in the index and on the map. */
export function displayTitle(record: HubRecord): string {
  if (record.data.title) return record.data.title;
  if (record.data.type === "author" || record.data.type === "source") {
    const first = record.body
      .split("\n")
      .map((line) => line.replace(/^#+\s*/, "").replace(/[*_`]/g, "").trim())
      .find((line) => line.length > 0);
    if (first) return first;
  }
  const words = record.data.id.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Source ids a record is tied to. */
export function recordSources(data: RecordData): string[] {
  switch (data.type) {
    case "takeaway":
    case "term":
      return [data.source];
    case "fact":
    case "author":
      return data.sources;
    case "source":
      return [data.id];
  }
}
