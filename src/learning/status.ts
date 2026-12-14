import type { LearningCourse } from "../schema/course-spec-v2.js";
import { findLearningCourse, listLearningCourses } from "./course-file.js";
import { readLearningStore, syncCourse, type CourseState, type ModuleState } from "./state.js";

function learnedCount(state: CourseState): number {
  return state.modules.filter((module) => module.status === "completed" && module.step === "learned").length;
}

export function renderProgressBar(state: CourseState, width = 24): string {
  const total = state.modules.length;
  if (total === 0) return `[${"-".repeat(width)}] 0% (0/0 learned)`;
  const learned = learnedCount(state);
  const filled = Math.round((learned / total) * width);
  return `[${"#".repeat(filled)}${"-".repeat(width - filled)}] ${Math.round((learned / total) * 100)}% (${learned}/${total} learned)`;
}

function detail(course: LearningCourse, module: ModuleState): string {
  const parts: string[] = [];
  if (module.status === "locked") {
    const needs = course.modules.find((item) => item.id === module.id)?.prerequisites ?? [];
    parts.push(`needs ${needs.join(", ")}`);
  }
  if (module.status === "skipped") parts.push("skipped; not learned");
  if (module.status === "invalidated" && module.invalid_reason) parts.push(module.invalid_reason);
  if (module.step === undefined) parts.push("source not ingested");
  if (module.quiz) parts.push(module.quiz.retired.length > 0 ? `quiz locked, ${module.quiz.retired.length} retired` : "quiz locked");
  const pretest = module.attempts.find((attempt) => attempt.kind === "pretest");
  if (pretest) parts.push(`pre-test ${Math.round(pretest.score * 100)}%`);
  const tests = module.attempts.filter((attempt) => attempt.kind === "test");
  const last = tests[tests.length - 1];
  if (last) {
    parts.push(`${tests.length} attempt(s), last ${Math.round(last.score * 100)}%${last.passed ? " passed" : ""}`);
  }
  if (module.accepted.length > 0) parts.push(`${module.accepted.length} record(s) in the Hub`);
  return parts.length > 0 ? ` (${parts.join("; ")})` : "";
}

/** One line per source with its status and step state. */
export function renderLearningStatus(course: LearningCourse, state: CourseState): string {
  const lines = [`${course.id} — ${course.title}`];
  state.modules.forEach((module, index) => {
    const connector = index === state.modules.length - 1 ? "└──" : "├──";
    const step = module.step ? ` · ${module.step}` : "";
    lines.push(`${connector} ${module.id}: ${module.status}${step}${detail(course, module)}`);
  });
  return lines.join("\n");
}

export interface LearningStatus {
  courseId: string;
  bar: string;
  tree: string;
}

export async function learningStatus(
  projectRoot: string,
  courseId?: string,
): Promise<LearningStatus[]> {
  const store = await readLearningStore(projectRoot);
  const courses = courseId
    ? [await findLearningCourse(projectRoot, courseId)]
    : (await listLearningCourses(projectRoot)).courses;
  return courses.map(({ course }) => {
    const state = syncCourse(store, course);
    return {
      courseId: course.id,
      bar: renderProgressBar(state),
      tree: renderLearningStatus(course, state),
    };
  });
}

export interface LearningListEntry {
  id: string;
  title?: string;
  status: "not_started" | "in_progress" | "completed";
  learned: number;
  skipped: number;
  total: number;
  error?: string;
}

export async function listLearning(projectRoot: string): Promise<LearningListEntry[]> {
  const store = await readLearningStore(projectRoot);
  const { courses, problems } = await listLearningCourses(projectRoot);
  const entries: LearningListEntry[] = courses.map(({ course }) => {
    const state = syncCourse(store, course);
    const learned = learnedCount(state);
    const skipped = state.modules.filter((module) => module.status === "skipped").length;
    const touched = state.modules.some(
      (module) => module.started_at !== undefined || module.status === "skipped",
    );
    return {
      id: course.id,
      title: course.title,
      status:
        learned + skipped === state.modules.length
          ? "completed"
          : touched
            ? "in_progress"
            : "not_started",
      learned,
      skipped,
      total: state.modules.length,
    };
  });
  for (const problem of problems) {
    entries.push({
      id: problem.file,
      status: "not_started",
      learned: 0,
      skipped: 0,
      total: 0,
      error: problem.message,
    });
  }
  return entries.sort((left, right) => left.id.localeCompare(right.id));
}
