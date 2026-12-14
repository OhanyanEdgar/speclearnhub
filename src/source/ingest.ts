import { readFile, readdir, rm } from "node:fs/promises";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import { parse as parseYaml, stringify } from "yaml";
import { today } from "../learning/context.js";
import {
  appendModuleToCourse,
  createLearningCourseFile,
  LearningCourseError,
  listLearningCourses,
  type LoadedLearningCourse,
} from "../learning/course-file.js";
import { sha256 } from "../learning/hash.js";
import {
  putModuleState,
  readLearningStore,
  syncCourse,
  writeLearningStore,
} from "../learning/state.js";
import { SLUG_PATTERN } from "../schema/course-spec-v2.js";
import { htmlToMarkdown, humanize, readMarkdown, slugify, type ConvertedSource } from "./convert.js";
import { numberPassages } from "./passages.js";
import {
  META_FILE,
  SOURCE_FILE,
  SOURCE_KINDS,
  sourceMetaSchema,
  sourceScope,
  sourcesDirectory,
  type SourceMeta,
} from "./source-files.js";

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MIN_SOURCE_CHARACTERS = 200;
const FETCH_TIMEOUT_MS = 30_000;

export interface AddSourceOptions {
  courseId?: string | undefined;
  courseTitle?: string | undefined;
  id?: string | undefined;
  title?: string | undefined;
  author?: string | undefined;
  kind?: string | undefined;
  fetcher?: typeof fetch;
  now?: Date;
}

export interface AddSourceResult {
  sourceId: string;
  moduleId: string;
  courseId: string;
  courseCreated: boolean;
  moduleCreated: boolean;
  title: string;
  passages: number;
  readingCopy: string;
}

export class SourceCollisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceCollisionError";
  }
}

function isUrl(input: string): boolean {
  return /^https?:\/\//i.test(input);
}

async function fetchSource(url: string, fetcher: typeof fetch): Promise<ConvertedSource> {
  let response: Response;
  try {
    response = await fetcher(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        "user-agent": "speclearn",
        accept: "text/html,text/markdown,text/plain;q=0.9",
      },
    });
  } catch (error) {
    throw new Error(`Could not fetch ${url}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) {
    throw new Error(`Could not fetch ${url}: the server answered ${response.status}.`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_SOURCE_BYTES) {
    throw new Error(`The page at ${url} is larger than 10 MB and was not saved.`);
  }
  const text = new TextDecoder("utf-8").decode(bytes);
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("html") || (type === "" && /<html[\s>]/i.test(text))) {
    return htmlToMarkdown(text);
  }
  if (type.startsWith("text/") || type === "") {
    return readMarkdown(text);
  }
  throw new Error(
    `The address ${url} returned ${type}, which cannot be turned into Markdown. Save the text as a .md file and add that file instead.`,
  );
}

async function readSourceFile(projectRoot: string, input: string): Promise<ConvertedSource> {
  const path = isAbsolute(input) ? input : resolve(projectRoot, input);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch (error) {
    throw new Error(`Could not read ${input}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (bytes.byteLength > MAX_SOURCE_BYTES) {
    throw new Error(`The file ${input} is larger than 10 MB and was not saved.`);
  }
  const text = new TextDecoder("utf-8").decode(bytes);
  const extension = extname(path).toLowerCase();
  if (extension === ".html" || extension === ".htm") {
    return htmlToMarkdown(text);
  }
  if (extension === ".md" || extension === ".markdown" || extension === ".txt") {
    const converted = readMarkdown(text);
    return converted.title
      ? converted
      : { ...converted, title: humanize(slugify(basename(path, extension))) };
  }
  throw new Error(
    `Unsupported file type "${extension || basename(path)}". Use .md, .markdown, .txt, .html or .htm.`,
  );
}

async function existingSources(projectRoot: string): Promise<SourceMeta[]> {
  const root = sourcesDirectory(projectRoot);
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const sources: SourceMeta[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const parsed = sourceMetaSchema.safeParse(
        parseYaml(await readFile(join(root, entry.name, META_FILE), "utf8")),
      );
      if (parsed.success) sources.push(parsed.data);
    } catch {
      continue;
    }
  }
  return sources;
}

async function resolveCourse(
  projectRoot: string,
  courseId: string | undefined,
): Promise<LoadedLearningCourse | undefined> {
  const { courses } = await listLearningCourses(projectRoot);
  if (courseId !== undefined) {
    return courses.find((entry) => entry.course.id === courseId);
  }
  if (courses.length === 1) return courses[0];
  if (courses.length === 0) {
    throw new LearningCourseError(
      "No learning path exists yet. Name the one to create with --course <course-id>.",
      "selection",
    );
  }
  throw new LearningCourseError(
    `Several learning paths exist. Name one with --course: ${courses.map((entry) => entry.course.id).join(", ")}`,
    "selection",
  );
}

/**
 * Creates a Source: a private Markdown copy in numbered passages, its
 * metadata, and a module in the course. Checks for collisions before it
 * writes anything.
 */
export async function addSource(
  projectRoot: string,
  input: string,
  options: AddSourceOptions = {},
): Promise<AddSourceResult> {
  const store = await readLearningStore(projectRoot);
  const now = options.now ?? new Date();

  if (options.courseId !== undefined && !SLUG_PATTERN.test(options.courseId)) {
    throw new Error(`Invalid course ID "${options.courseId}". Use a kebab-case ID.`);
  }
  const kind = options.kind ?? "article";
  if (!(SOURCE_KINDS as readonly string[]).includes(kind)) {
    throw new Error(`Unsupported kind "${kind}". Choose one of: ${SOURCE_KINDS.join(", ")}.`);
  }

  const located = await resolveCourse(projectRoot, options.courseId);
  const converted = isUrl(input)
    ? await fetchSource(input, options.fetcher ?? fetch)
    : await readSourceFile(projectRoot, input);

  const title = options.title?.trim() || converted.title;
  if (!title) {
    throw new Error("The source has no title. Give one with --title.");
  }
  const sourceId = options.id ?? slugify(title);
  if (!SLUG_PATTERN.test(sourceId)) {
    throw new Error(
      `Could not make a source ID from the title "${title}". Give one with --id <kebab-case-id>.`,
    );
  }
  if (converted.markdown.length < MIN_SOURCE_CHARACTERS) {
    throw new Error(
      "Too little text was found in the source. Save the article as a .md file and add that file instead.",
    );
  }

  const numbered = numberPassages(converted.markdown);
  const contentHash = sha256(numbered.text);
  const sourcePath = `sources/${sourceId}`;
  const files = sourceScope(projectRoot, sourcePath);

  // Collision checks: fail before anything is written.
  if ((await files.exists(SOURCE_FILE)) || (await files.exists(META_FILE))) {
    throw new SourceCollisionError(
      `A source with the id "${sourceId}" already exists. Choose another id with --id.`,
    );
  }
  for (const other of await existingSources(projectRoot)) {
    if (other.content_hash === contentHash) {
      throw new SourceCollisionError(
        `This text was already ingested as "${other.id}". Nothing was added.`,
      );
    }
    if (isUrl(input) && other.url === input) {
      throw new SourceCollisionError(
        `This address was already ingested as "${other.id}". Nothing was added.`,
      );
    }
  }
  const linked = located?.course.modules.find((module) => module.source === sourcePath);
  if (!linked && located?.course.modules.some((module) => module.id === sourceId)) {
    throw new SourceCollisionError(
      `"${located.course.id}" already has a module "${sourceId}" with another source. Choose another id with --id.`,
    );
  }
  if (!located && options.courseId === undefined) {
    throw new LearningCourseError("Name a learning path with --course <course-id>.", "selection");
  }

  const author = options.author?.trim() || converted.author;
  const meta: SourceMeta = sourceMetaSchema.parse({
    id: sourceId,
    title,
    ...(isUrl(input) ? { url: input } : { file: basename(input) }),
    ...(author ? { author } : {}),
    kind,
    ...(converted.published ? { published: converted.published } : {}),
    ingested_at: today(now),
    content_hash: contentHash,
  });

  await files.write(SOURCE_FILE, numbered.text);
  await files.write(META_FILE, stringify(meta));

  try {
    const moduleEntry = { id: sourceId, title, source: sourcePath };
    const course = located
      ? linked
        ? located
        : await appendModuleToCourse(located.file, moduleEntry)
      : await createLearningCourseFile(
          projectRoot,
          {
            id: options.courseId!,
            title: options.courseTitle?.trim() || humanize(options.courseId!),
          },
          moduleEntry,
        );
    const moduleId = linked?.id ?? sourceId;

    const courseState = syncCourse(store, course.course);
    const current = courseState.modules.find((item) => item.id === moduleId)!;
    putModuleState(store, course.course, {
      ...current,
      step: current.step ?? "ingested",
      ingested_at: current.ingested_at ?? now.toISOString(),
    });
    await writeLearningStore(projectRoot, store);

    return {
      sourceId,
      moduleId,
      courseId: course.course.id,
      courseCreated: !located,
      moduleCreated: !linked,
      title,
      passages: numbered.count,
      readingCopy: files.path(SOURCE_FILE),
    };
  } catch (error) {
    await rm(files.root, { recursive: true, force: true });
    throw error;
  }
}
