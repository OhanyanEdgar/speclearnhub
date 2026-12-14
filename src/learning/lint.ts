import { relative } from "node:path";
import { openSource, SourceMissingError } from "../source/source-files.js";
import {
  LearningCourseError,
  listLearningCourses,
  loadLearningCourse,
} from "./course-file.js";

export interface LearningDiagnostic {
  severity: "error" | "warning";
  rule: string;
  message: string;
  suggestion: string;
  module?: string;
  file?: string;
}

export interface LearningLintResult {
  courseFile: string;
  courseId?: string;
  diagnostics: LearningDiagnostic[];
}

/** Checks a learning path: structure, reading order, and the sources it points to. */
export async function lintLearningCourse(
  projectRoot: string,
  file: string,
): Promise<LearningLintResult> {
  const courseFile = relative(projectRoot, file) || file;
  const diagnostics: LearningDiagnostic[] = [];
  let loaded;
  try {
    loaded = await loadLearningCourse(file);
  } catch (error) {
    const issues = error instanceof LearningCourseError ? error.issues : [];
    diagnostics.push({
      severity: "error",
      rule: "lint.course.invalid_spec",
      message: [error instanceof Error ? error.message : String(error), ...issues].join("; "),
      suggestion: "Fix the reported fields so the file follows COURSE-SPEC 2.0.",
      file: courseFile,
    });
    return { courseFile, diagnostics };
  }

  const { course } = loaded;
  const order = new Map(course.modules.map((module, index) => [module.id, index]));
  const others = (await listLearningCourses(projectRoot)).courses.filter(
    (entry) => entry.course.id !== course.id,
  );

  for (const [index, module] of course.modules.entries()) {
    const late = module.prerequisites.filter((id) => (order.get(id) ?? -1) > index);
    if (late.length > 0) {
      diagnostics.push({
        severity: "warning",
        rule: "lint.module.prerequisite_order",
        message: `Module "${module.id}" comes before its prerequisite(s): ${late.join(", ")}.`,
        suggestion: "List modules in reading order, prerequisites first.",
        module: module.id,
      });
    }
    if (module.verification.pass_score < 0.5) {
      diagnostics.push({
        severity: "warning",
        rule: "lint.quiz.low_pass_score",
        message: `Module "${module.id}" passes at ${Math.round(module.verification.pass_score * 100)}% of exact questions.`,
        suggestion: "Use a pass_score of at least 0.5; the default is 0.8.",
        module: module.id,
      });
    }
    const sharedWith = others.find((entry) =>
      entry.course.modules.some((item) => item.source === module.source),
    );
    if (sharedWith) {
      diagnostics.push({
        severity: "warning",
        rule: "lint.source.shared",
        message: `Source ${module.source} is also used by the learning path "${sharedWith.course.id}".`,
        suggestion: "Give each source to one learning path, so its quiz and progress have one owner.",
        module: module.id,
      });
    }
    try {
      const source = await openSource(projectRoot, module);
      if (source.meta.id !== source.id) {
        diagnostics.push({
          severity: "error",
          rule: "lint.source.meta_mismatch",
          message: `meta.yaml in .speclearn/${module.source}/ names the source "${source.meta.id}".`,
          suggestion: `Point the module at sources/${source.meta.id} or ingest the source again.`,
          module: module.id,
        });
      }
      if (!source.intact) {
        diagnostics.push({
          severity: "error",
          rule: "lint.source.changed",
          message: `source.md in .speclearn/${module.source}/ no longer matches the hash recorded at ingest.`,
          suggestion: "Restore the file. A changed source invalidates its quiz and results.",
          module: module.id,
        });
      }
      if (source.passages.length === 0) {
        diagnostics.push({
          severity: "error",
          rule: "lint.source.no_passages",
          message: `source.md in .speclearn/${module.source}/ has no numbered passages.`,
          suggestion: "Ingest the source again with speclearn source add.",
          module: module.id,
        });
      }
    } catch (error) {
      if (error instanceof SourceMissingError) {
        diagnostics.push({
          severity: "warning",
          rule: "lint.source.not_ingested",
          message: `Module "${module.id}" has no ingested source yet.`,
          suggestion: `Run speclearn source add <url-or-file> --course ${course.id} --id ${module.source.replace(/^sources\//, "")}.`,
          module: module.id,
        });
      } else {
        diagnostics.push({
          severity: "error",
          rule: "lint.source.unreadable",
          message: error instanceof Error ? error.message : String(error),
          suggestion: "Fix the Source folder or ingest the source again.",
          module: module.id,
        });
      }
    }
  }
  return { courseFile, courseId: course.id, diagnostics };
}
