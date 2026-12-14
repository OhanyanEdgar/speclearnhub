import { hubScope, INDEX_FILE, MAPS_FOLDER, readHub, recordPath } from "../hub/hub-files.js";
import { RECORD_TYPES, type RecordType } from "../hub/records.js";
import { renderHub } from "../hub/render.js";
import { checkIntegrity, QUIZ_CHANGED, SOURCE_CHANGED } from "../source/integrity.js";
import { attemptSignature } from "../source/quiz.js";
import { SourceMissingError } from "../source/source-files.js";
import { loadModuleContext, saveModuleState } from "./context.js";
import { findLearningCourse, listLearningCourses } from "./course-file.js";

export interface ModuleAudit {
  courseId: string;
  moduleId: string;
  outcome: "ok" | "skipped" | "not_started" | "invalidated";
  reasons: string[];
}

export interface AuditResult {
  modules: ModuleAudit[];
  hubProblems: string[];
  exitCode: number;
}

/**
 * Re-checks everything that was recorded: source and quiz hashes, the
 * signature of every quiz result, and that accepted records are in the Hub.
 */
export async function auditLearning(
  projectRoot: string,
  courseId?: string,
): Promise<AuditResult> {
  const courses = courseId
    ? [await findLearningCourse(projectRoot, courseId)]
    : (await listLearningCourses(projectRoot)).courses;
  const modules: ModuleAudit[] = [];
  const hubProblems: string[] = [];

  for (const { course } of courses) {
    const hubFiles = hubScope(projectRoot, course);
    for (const module of course.modules) {
      const loaded = await loadModuleContext(projectRoot, module.id, course.id);
      const entry = { courseId: course.id, moduleId: module.id };
      if (loaded.state.status === "skipped") {
        modules.push({ ...entry, outcome: "skipped", reasons: [] });
        continue;
      }
      let report;
      try {
        report = await checkIntegrity(loaded, { invalidateOnQuizChange: true });
      } catch (error) {
        if (error instanceof SourceMissingError && loaded.state.step === undefined) {
          modules.push({ ...entry, outcome: "not_started", reasons: [] });
          continue;
        }
        const reason = error instanceof Error ? error.message : String(error);
        await saveModuleState(loaded, { ...loaded.state, status: "invalidated", invalid_reason: reason });
        modules.push({ ...entry, outcome: "invalidated", reasons: [reason] });
        continue;
      }

      const context = report.context;
      const reasons = [...report.problems];
      if (context.state.status === "invalidated" && context.state.invalid_reason) {
        if (!reasons.includes(context.state.invalid_reason)) reasons.push(context.state.invalid_reason);
      }
      for (const attempt of context.state.attempts) {
        const { signature: recorded, ...unsigned } = attempt;
        if (attemptSignature(course.id, module.id, unsigned) !== recorded) {
          reasons.push(`The result of attempt ${attempt.number} does not match its signature.`);
        }
      }
      if (context.state.passed_at !== undefined && !context.state.attempts.some((attempt) => attempt.passed)) {
        reasons.push("A pass is recorded without a passing quiz result.");
      }
      for (const accepted of context.state.accepted) {
        const known = (RECORD_TYPES as readonly string[]).includes(accepted.type);
        if (known && !(await hubFiles.exists(recordPath(accepted.type as RecordType, accepted.id)))) {
          reasons.push(`The accepted ${accepted.type} "${accepted.id}" is missing from the Hub.`);
        }
      }

      const integrityOnly = reasons.every((reason) => reason === SOURCE_CHANGED || reason === QUIZ_CHANGED);
      if (reasons.length > 0 && !(integrityOnly && context.state.status === "invalidated")) {
        await saveModuleState(context, {
          ...context.state,
          status: "invalidated",
          invalid_reason: reasons[0]!,
        });
      }
      modules.push({ ...entry, outcome: reasons.length > 0 ? "invalidated" : "ok", reasons });
    }

    const hub = await readHub(hubFiles);
    hubProblems.push(...hub.problems);
    const rendered = renderHub(hub.records);
    if ((await hubFiles.read(INDEX_FILE)) !== rendered.index && hub.records.length > 0) {
      hubProblems.push(`${INDEX_FILE} is out of date or was edited by hand. Run speclearn hub map <subject> to redraw it.`);
    }
    for (const [subject, map] of Object.entries(rendered.maps)) {
      if ((await hubFiles.read(`${MAPS_FOLDER}/${subject}.md`)) !== map) {
        hubProblems.push(`${MAPS_FOLDER}/${subject}.md is out of date or was edited by hand. Run speclearn hub map ${subject} to redraw it.`);
      }
    }
  }

  const failed = modules.some((module) => module.outcome === "invalidated") || hubProblems.length > 0;
  return { modules, hubProblems: [...new Set(hubProblems)], exitCode: failed ? 1 : 0 };
}
