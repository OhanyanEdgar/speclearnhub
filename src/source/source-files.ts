import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { sha256 } from "../learning/hash.js";
import { ScopedFiles } from "../learning/modes.js";
import type { LearningModule } from "../schema/course-spec-v2.js";
import { parsePassages, type Passage } from "./passages.js";

export const SOURCE_KINDS = ["article", "post", "course-module", "doc"] as const;

export const sourceMetaSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  url: z.string().optional(),
  file: z.string().optional(),
  author: z.string().optional(),
  kind: z.enum(SOURCE_KINDS).default("article"),
  published: z.string().optional(),
  ingested_at: z.string(),
  content_hash: z.string().regex(/^[a-f0-9]{64}$/),
});

export type SourceMeta = z.infer<typeof sourceMetaSchema>;

export const SOURCE_FILE = "source.md";
export const META_FILE = "meta.yaml";
export const ANNOTATIONS_FILE = "annotations.yaml";
export const EXAMPLES_FILE = "examples.md";
export const QUIZ_FILE = "quiz.yaml";
export const PROPOSED_FOLDER = "proposed";

export class SourceMissingError extends Error {
  constructor(readonly moduleId: string, readonly sourcePath: string) {
    super(
      `Module "${moduleId}" has no ingested source at .speclearn/${sourcePath}/. Run speclearn source add <url-or-file> --id ${sourcePath.replace(/^sources\//, "")} first.`,
    );
    this.name = "SourceMissingError";
  }
}

export function sourcesDirectory(projectRoot: string): string {
  return join(projectRoot, ".speclearn", "sources");
}

/** The one folder a Source-mode command may write to. */
export function sourceScope(projectRoot: string, sourcePath: string): ScopedFiles {
  return new ScopedFiles("source", join(projectRoot, ".speclearn", sourcePath));
}

export function sourceIdOf(module: Pick<LearningModule, "source">): string {
  return module.source.replace(/^sources\//, "");
}

export interface OpenedSource {
  id: string;
  files: ScopedFiles;
  meta: SourceMeta;
  text: string;
  /** SHA-256 of source.md as it is on disk now. */
  hash: string;
  /** False when source.md no longer matches the hash recorded at ingest. */
  intact: boolean;
  passages: Passage[];
}

export async function openSource(
  projectRoot: string,
  module: Pick<LearningModule, "id" | "source">,
): Promise<OpenedSource> {
  const files = sourceScope(projectRoot, module.source);
  const text = await files.read(SOURCE_FILE);
  const metaText = await files.read(META_FILE);
  if (text === undefined || metaText === undefined) {
    throw new SourceMissingError(module.id, module.source);
  }
  const meta = sourceMetaSchema.safeParse(parseYaml(metaText));
  if (!meta.success) {
    throw new Error(
      `Invalid ${META_FILE} in .speclearn/${module.source}/: ${meta.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}`,
    );
  }
  const hash = sha256(text);
  return {
    id: sourceIdOf(module),
    files,
    meta: meta.data,
    text,
    hash,
    intact: hash === meta.data.content_hash,
    passages: parsePassages(text),
  };
}
