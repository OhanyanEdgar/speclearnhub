import type { LearningCourse, LearningModule } from "../schema/course-spec-v2.js";
import { findLearningModule } from "./course-file.js";
import {
  getModuleState,
  putModuleState,
  readLearningStore,
  syncCourse,
  writeLearningStore,
  type CourseState,
  type LearningStore,
  type ModuleState,
} from "./state.js";

/** Everything a command needs to act on one module. */
export interface ModuleContext {
  projectRoot: string;
  course: LearningCourse;
  courseFile: string;
  module: LearningModule;
  store: LearningStore;
  courseState: CourseState;
  state: ModuleState;
}

export async function loadModuleContext(
  projectRoot: string,
  moduleId: string,
  courseId?: string,
): Promise<ModuleContext> {
  const store = await readLearningStore(projectRoot);
  const located = await findLearningModule(projectRoot, moduleId, courseId);
  const courseState = syncCourse(store, located.course);
  return {
    projectRoot,
    course: located.course,
    courseFile: located.file,
    module: located.module,
    store,
    courseState,
    state: getModuleState(courseState, located.module.id),
  };
}

/** Records a module's new state. Only CLI code calls this. */
export async function saveModuleState(
  context: ModuleContext,
  updated: ModuleState,
): Promise<ModuleContext> {
  const courseState = putModuleState(context.store, context.course, updated);
  await writeLearningStore(context.projectRoot, context.store);
  return { ...context, courseState, state: getModuleState(courseState, updated.id) };
}

export function today(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
