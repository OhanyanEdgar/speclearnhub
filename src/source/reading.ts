import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml, stringify } from "yaml";
import { z } from "zod";
import { loadModuleContext, saveModuleState } from "../learning/context.js";
import type { ModuleStatus, Step } from "../learning/state.js";
import { checkIntegrity, clearInvalidation } from "./integrity.js";
import { checkQuote } from "./passages.js";
import { ANNOTATIONS_FILE, SOURCE_FILE } from "./source-files.js";

export interface StartModuleResult {
  courseId: string;
  moduleId: string;
  title: string;
  readingCopy: string;
  passages: number;
  status: ModuleStatus;
  step: Step | undefined;
  showCourseIntro: boolean;
  quizLocked: boolean;
  pretestTaken: boolean;
}

async function introPreference(projectRoot: string): Promise<string> {
  try {
    const parsed: unknown = JSON.parse(
      await readFile(join(projectRoot, ".speclearn", "config.json"), "utf8"),
    );
    if (parsed !== null && typeof parsed === "object" && "course_intro" in parsed) {
      const value = (parsed as { course_intro: unknown }).course_intro;
      if (value === "new-course" || value === "first-time" || value === "never") return value;
    }
  } catch {
    // No readable preference: use the default.
  }
  return "new-course";
}

function blockedBy(context: Awaited<ReturnType<typeof loadModuleContext>>): string[] {
  return context.module.prerequisites.filter((prerequisite) => {
    const state = context.courseState.modules.find((item) => item.id === prerequisite);
    return state?.status !== "completed" && state?.status !== "skipped";
  });
}

/** Opens a module for reading: marks it in progress and returns the reading copy. */
export async function startModule(
  projectRoot: string,
  moduleId: string,
  options: { courseId?: string | undefined; intro?: boolean | undefined } = {},
): Promise<StartModuleResult> {
  const loaded = await loadModuleContext(projectRoot, moduleId, options.courseId);
  const open = blockedBy(loaded);
  if (open.length > 0) {
    throw new Error(
      `Module "${moduleId}" is locked. Finish or skip first: ${open.join(", ")}.`,
    );
  }
  const { context, source, problems } = await checkIntegrity(loaded);
  if (problems.length > 0 && context.state.status === "invalidated") {
    throw new Error(`Module "${moduleId}" is invalidated: ${context.state.invalid_reason}`);
  }

  const preference = await introPreference(projectRoot);
  const courseState = context.store.courses[context.course.id]!;
  const configured =
    preference === "new-course"
      ? !courseState.intro_shown
      : preference === "first-time"
        ? context.store.started_course_ids.length === 0
        : false;
  const showCourseIntro = options.intro ?? configured;
  courseState.intro_shown = true;
  if (!context.store.started_course_ids.includes(context.course.id)) {
    context.store.started_course_ids.push(context.course.id);
  }

  const { skipped_at: _skippedAt, skip_reason: _skipReason, ...kept } = context.state;
  void _skippedAt;
  void _skipReason;
  const wasSkipped = context.state.status === "skipped";
  const base = wasSkipped ? kept : context.state;
  const status: ModuleStatus =
    base.status === "completed" || base.status === "invalidated" ? base.status : "in_progress";
  const saved = await saveModuleState(context, {
    ...base,
    status,
    started_at: base.started_at ?? new Date().toISOString(),
  });

  return {
    courseId: context.course.id,
    moduleId: context.module.id,
    title: context.module.title,
    readingCopy: source.files.path(SOURCE_FILE),
    passages: source.passages.length,
    status: saved.state.status,
    step: saved.state.step,
    showCourseIntro,
    quizLocked: saved.state.quiz !== undefined,
    pretestTaken: saved.state.attempts.some((attempt) => attempt.kind === "pretest"),
  };
}

export interface ConfirmReadResult {
  courseId: string;
  moduleId: string;
  confirmedAt: string;
  alreadyConfirmed: boolean;
}

/** Records the learner's statement that the reading is done. */
export async function confirmRead(
  projectRoot: string,
  moduleId: string,
  options: { courseId?: string | undefined } = {},
): Promise<ConfirmReadResult> {
  const loaded = await loadModuleContext(projectRoot, moduleId, options.courseId);
  if (loaded.state.status === "locked") {
    throw new Error(
      `Module "${moduleId}" is locked. Finish or skip first: ${blockedBy(loaded).join(", ")}.`,
    );
  }
  if (loaded.state.status === "skipped") {
    throw new Error(`Module "${moduleId}" is skipped. Run speclearn start ${moduleId} to take it up again.`);
  }
  const { context, problems } = await checkIntegrity(loaded);
  if (problems.length > 0 && context.state.status === "invalidated") {
    throw new Error(`Module "${moduleId}" is invalidated: ${context.state.invalid_reason}`);
  }
  if (context.state.read_confirmed_at !== undefined) {
    return {
      courseId: context.course.id,
      moduleId,
      confirmedAt: context.state.read_confirmed_at,
      alreadyConfirmed: true,
    };
  }
  const confirmedAt = new Date().toISOString();
  await saveModuleState(context, {
    ...context.state,
    status: context.state.status === "available" ? "in_progress" : context.state.status,
    step: "read",
    started_at: context.state.started_at ?? confirmedAt,
    read_confirmed_at: confirmedAt,
  });
  return { courseId: context.course.id, moduleId, confirmedAt, alreadyConfirmed: false };
}

export const annotationSchema = z.object({
  id: z.string().regex(/^a\d+$/),
  passage_id: z.string().regex(/^p\d+$/),
  quote: z.string().min(1),
  comment: z.string().optional(),
  discussion: z.string().optional(),
});
export type Annotation = z.infer<typeof annotationSchema>;

export interface AnnotateOptions {
  courseId?: string | undefined;
  quote?: string | undefined;
  passageId?: string | undefined;
  comment?: string | undefined;
  discussion?: string | undefined;
  /** Update this annotation instead of adding one. */
  id?: string | undefined;
}

/** Saves a highlight with its passage, or adds a comment or discussion to one. */
export async function annotate(
  projectRoot: string,
  moduleId: string,
  options: AnnotateOptions,
): Promise<{ annotation: Annotation; created: boolean; total: number }> {
  const context = await loadModuleContext(projectRoot, moduleId, options.courseId);
  const { source } = await checkIntegrity(context);
  const existingText = await source.files.read(ANNOTATIONS_FILE);
  const parsed = z.array(annotationSchema).safeParse(
    existingText === undefined ? [] : (parseYaml(existingText) ?? []),
  );
  if (!parsed.success) {
    throw new Error(`Invalid ${ANNOTATIONS_FILE}: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`);
  }
  const annotations = parsed.data;

  let annotation: Annotation;
  let created: boolean;
  if (options.id !== undefined) {
    const index = annotations.findIndex((item) => item.id === options.id);
    if (index < 0) {
      throw new Error(`Annotation "${options.id}" was not found in module "${moduleId}".`);
    }
    if (options.comment === undefined && options.discussion === undefined) {
      throw new Error("Give --comment or --discussion to update an annotation.");
    }
    annotation = {
      ...annotations[index]!,
      ...(options.comment !== undefined ? { comment: options.comment } : {}),
      ...(options.discussion !== undefined ? { discussion: options.discussion } : {}),
    };
    annotations[index] = annotation;
    created = false;
  } else {
    if (!options.quote?.trim()) {
      throw new Error("Give the highlighted words with --quote.");
    }
    const check = checkQuote(source.passages, options.passageId, options.quote);
    if (!check.ok) {
      throw new Error(`The highlight was not saved: ${check.reason}.`);
    }
    const next = annotations.reduce((max, item) => Math.max(max, Number(item.id.slice(1))), 0) + 1;
    annotation = {
      id: `a${next}`,
      passage_id: check.passage.id,
      quote: options.quote.trim(),
      ...(options.comment !== undefined ? { comment: options.comment } : {}),
      ...(options.discussion !== undefined ? { discussion: options.discussion } : {}),
    };
    annotations.push(annotation);
    created = true;
  }

  await source.files.write(ANNOTATIONS_FILE, stringify(annotations));
  return { annotation, created, total: annotations.length };
}

/** Marks a module skipped. A skipped source is never shown as learned. */
export async function skipModule(
  projectRoot: string,
  moduleId: string,
  options: { courseId?: string | undefined; reason?: string | undefined } = {},
): Promise<{ courseId: string; moduleId: string }> {
  const context = await loadModuleContext(projectRoot, moduleId, options.courseId);
  if (context.state.step === "learned" && context.state.status === "completed") {
    throw new Error(`Module "${moduleId}" is already learned and cannot be skipped.`);
  }
  const reason = options.reason?.trim();
  const base = clearInvalidation(context.state);
  await saveModuleState(context, {
    ...base,
    status: "skipped",
    skipped_at: new Date().toISOString(),
    ...(reason ? { skip_reason: reason } : {}),
  });
  return { courseId: context.course.id, moduleId };
}
