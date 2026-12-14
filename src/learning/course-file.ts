import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isMap, isSeq, parse as parseYaml, parseDocument, stringify } from "yaml";
import {
  learningCourseSchema,
  type LearningCourse,
  type LearningModule,
} from "../schema/course-spec-v2.js";

export const LEARNING_SCHEMA_VERSION = "2.0";

export interface LoadedLearningCourse {
  course: LearningCourse;
  file: string;
  /** Markdown below the frontmatter of a .md course file. */
  guide?: string;
}

export interface LocatedModule extends LoadedLearningCourse {
  module: LearningModule;
}

export class LearningCourseError extends Error {
  constructor(
    message: string,
    readonly kind: "file" | "format" | "validation" | "selection",
    readonly issues: string[] = [],
  ) {
    super(message);
    this.name = "LearningCourseError";
  }
}

export function specsDirectory(projectRoot: string): string {
  return join(projectRoot, ".speclearn", "specs");
}

const FRONTMATTER = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

function isMarkdown(file: string): boolean {
  return /\.md$/i.test(file);
}

function isYaml(file: string): boolean {
  return /\.ya?ml$/i.test(file);
}

function splitCourseText(file: string, text: string): { data: string; guide?: string } {
  if (isYaml(file)) {
    return { data: text };
  }
  if (isMarkdown(file)) {
    const match = FRONTMATTER.exec(text);
    if (!match) {
      throw new LearningCourseError(
        `No YAML frontmatter found in ${file}`,
        "format",
      );
    }
    return { data: match[1] ?? "", guide: (match[2] ?? "").trim() };
  }
  throw new LearningCourseError(
    "Unsupported course file type. Use .course.md or .course.yaml",
    "format",
  );
}

async function readCourseText(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    throw new LearningCourseError(
      `Unable to read course file: ${error instanceof Error ? error.message : String(error)}`,
      "file",
    );
  }
}

/** The schema_version a course file declares, without validating the rest. */
export async function peekSchemaVersion(file: string): Promise<string | undefined> {
  try {
    const { data } = splitCourseText(file, await readFile(file, "utf8"));
    const parsed: unknown = parseYaml(data);
    if (parsed !== null && typeof parsed === "object" && "schema_version" in parsed) {
      const version = (parsed as { schema_version: unknown }).schema_version;
      return typeof version === "string" || typeof version === "number"
        ? String(version)
        : undefined;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function parseLearningCourse(data: unknown): LearningCourse {
  const parsed = learningCourseSchema.safeParse(data);
  if (!parsed.success) {
    throw new LearningCourseError(
      "The course document failed COURSE-SPEC 2.0 validation",
      "validation",
      parsed.error.issues.map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "course";
        return `${path}: ${issue.message}`;
      }),
    );
  }
  return parsed.data;
}

export async function loadLearningCourse(file: string): Promise<LoadedLearningCourse> {
  const { data, guide } = splitCourseText(file, await readCourseText(file));
  let parsed: unknown;
  try {
    parsed = parseYaml(data);
  } catch (error) {
    throw new LearningCourseError(
      `The course document is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
      "format",
    );
  }
  const course = parseLearningCourse(parsed);
  return { course, file, ...(guide !== undefined ? { guide } : {}) };
}

async function walk(directory: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const files: string[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (entry.name.startsWith(".")) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(path)));
    } else if (entry.isFile() && (isMarkdown(entry.name) || isYaml(entry.name))) {
      files.push(path);
    }
  }
  return files;
}

/** Course files under .speclearn/specs/ that declare schema version 2.0. */
export async function discoverLearningCourseFiles(projectRoot: string): Promise<string[]> {
  const files: string[] = [];
  for (const file of await walk(specsDirectory(projectRoot))) {
    if ((await peekSchemaVersion(file)) === LEARNING_SCHEMA_VERSION) {
      files.push(file);
    }
  }
  return files;
}

export interface CourseListing {
  courses: LoadedLearningCourse[];
  problems: Array<{ file: string; message: string }>;
}

export async function listLearningCourses(projectRoot: string): Promise<CourseListing> {
  const listing: CourseListing = { courses: [], problems: [] };
  for (const file of await discoverLearningCourseFiles(projectRoot)) {
    try {
      listing.courses.push(await loadLearningCourse(file));
    } catch (error) {
      const issues = error instanceof LearningCourseError ? error.issues : [];
      listing.problems.push({
        file,
        message: [error instanceof Error ? error.message : String(error), ...issues].join("; "),
      });
    }
  }
  return listing;
}

export async function findLearningCourse(
  projectRoot: string,
  courseId?: string,
): Promise<LoadedLearningCourse> {
  const { courses, problems } = await listLearningCourses(projectRoot);
  if (courseId !== undefined) {
    const match = courses.find((entry) => entry.course.id === courseId);
    if (match) return match;
    const broken = problems.map((problem) => `${problem.file}: ${problem.message}`);
    throw new LearningCourseError(
      `No learning path with id "${courseId}" under .speclearn/specs/.`,
      "selection",
      broken,
    );
  }
  if (courses.length === 1) return courses[0]!;
  if (courses.length === 0) {
    throw new LearningCourseError(
      "No learning path found under .speclearn/specs/. Create one with /slx:propose or speclearn source add <url-or-file> --course <id>.",
      "selection",
      problems.map((problem) => `${problem.file}: ${problem.message}`),
    );
  }
  throw new LearningCourseError(
    `Several learning paths exist. Name one with --course: ${courses.map((entry) => entry.course.id).join(", ")}`,
    "selection",
  );
}

export async function findLearningModule(
  projectRoot: string,
  moduleId: string,
  courseId?: string,
): Promise<LocatedModule> {
  if (courseId !== undefined) {
    const located = await findLearningCourse(projectRoot, courseId);
    const module = located.course.modules.find((item) => item.id === moduleId);
    if (!module) {
      throw new LearningCourseError(
        `Module "${moduleId}" was not found in "${courseId}". Modules: ${located.course.modules.map((item) => item.id).join(", ")}`,
        "selection",
      );
    }
    return { ...located, module };
  }

  const { courses } = await listLearningCourses(projectRoot);
  const matches = courses.flatMap((located) =>
    located.course.modules
      .filter((item) => item.id === moduleId)
      .map((module) => ({ ...located, module })),
  );
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) {
    const known = courses.flatMap((located) => located.course.modules.map((item) => item.id));
    throw new LearningCourseError(
      `Module "${moduleId}" was not found in any learning path.${known.length > 0 ? ` Modules: ${known.join(", ")}` : ""}`,
      "selection",
    );
  }
  throw new LearningCourseError(
    `Module "${moduleId}" exists in several learning paths. Name one with --course: ${matches.map((match) => match.course.id).join(", ")}`,
    "selection",
  );
}

async function writeAtomically(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${randomUUID()}`;
  await writeFile(temporary, content, "utf8");
  await rename(temporary, file);
}

export interface NewModule {
  id: string;
  title: string;
  source: string;
  prerequisites?: string[];
  pass_score?: number;
  min_questions?: number;
}

function moduleEntry(module: NewModule): Record<string, unknown> {
  return {
    id: module.id,
    title: module.title,
    prerequisites: module.prerequisites ?? [],
    source: module.source,
    verification: {
      pass_score: module.pass_score ?? 0.8,
      min_questions: module.min_questions ?? 8,
    },
  };
}

/** Creates `.speclearn/specs/<id>.course.md` with one module. */
export async function createLearningCourseFile(
  projectRoot: string,
  course: { id: string; title: string },
  module: NewModule,
): Promise<LoadedLearningCourse> {
  const data = {
    schema_version: LEARNING_SCHEMA_VERSION,
    id: course.id,
    title: course.title,
    hub: "hub",
    modules: [moduleEntry(module)],
  };
  const validated = parseLearningCourse(data);
  const file = resolve(specsDirectory(projectRoot), `${course.id}.course.md`);
  const body = `# ${course.title}\n\nA learning path. Each module is one source.\n`;
  await writeAtomically(file, `---\n${stringify(data)}---\n\n${body}`);
  return { course: validated, file, guide: body.trim() };
}

/** Appends a module to an existing course file and keeps the rest of the file as it is. */
export async function appendModuleToCourse(
  file: string,
  module: NewModule,
): Promise<LoadedLearningCourse> {
  const text = await readCourseText(file);
  const { data, guide } = splitCourseText(file, text);
  const document = parseDocument(data);
  if (document.errors.length > 0 || !isMap(document.contents)) {
    throw new LearningCourseError(`The course document ${file} is not valid YAML`, "format");
  }
  const modules = document.get("modules");
  if (!isSeq(modules)) {
    throw new LearningCourseError(`The course document ${file} has no modules list`, "format");
  }
  modules.add(document.createNode(moduleEntry(module)));

  const updatedData = document.toString();
  const course = parseLearningCourse(parseYaml(updatedData));
  const updatedText = isYaml(file)
    ? updatedData
    : `---\n${updatedData.endsWith("\n") ? updatedData : `${updatedData}\n`}---\n${guide ? `\n${guide}\n` : ""}`;
  await writeAtomically(file, updatedText);
  return { course, file, ...(guide !== undefined ? { guide } : {}) };
}
