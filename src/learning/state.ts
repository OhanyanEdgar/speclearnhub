import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { LearningCourse } from "../schema/course-spec-v2.js";
import { canonicalJson, sha256 } from "./hash.js";

export const STATE_VERSION = "2.0";

export const stepSchema = z.enum(["ingested", "read", "tested", "learned"]);
export const statusSchema = z.enum([
  "locked",
  "available",
  "in_progress",
  "completed",
  "skipped",
  "invalidated",
]);

export const attemptSchema = z.object({
  number: z.number().int().positive(),
  kind: z.enum(["pretest", "test"]),
  at: z.string(),
  quiz_hash: z.string(),
  exact_total: z.number().int().nonnegative(),
  exact_correct: z.number().int().nonnegative(),
  score: z.number(),
  passed: z.boolean(),
  answers: z.record(z.object({ given: z.unknown(), correct: z.boolean() })),
  open: z.record(
    z.object({
      answer: z.string().optional(),
      met: z.array(z.number().int().nonnegative()),
      points: z.number().int().nonnegative(),
    }),
  ),
  signature: z.string(),
});

export const quizLockSchema = z.object({
  hash: z.string(),
  source_hash: z.string(),
  locked_at: z.string(),
  pretest: z.boolean(),
  retired: z
    .array(
      z.object({
        question_id: z.string(),
        reason: z.string(),
        retired_at: z.string(),
        previous_hash: z.string(),
      }),
    )
    .default([]),
});

export const recordRefSchema = z.object({
  type: z.string(),
  id: z.string(),
  at: z.string(),
});

export const moduleStateSchema = z.object({
  id: z.string().min(1),
  status: statusSchema,
  step: stepSchema.optional(),
  ingested_at: z.string().optional(),
  started_at: z.string().optional(),
  read_confirmed_at: z.string().optional(),
  quiz: quizLockSchema.optional(),
  attempts: z.array(attemptSchema).default([]),
  passed_at: z.string().optional(),
  accepted: z.array(recordRefSchema).default([]),
  rejected: z.array(recordRefSchema).default([]),
  learned_at: z.string().optional(),
  skipped_at: z.string().optional(),
  skip_reason: z.string().optional(),
  invalid_reason: z.string().optional(),
  state_updated_at: z.string().optional(),
  state_checksum: z.string().optional(),
});

export const courseStateSchema = z.object({
  intro_shown: z.boolean().default(false),
  modules: z.array(moduleStateSchema).default([]),
});

export const learningStoreSchema = z.object({
  schema_version: z.literal(STATE_VERSION),
  started_course_ids: z.array(z.string()).default([]),
  courses: z.record(courseStateSchema).default({}),
});

export type Step = z.infer<typeof stepSchema>;
export type ModuleStatus = z.infer<typeof statusSchema>;
export type Attempt = z.infer<typeof attemptSchema>;
export type QuizLock = z.infer<typeof quizLockSchema>;
export type ModuleState = z.infer<typeof moduleStateSchema>;
export type CourseState = z.infer<typeof courseStateSchema>;
export type LearningStore = z.infer<typeof learningStoreSchema>;

export type RepositoryKind = "empty" | "code" | "learning";

export class RepositoryKindError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryKindError";
  }
}

export function statePath(projectRoot: string): string {
  return join(projectRoot, ".speclearn", "state", "progress.json");
}

async function readRawState(projectRoot: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(statePath(projectRoot), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(
      `Invalid .speclearn/state/progress.json: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function kindOf(raw: unknown): RepositoryKind {
  if (raw === undefined || raw === null || typeof raw !== "object") return "empty";
  const data = raw as Record<string, unknown>;
  if (data.schema_version === STATE_VERSION) return "learning";
  const courses = data.courses;
  const hasCourses =
    courses !== null && typeof courses === "object" && Object.keys(courses).length > 0;
  const hasLegacyCourse = typeof data.active_course_id === "string";
  return hasCourses || hasLegacyCourse ? "code" : "empty";
}

/**
 * A repository holds code courses or learning paths, never both: the two
 * state formats cannot share one file.
 */
export async function detectRepositoryKind(projectRoot: string): Promise<RepositoryKind> {
  return kindOf(await readRawState(projectRoot));
}

function checksumOf(courseId: string, module: ModuleState): string {
  const { state_checksum: _ignored, ...content } = module;
  void _ignored;
  return sha256(canonicalJson({ course_id: courseId, ...content }));
}

function hasValidChecksum(courseId: string, module: ModuleState): boolean {
  return (
    module.state_updated_at !== undefined &&
    module.state_checksum !== undefined &&
    module.state_checksum === checksumOf(courseId, module)
  );
}

export function emptyStore(): LearningStore {
  return { schema_version: STATE_VERSION, started_course_ids: [], courses: {} };
}

export async function readLearningStore(projectRoot: string): Promise<LearningStore> {
  const raw = await readRawState(projectRoot);
  const kind = kindOf(raw);
  if (kind === "empty") return emptyStore();
  if (kind === "code") {
    throw new RepositoryKindError(
      "This repository holds code-course progress. Source-based learning needs its own repository: run speclearn init --learning in a new folder.",
    );
  }
  const parsed = learningStoreSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid .speclearn/state/progress.json: ${parsed.error.message}`);
  }
  const store = parsed.data;
  for (const [courseId, course] of Object.entries(store.courses)) {
    course.modules = course.modules.map((module) =>
      hasValidChecksum(courseId, module)
        ? module
        : {
            ...module,
            status: "invalidated" as const,
            invalid_reason: "The recorded state was changed outside the CLI.",
          },
    );
  }
  return store;
}

export async function writeLearningStore(
  projectRoot: string,
  store: LearningStore,
): Promise<void> {
  if ((await detectRepositoryKind(projectRoot)) === "code") {
    throw new RepositoryKindError(
      "This repository holds code-course progress. Refusing to overwrite it with learning state.",
    );
  }
  const now = new Date().toISOString();
  const signed: LearningStore = {
    schema_version: STATE_VERSION,
    started_course_ids: store.started_course_ids,
    courses: Object.fromEntries(
      Object.entries(store.courses).map(([courseId, course]) => [
        courseId,
        {
          intro_shown: course.intro_shown,
          modules: course.modules.map((module) => {
            if (hasValidChecksum(courseId, module)) return module;
            const stamped = { ...module, state_updated_at: now };
            return { ...stamped, state_checksum: checksumOf(courseId, stamped) };
          }),
        },
      ]),
    ),
  };
  const validated = learningStoreSchema.parse(signed);
  const target = statePath(projectRoot);
  await mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${randomUUID()}`;
  await writeFile(temporary, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  await rename(temporary, target);
}

/** The status a module has when nothing blocks it, derived from what is recorded. */
export function settledStatus(module: ModuleState): ModuleStatus {
  if (module.status === "skipped" || module.status === "invalidated") return module.status;
  if (module.step === "learned") return "completed";
  return module.started_at !== undefined ? "in_progress" : "available";
}

function prerequisitesMet(
  course: LearningCourse,
  modules: ModuleState[],
  moduleId: string,
): boolean {
  const declared = course.modules.find((item) => item.id === moduleId);
  return (declared?.prerequisites ?? []).every((prerequisite) => {
    const state = modules.find((item) => item.id === prerequisite);
    return state?.status === "completed" || state?.status === "skipped";
  });
}

/** Locks modules whose prerequisites are open and unlocks those whose prerequisites are done. */
export function reconcile(course: LearningCourse, modules: ModuleState[]): ModuleState[] {
  const reconciled = [...modules];
  let changed = true;
  while (changed) {
    changed = false;
    for (const [index, module] of reconciled.entries()) {
      const met = prerequisitesMet(course, reconciled, module.id);
      let next = module.status;
      if (!met && (module.status === "available" || module.status === "in_progress")) {
        next = "locked";
      } else if (met && module.status === "locked") {
        next = settledStatus({ ...module, status: "available" });
      }
      if (next !== module.status) {
        reconciled[index] = { ...module, status: next };
        changed = true;
      }
    }
  }
  return reconciled;
}

/** Makes the stored course follow the COURSE-SPEC: one entry per module, in its order. */
export function syncCourse(store: LearningStore, course: LearningCourse): CourseState {
  const existing = store.courses[course.id] ?? { intro_shown: false, modules: [] };
  const modules = course.modules.map(
    (module) =>
      existing.modules.find((item) => item.id === module.id) ??
      moduleStateSchema.parse({ id: module.id, status: "available" }),
  );
  const synced: CourseState = {
    intro_shown: existing.intro_shown,
    modules: reconcile(course, modules),
  };
  store.courses[course.id] = synced;
  return synced;
}

export function getModuleState(courseState: CourseState, moduleId: string): ModuleState {
  const module = courseState.modules.find((item) => item.id === moduleId);
  if (!module) {
    throw new Error(`Module "${moduleId}" has no recorded state.`);
  }
  return module;
}

/** Replaces one module's state and re-evaluates what it unlocks. */
export function putModuleState(
  store: LearningStore,
  course: LearningCourse,
  updated: ModuleState,
): CourseState {
  const courseState = syncCourse(store, course);
  const next: CourseState = {
    intro_shown: courseState.intro_shown,
    modules: reconcile(
      course,
      courseState.modules.map((item) => (item.id === updated.id ? updated : item)),
    ),
  };
  store.courses[course.id] = next;
  return next;
}
