import type { Command } from "commander";
import * as clack from "@clack/prompts";
import pc from "picocolors";
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  acceptRecord,
  CollectError,
  drawMap,
  proposeRecords,
  rejectRecord,
} from "../hub/collect.js";
import { RECORD_TYPES, type RecordType } from "../hub/records.js";
import { initializeLearningRepository } from "../init/initialize-learning.js";
import { addSource } from "../source/ingest.js";
import {
  lockQuiz,
  QuizError,
  retireQuestion,
  runQuiz,
  type Answers,
  type PaperQuestion,
  type QuizRunResult,
} from "../source/quiz.js";
import { annotate, confirmRead, skipModule, startModule } from "../source/reading.js";
import { auditLearning } from "./audit.js";
import {
  LEARNING_SCHEMA_VERSION,
  LearningCourseError,
  listLearningCourses,
  loadLearningCourse,
  peekSchemaVersion,
} from "./course-file.js";
import { lintLearningCourse, type LearningLintResult } from "./lint.js";
import { detectRepositoryKind, RepositoryKindError } from "./state.js";
import { learningStatus, listLearning } from "./status.js";

function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  clack.log.error(pc.red(message));
  const details =
    error instanceof QuizError || error instanceof CollectError
      ? error.problems
      : error instanceof LearningCourseError
        ? error.issues
        : [];
  for (const detail of details) {
    clack.log.message(pc.yellow(detail));
  }
  process.exitCode = 1;
}

function percent(score: number): string {
  return `${Math.round(score * 100)}%`;
}

/** True when the path is a COURSE-SPEC 2.0 file; the caller then skips the 1.0 path. */
export async function isLearningCourseFile(path: string): Promise<boolean> {
  return (await peekSchemaVersion(path)) === LEARNING_SCHEMA_VERSION;
}

export async function validateLearningCourse(path: string): Promise<void> {
  try {
    const { course } = await loadLearningCourse(path);
    clack.outro(
      pc.green(`Valid COURSE-SPEC 2.0: ${course.id} (${course.modules.length} modules)`),
    );
  } catch (error) {
    if (error instanceof LearningCourseError && error.kind === "validation") {
      clack.log.error(pc.red("COURSE-SPEC validation failed"));
      for (const issue of error.issues) clack.log.message(pc.yellow(issue));
      process.exitCode = 1;
    } else {
      fail(error);
    }
  }
}

export async function lintLearningFile(
  projectRoot: string,
  file: string,
): Promise<LearningLintResult> {
  return lintLearningCourse(projectRoot, file);
}

export async function isLearningRepository(projectRoot: string): Promise<boolean> {
  return (await detectRepositoryKind(projectRoot)) === "learning";
}

/** Decides whether `start <selector>` belongs to a learning path or to a code course. */
export async function startRoute(
  projectRoot: string,
  selector: string,
): Promise<"learning" | "code"> {
  const kind = await detectRepositoryKind(projectRoot);
  if (kind === "learning") return "learning";

  const { courses } = await listLearningCourses(projectRoot);
  const isLearningTarget =
    courses.some(
      ({ course }) =>
        course.id === selector || course.modules.some((module) => module.id === selector),
    ) ||
    (/\.(?:md|ya?ml)$/i.test(selector) &&
      (await isLearningCourseFile(isAbsolute(selector) ? selector : resolve(projectRoot, selector))));
  if (!isLearningTarget) return "code";
  if (kind === "code") {
    throw new RepositoryKindError(
      "This repository holds code-course progress. Source-based learning needs its own repository: run speclearn init --learning in a new folder.",
    );
  }
  return "learning";
}

export async function runLearningStart(
  selector: string,
  options: { course?: string | undefined; intro?: boolean | undefined },
): Promise<void> {
  try {
    const { courses } = await listLearningCourses(process.cwd());
    const asCourse = courses.find(({ course }) => course.id === selector);
    if (asCourse && !asCourse.course.modules.some((module) => module.id === selector)) {
      throw new LearningCourseError(
        `"${selector}" is a learning path. Start one of its modules: ${asCourse.course.modules.map((module) => module.id).join(", ")}`,
        "selection",
      );
    }
    if (courses.every(({ course }) => !course.modules.some((module) => module.id === selector))) {
      throw new LearningCourseError(
        `Module "${selector}" was not found in any learning path. This is a learning repository; code courses cannot be started here.`,
        "selection",
      );
    }
    const result = await startModule(process.cwd(), selector, {
      courseId: options.course,
      intro: options.intro,
    });
    const lines = [
      `Started ${result.moduleId} in ${result.courseId} [source mode]`,
      `Reading copy: ${result.readingCopy} (${result.passages} passages)`,
      `Step: ${result.step ?? "not ingested"}${result.quizLocked ? "; quiz locked" : ""}${result.pretestTaken ? "; pre-test taken" : ""}`,
      `Course introduction: ${result.showCourseIntro ? "show" : "skip"}`,
    ];
    clack.outro(pc.green(lines.join("\n")));
  } catch (error) {
    fail(error);
  }
}

export async function runLearningStatus(courseId?: string): Promise<void> {
  try {
    const statuses = await learningStatus(process.cwd(), courseId);
    if (statuses.length === 0) {
      clack.log.warning("No learning path found. Create one with /slx:propose or speclearn source add.");
      return;
    }
    for (const status of statuses) {
      console.log(status.bar);
      console.log(status.tree);
    }
  } catch (error) {
    fail(error);
  }
}

export async function runLearningSkip(
  moduleId: string,
  options: { course?: string | undefined; reason?: string | undefined },
): Promise<void> {
  try {
    await skipModule(process.cwd(), moduleId, { courseId: options.course, reason: options.reason });
    clack.outro(pc.green(`Marked ${moduleId} as skipped, not learned`));
  } catch (error) {
    fail(error);
  }
}

export async function runLearningVerify(
  moduleId: string | undefined,
  options: { all?: boolean | undefined; course?: string | undefined },
): Promise<void> {
  try {
    if (!options.all || moduleId) {
      throw new Error(
        "In a learning repository a source is tested with speclearn quiz run <module>. Use speclearn verify --all to audit recorded results.",
      );
    }
    const result = await auditLearning(process.cwd(), options.course);
    for (const module of result.modules) {
      const name = `${module.courseId}/${module.moduleId}`;
      if (module.outcome === "ok") clack.log.success(`${name}: recorded results match`);
      else if (module.outcome === "skipped") clack.log.message(`${name}: skipped (not audited)`);
      else if (module.outcome === "not_started") clack.log.message(`${name}: source not ingested`);
      else clack.log.error(`${name}: invalidated — ${module.reasons.join(" ")}`);
    }
    for (const problem of result.hubProblems) {
      clack.log.error(`hub: ${problem}`);
    }
    clack.outro(
      result.exitCode === 0 ? pc.green("Audit complete: nothing changed") : pc.red("Audit failed"),
    );
    if (result.exitCode !== 0) process.exitCode = result.exitCode;
  } catch (error) {
    fail(error);
  }
}

export async function runLearningList(): Promise<void> {
  try {
    const entries = await listLearning(process.cwd());
    if (entries.length === 0) {
      clack.outro("No learning paths found under .speclearn/specs/.");
      return;
    }
    for (const entry of entries) {
      const title = entry.title ? ` — ${entry.title}` : "";
      const counts =
        entry.total > 0
          ? ` (${entry.learned} learned, ${entry.skipped} skipped of ${entry.total})`
          : "";
      const error = entry.error ? ` — ERROR: ${entry.error}` : "";
      const color = entry.error
        ? pc.red
        : entry.status === "completed"
          ? pc.green
          : entry.status === "in_progress"
            ? pc.yellow
            : pc.dim;
      clack.log.message(`${color(entry.status)}  ${entry.id}${title}${counts}${error}`);
    }
    clack.outro(pc.green(`Listed ${entries.length} learning path(s)`));
  } catch (error) {
    fail(error);
  }
}

export async function runLearningInit(agents: string[]): Promise<void> {
  await initializeLearningRepository({ projectRoot: process.cwd(), agents });
}

function printPaper(result: QuizRunResult): void {
  console.log(
    `Quiz: ${result.moduleId} — attempt ${result.attemptNumber}${result.pretest ? " (pre-test)" : ""}`,
  );
  for (const question of result.paper) {
    const hint =
      question.type === "order"
        ? " — answer with the letters in the correct order"
        : question.type === "true_false"
          ? " — true or false"
          : question.type === "number"
            ? " — answer with a number"
            : question.type === "open"
              ? " — answer in your own words"
              : "";
    console.log(`\n${question.id} [${question.type}] ${question.prompt}${hint}`);
    for (const option of question.options ?? []) {
      console.log(`   ${option.label}. ${option.text}`);
    }
  }
}

async function askInTerminal(paper: PaperQuestion[]): Promise<Answers> {
  const answers: Answers = {};
  for (const question of paper) {
    let value: unknown;
    if (question.type === "choice") {
      value = await clack.select({
        message: question.prompt,
        options: (question.options ?? []).map((option) => ({
          value: option.label,
          label: `${option.label}. ${option.text}`,
        })),
      });
    } else if (question.type === "true_false") {
      value = await clack.select({
        message: question.prompt,
        options: [
          { value: true, label: "True" },
          { value: false, label: "False" },
        ],
      });
    } else {
      const options = (question.options ?? [])
        .map((option) => `\n   ${option.label}. ${option.text}`)
        .join("");
      value = await clack.text({
        message:
          question.type === "order"
            ? `${question.prompt}${options}\n   Letters in the correct order:`
            : question.prompt,
      });
    }
    if (clack.isCancel(value)) {
      throw new QuizError("The quiz was cancelled. Nothing was recorded.");
    }
    answers[question.id] = value;
  }
  return answers;
}

async function readAnswers(path: string): Promise<Answers> {
  const absolute = isAbsolute(path) ? path : resolve(process.cwd(), path);
  let parsed: unknown;
  try {
    parsed = parseYaml(await readFile(absolute, "utf8"));
  } catch (error) {
    throw new QuizError(
      `Could not read the answers file ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new QuizError("The answers file must map question ids to answers, for example `q1: B`.");
  }
  return parsed as Answers;
}

function reportQuiz(result: QuizRunResult): void {
  const tally = `${percent(result.score)} (${result.exactCorrect}/${result.exactTotal} exact questions)`;
  if (result.pretest) {
    clack.outro(
      pc.green(
        `Pre-test score: ${tally}${result.maySkip ? `\nThe score reaches the pass score of ${percent(result.passScore)}: this article may be skipped. A skipped source is not shown as learned.` : ""}`,
      ),
    );
    return;
  }
  for (const item of result.open) {
    clack.log.message(
      `${item.questionId} (open, not counted): ${item.met.length} of ${item.points} rubric point(s) met`,
    );
  }
  if (!result.passed) {
    clack.log.error(pc.red(`Not passed: ${tally}; ${percent(result.passScore)} is needed`));
    const passages = [...new Set(result.reread.map((item) => item.passageId))];
    clack.log.message(
      `Re-read: ${passages
        .map(
          (passage) =>
            `${passage} (${result.reread
              .filter((item) => item.passageId === passage)
              .map((item) => item.questionId)
              .join(", ")})`,
        )
        .join(", ")}`,
    );
    clack.log.message("Retake after re-reading: the questions stay the same.");
    process.exitCode = 1;
    return;
  }
  for (const item of result.key) {
    clack.log.message(
      `${item.correct ? pc.green("✓") : pc.red("✗")} ${item.questionId}: ${item.answer} (${item.passageId})`,
    );
  }
  clack.outro(pc.green(`Passed: ${tally}\nNext: propose records with /slx:collect`));
}

function parseType(value: string | undefined): RecordType | undefined {
  if (value === undefined) return undefined;
  if (!(RECORD_TYPES as readonly string[]).includes(value)) {
    throw new CollectError(`Unknown record type "${value}". Use one of: ${RECORD_TYPES.join(", ")}.`);
  }
  return value as RecordType;
}

/** Adds the source-mode and hub-mode commands to the program. */
export function registerLearningCommands(program: Command): void {
  const source = program.command("source").description("Manage the sources of a learning path");
  source
    .command("add")
    .description("Save a private copy of an article in numbered passages and add it to a learning path")
    .argument("<url-or-file>", "web address, or a .md, .txt or .html file")
    .option("--course <course-id>", "learning path to add the source to; created if it does not exist")
    .option("--course-title <text>", "title for a learning path that is created")
    .option("--id <source-id>", "kebab-case id for the source; defaults to the title")
    .option("--title <text>", "title of the source")
    .option("--author <text>", "author of the source")
    .option("--kind <kind>", "article, post, course-module or doc", "article")
    .action(async (input: string, options: {
      course?: string;
      courseTitle?: string;
      id?: string;
      title?: string;
      author?: string;
      kind?: string;
    }) => {
      try {
        const result = await addSource(process.cwd(), input, {
          courseId: options.course,
          courseTitle: options.courseTitle,
          id: options.id,
          title: options.title,
          author: options.author,
          kind: options.kind,
        });
        clack.outro(
          pc.green(
            [
              `Added source ${result.sourceId} to ${result.courseId}${result.courseCreated ? " (new learning path)" : ""}: "${result.title}"`,
              `Passages: ${result.passages}`,
              `Reading copy: ${result.readingCopy}`,
              `Next: speclearn start ${result.moduleId}`,
            ].join("\n"),
          ),
        );
      } catch (error) {
        fail(error);
      }
    });

  program
    .command("read")
    .description("Record that the learner has finished reading a source")
    .argument("<module>", "module ID")
    .option("--confirm", "the learner states that the reading is done")
    .option("--course <course-id>", "learning path of the module")
    .action(async (moduleId: string, options: { confirm?: boolean; course?: string }) => {
      try {
        if (!options.confirm) {
          throw new Error(
            "The reading is confirmed by the learner. Run speclearn read <module> --confirm when the learner says so.",
          );
        }
        const result = await confirmRead(process.cwd(), moduleId, { courseId: options.course });
        clack.outro(
          pc.green(
            result.alreadyConfirmed
              ? `Reading of ${moduleId} was already confirmed at ${result.confirmedAt}`
              : `Reading of ${moduleId} confirmed at ${result.confirmedAt}\nNext: speclearn quiz lock ${moduleId}`,
          ),
        );
      } catch (error) {
        fail(error);
      }
    });

  program
    .command("annotate")
    .description("Save a highlight with its passage, a comment and a short record of the discussion")
    .argument("<module>", "module ID")
    .option("--quote <text>", "exact words from the source")
    .option("--passage <id>", "passage the words are in, for example p4")
    .option("--comment <text>", "the learner's note")
    .option("--discussion <text>", "short record of the exchange with the mentor")
    .option("--id <annotation-id>", "update this annotation instead of adding one")
    .option("--course <course-id>", "learning path of the module")
    .action(async (moduleId: string, options: {
      quote?: string;
      passage?: string;
      comment?: string;
      discussion?: string;
      id?: string;
      course?: string;
    }) => {
      try {
        const result = await annotate(process.cwd(), moduleId, {
          courseId: options.course,
          quote: options.quote,
          passageId: options.passage,
          comment: options.comment,
          discussion: options.discussion,
          id: options.id,
        });
        clack.outro(
          pc.green(
            `${result.created ? "Saved" : "Updated"} ${result.annotation.id} on ${result.annotation.passage_id} (${result.total} annotation(s))`,
          ),
        );
      } catch (error) {
        fail(error);
      }
    });

  const quiz = program.command("quiz").description("Lock, run and maintain the quiz of a source");
  quiz
    .command("lock")
    .description("Check the quiz on disk and lock it by hash, before the learner sees it")
    .argument("<module>", "module ID")
    .option("--pretest", "lock before reading, for the optional pre-test")
    .option("--course <course-id>", "learning path of the module")
    .action(async (moduleId: string, options: { pretest?: boolean; course?: string }) => {
      try {
        const result = await lockQuiz(process.cwd(), moduleId, {
          courseId: options.course,
          pretest: options.pretest,
        });
        clack.outro(
          pc.green(
            result.alreadyLocked
              ? `The quiz of ${moduleId} is already locked${result.pretest ? " (by a pre-test)" : ""}; nothing changed`
              : `Locked the quiz of ${moduleId}: ${result.questions} questions (${result.exact} exact, ${result.open} open)`,
          ),
        );
      } catch (error) {
        fail(error);
      }
    });

  quiz
    .command("run")
    .description("Run the locked quiz and grade exact questions with no LLM")
    .argument("<module>", "module ID")
    .option("--pretest", "run the pre-test: once, before reading, score only")
    .option("--print", "print the question paper of the next attempt and record nothing")
    .option("--answers <file>", "YAML or JSON file that maps question ids to the learner's answers")
    .option("--json", "emit machine-readable JSON")
    .option("--course <course-id>", "learning path of the module")
    .action(async (moduleId: string, options: {
      pretest?: boolean;
      print?: boolean;
      answers?: string;
      json?: boolean;
      course?: string;
    }) => {
      try {
        if (options.print && options.answers) {
          throw new QuizError("Choose either --print or --answers, not both.");
        }
        const answers = options.answers ? await readAnswers(options.answers) : undefined;
        const interactive = !options.print && !answers && Boolean(process.stdin.isTTY);
        const result = await runQuiz(process.cwd(), moduleId, {
          courseId: options.course,
          pretest: options.pretest,
          print: options.print,
          answers,
          ask: interactive ? askInTerminal : undefined,
        });
        if (options.json) {
          const paper = result.paper.map(({ id, type, prompt, options: shown, rubricPoints }) => ({
            id,
            type,
            prompt,
            ...(shown ? { options: shown.map(({ label, text }) => ({ label, text })) } : {}),
            ...(rubricPoints !== undefined ? { rubric_points: rubricPoints } : {}),
          }));
          const body = result.graded
            ? {
                module: result.moduleId,
                attempt: result.attemptNumber,
                pretest: result.pretest,
                score: result.score,
                exact_correct: result.exactCorrect,
                exact_total: result.exactTotal,
                pass_score: result.passScore,
                passed: result.passed,
                may_skip: result.maySkip,
                reread: result.pretest ? [] : result.reread,
                key: result.key,
                open: result.pretest ? [] : result.open,
              }
            : { module: result.moduleId, attempt: result.attemptNumber, pretest: result.pretest, paper };
          console.log(JSON.stringify(body));
          if (result.graded && !result.pretest && !result.passed) process.exitCode = 1;
          return;
        }
        if (!result.graded) {
          printPaper(result);
          return;
        }
        reportQuiz(result);
      } catch (error) {
        fail(error);
      }
    });

  quiz
    .command("retire")
    .description("Take a faulty question out of scoring and record the reason")
    .argument("<question-id>", "question ID, for example q4")
    .requiredOption("--reason <text>", "why the question is faulty")
    .option("--module <module>", "module whose quiz holds the question")
    .option("--course <course-id>", "learning path of the module")
    .action(async (questionId: string, options: { reason: string; module?: string; course?: string }) => {
      try {
        const result = await retireQuestion(process.cwd(), questionId, {
          moduleId: options.module,
          courseId: options.course,
          reason: options.reason,
        });
        clack.outro(
          pc.green(`Retired ${questionId} in ${result.moduleId}; the quiz lock was recorded again`),
        );
      } catch (error) {
        fail(error);
      }
    });

  const hub = program.command("hub").description("Collect accepted records in the Hub");
  hub
    .command("propose")
    .description("Check the records waiting in a Source's proposed/ folder; writes nothing to the Hub")
    .argument("<module>", "module ID")
    .option("--course <course-id>", "learning path of the module")
    .action(async (moduleId: string, options: { course?: string }) => {
      try {
        const result = await proposeRecords(process.cwd(), moduleId, { courseId: options.course });
        for (const proposal of result.proposals) {
          const name = proposal.record
            ? `${proposal.record.data.type} ${proposal.record.data.id}`
            : proposal.file;
          const label =
            proposal.action === "blocked"
              ? pc.red("cannot be accepted")
              : proposal.action === "merge"
                ? pc.yellow("adds to an existing record")
                : pc.green("ready");
          clack.log.message(
            [`${label}  ${name}`, ...proposal.problems.map((problem) => `  ${pc.red(problem)}`), ...proposal.notes.map((note) => `  ${note}`)].join("\n"),
          );
        }
        for (const line of result.advice) clack.log.message(pc.yellow(line));
        const blocked = result.proposals.filter((proposal) => proposal.action === "blocked").length;
        clack.outro(
          blocked === 0
            ? pc.green(`${result.proposals.length} proposed record(s) for ${moduleId}; accept or reject each one`)
            : pc.red(`${blocked} of ${result.proposals.length} proposed record(s) cannot be accepted as written`),
        );
        if (blocked > 0) process.exitCode = 1;
      } catch (error) {
        fail(error);
      }
    });

  hub
    .command("accept")
    .description("Promote one proposed record from its Source to the Hub")
    .argument("<id>", "record ID")
    .option("--module <module>", "module whose Source holds the proposal")
    .option("--type <type>", "record type, when two proposals share an id")
    .option("--course <course-id>", "learning path of the module")
    .action(async (id: string, options: { module?: string; type?: string; course?: string }) => {
      try {
        const result = await acceptRecord(process.cwd(), id, {
          moduleId: options.module,
          courseId: options.course,
          type: parseType(options.type),
        });
        clack.outro(
          pc.green(
            [
              `${result.merged ? "Added this source to" : "Accepted"} ${result.type} ${result.id}: ${result.path}`,
              `Map redrawn: ${result.mapPath}`,
              result.learned
                ? `${result.moduleId} is learned`
                : `${result.waiting} proposed record(s) still waiting in ${result.moduleId}`,
            ].join("\n"),
          ),
        );
      } catch (error) {
        fail(error);
      }
    });

  hub
    .command("reject")
    .description("Delete one proposed record; the Hub is not touched")
    .argument("<id>", "record ID")
    .option("--module <module>", "module whose Source holds the proposal")
    .option("--type <type>", "record type, when two proposals share an id")
    .option("--course <course-id>", "learning path of the module")
    .action(async (id: string, options: { module?: string; type?: string; course?: string }) => {
      try {
        const result = await rejectRecord(process.cwd(), id, {
          moduleId: options.module,
          courseId: options.course,
          type: parseType(options.type),
        });
        clack.outro(
          pc.green(
            `Rejected ${id}\n${result.learned ? `${result.moduleId} is learned` : `${result.waiting} proposed record(s) still waiting in ${result.moduleId}`}`,
          ),
        );
      } catch (error) {
        fail(error);
      }
    });

  hub
    .command("map")
    .description("Redraw and show the mind map of one subject")
    .argument("<subject>", "subject ID, for example personal-finance")
    .option("--course <course-id>", "learning path whose Hub to use")
    .action(async (subject: string, options: { course?: string }) => {
      try {
        const result = await drawMap(process.cwd(), subject, { courseId: options.course });
        console.log(result.map);
        clack.outro(pc.green(`Map: ${result.path}`));
      } catch (error) {
        fail(error);
      }
    });
}
