import { isMap, isSeq, parse as parseYaml, parseDocument } from "yaml";
import { z } from "zod";
import { loadModuleContext, saveModuleState, type ModuleContext } from "../learning/context.js";
import { listLearningCourses } from "../learning/course-file.js";
import { sha256, signature } from "../learning/hash.js";
import { readLearningStore, type Attempt } from "../learning/state.js";
import { checkIntegrity, clearInvalidation, QUIZ_CHANGED, SOURCE_CHANGED } from "./integrity.js";
import { checkQuote, type Passage } from "./passages.js";
import { openSource, QUIZ_FILE } from "./source-files.js";

export const EXACT_TYPES = ["choice", "true_false", "order", "number"] as const;
export const MIN_EXACT_SHARE = 0.7;

const questionBase = {
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, "Use letters, digits, - and _"),
  prompt: z.string().trim().min(1),
  passage_id: z.string().regex(/^p\d+$/, "passage_id must look like p4"),
  passage: z.string().trim().min(1),
  retired: z.boolean().optional(),
  retired_reason: z.string().optional(),
};

const choiceSchema = z
  .object({
    ...questionBase,
    type: z.literal("choice"),
    options: z.array(z.string().trim().min(1)).min(2),
    answer: z.number().int().nonnegative(),
  })
  .strict();
const trueFalseSchema = z
  .object({ ...questionBase, type: z.literal("true_false"), answer: z.boolean() })
  .strict();
const orderSchema = z
  .object({
    ...questionBase,
    type: z.literal("order"),
    options: z.array(z.string().trim().min(1)).min(2),
    answer: z.array(z.number().int().nonnegative()),
  })
  .strict();
const numberSchema = z
  .object({
    ...questionBase,
    type: z.literal("number"),
    answer: z.number(),
    tolerance: z.number().nonnegative().optional(),
  })
  .strict();
const openSchema = z
  .object({
    ...questionBase,
    type: z.literal("open"),
    rubric: z.array(z.string().trim().min(1)).min(1),
  })
  .strict();

export const questionSchema = z.discriminatedUnion("type", [
  choiceSchema,
  trueFalseSchema,
  orderSchema,
  numberSchema,
  openSchema,
]);

export const quizSchema = z
  .object({
    module: z.string().min(1),
    source_hash: z.string().regex(/^[a-f0-9]{64}$/, "source_hash must be the content_hash from meta.yaml"),
    questions: z.array(questionSchema).min(1),
  })
  .strict();

export type Question = z.infer<typeof questionSchema>;
export type Quiz = z.infer<typeof quizSchema>;

export class QuizError extends Error {
  constructor(
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
    this.name = "QuizError";
  }
}

function isExact(question: Question): boolean {
  return question.type !== "open";
}

function activeQuestions(quiz: Quiz): Question[] {
  return quiz.questions.filter((question) => question.retired !== true);
}

export function parseQuiz(text: string): Quiz {
  let data: unknown;
  try {
    data = parseYaml(text);
  } catch (error) {
    throw new QuizError(
      `${QUIZ_FILE} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const parsed = quizSchema.safeParse(data);
  if (!parsed.success) {
    throw new QuizError(
      `${QUIZ_FILE} does not follow the quiz format`,
      parsed.error.issues.map(
        (issue) => `${issue.path.length > 0 ? issue.path.join(".") : "quiz"}: ${issue.message}`,
      ),
    );
  }
  return parsed.data;
}

/** Every reason a quiz may not be locked. An empty list means it may. */
export function lockProblems(
  quiz: Quiz,
  expected: { moduleId: string; sourceHash: string; minQuestions: number; passages: Passage[] },
): string[] {
  const problems: string[] = [];
  if (quiz.module !== expected.moduleId) {
    problems.push(`module is "${quiz.module}" but the quiz belongs to "${expected.moduleId}"`);
  }
  if (quiz.source_hash !== expected.sourceHash) {
    problems.push("source_hash does not match the content_hash of the source it must be written from");
  }
  const seen = new Set<string>();
  for (const question of quiz.questions) {
    if (seen.has(question.id)) problems.push(`${question.id}: duplicate question id`);
    seen.add(question.id);
    if (question.retired !== undefined || question.retired_reason !== undefined) {
      problems.push(`${question.id}: a new quiz cannot contain retired questions`);
    }
    const quote = checkQuote(expected.passages, question.passage_id, question.passage);
    if (!quote.ok) problems.push(`${question.id}: ${quote.reason}`);
    if (question.type === "choice" && question.answer >= question.options.length) {
      problems.push(`${question.id}: answer must be a zero-based index into options`);
    }
    if (question.type === "order") {
      const sorted = [...question.answer].sort((left, right) => left - right);
      if (
        sorted.length !== question.options.length ||
        sorted.some((value, index) => value !== index)
      ) {
        problems.push(`${question.id}: answer must list every option index exactly once, in the correct order`);
      }
    }
  }
  const total = quiz.questions.length;
  const exact = quiz.questions.filter(isExact).length;
  if (total < expected.minQuestions) {
    problems.push(`the quiz has ${total} question(s); this module needs at least ${expected.minQuestions}`);
  }
  if (exact / total < MIN_EXACT_SHARE) {
    problems.push(
      `only ${exact} of ${total} questions have an exact answer; at least ${Math.round(MIN_EXACT_SHARE * 100)}% must be choice, true_false, order or number`,
    );
  }
  return problems;
}

export interface LockResult {
  courseId: string;
  moduleId: string;
  alreadyLocked: boolean;
  pretest: boolean;
  questions: number;
  exact: number;
  open: number;
  hash: string;
}

function refuseUnavailable(context: ModuleContext): void {
  if (context.state.status === "locked") {
    throw new QuizError(`Module "${context.module.id}" is locked by its prerequisites.`);
  }
  if (context.state.status === "skipped") {
    throw new QuizError(
      `Module "${context.module.id}" is skipped. Run speclearn start ${context.module.id} to take it up again.`,
    );
  }
}

/** Validates the quiz on disk and records its hash. Nothing may change in it afterwards. */
export async function lockQuiz(
  projectRoot: string,
  moduleId: string,
  options: { courseId?: string | undefined; pretest?: boolean | undefined } = {},
): Promise<LockResult> {
  const loaded = await loadModuleContext(projectRoot, moduleId, options.courseId);
  refuseUnavailable(loaded);
  const { context, source, quizText, quizHash, problems } = await checkIntegrity(loaded);
  if (problems.includes(SOURCE_CHANGED)) {
    throw new QuizError(`Module "${moduleId}" is invalidated: ${SOURCE_CHANGED}`);
  }
  const pretest = options.pretest === true;

  if (context.state.quiz !== undefined) {
    if (problems.includes(QUIZ_CHANGED)) {
      throw new QuizError(
        `The locked quiz of "${moduleId}" was changed. Restore ${QUIZ_FILE}; a faulty question is retired with speclearn quiz retire.`,
      );
    }
    const quiz = parseQuiz(quizText!);
    return {
      courseId: context.course.id,
      moduleId,
      alreadyLocked: true,
      pretest: context.state.quiz.pretest,
      questions: quiz.questions.length,
      exact: quiz.questions.filter(isExact).length,
      open: quiz.questions.filter((question) => !isExact(question)).length,
      hash: context.state.quiz.hash,
    };
  }

  if (pretest && context.state.read_confirmed_at !== undefined) {
    throw new QuizError("A pre-test quiz can only be locked before the reading is confirmed.");
  }
  if (!pretest && context.state.read_confirmed_at === undefined) {
    throw new QuizError(
      `The reading of "${moduleId}" is not confirmed. Run speclearn read ${moduleId} --confirm first, or lock with --pretest.`,
    );
  }
  if (quizText === undefined || quizHash === undefined) {
    throw new QuizError(
      `No quiz found. Write it to ${source.files.path(QUIZ_FILE)} first.`,
    );
  }

  const quiz = parseQuiz(quizText);
  const found = lockProblems(quiz, {
    moduleId: context.module.id,
    sourceHash: source.hash,
    minQuestions: context.module.verification.min_questions,
    passages: source.passages,
  });
  if (found.length > 0) {
    throw new QuizError("The quiz was not locked", found);
  }

  await saveModuleState(context, {
    ...context.state,
    quiz: {
      hash: quizHash,
      source_hash: source.hash,
      locked_at: new Date().toISOString(),
      pretest,
      retired: [],
    },
  });
  return {
    courseId: context.course.id,
    moduleId,
    alreadyLocked: false,
    pretest,
    questions: quiz.questions.length,
    exact: quiz.questions.filter(isExact).length,
    open: quiz.questions.filter((question) => !isExact(question)).length,
    hash: quizHash,
  };
}

export interface PaperOption {
  label: string;
  text: string;
  /** Index of this option in the quiz file. Never shown. */
  index: number;
}

export interface PaperQuestion {
  id: string;
  type: Question["type"];
  prompt: string;
  options?: PaperOption[];
  rubricPoints?: number;
}

function seededOrder(length: number, seed: string, avoidIdentity: boolean): number[] {
  const order = Array.from({ length }, (_unused, index) => index);
  for (let round = 0; round < 8; round += 1) {
    for (let index = length - 1; index > 0; index -= 1) {
      const draw = parseInt(sha256(`${seed}:${round}:${index}`).slice(0, 8), 16) % (index + 1);
      [order[index], order[draw]] = [order[draw]!, order[index]!];
    }
    if (!avoidIdentity || length < 2 || order.some((value, index) => value !== index)) break;
  }
  return order;
}

const LABELS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * The question paper of one attempt: no answers, no passages. Options are
 * shuffled with a seed from the quiz hash and the attempt number, so the
 * printed paper and the grading always agree.
 */
export function buildPaper(quiz: Quiz, quizHash: string, attemptNumber: number): PaperQuestion[] {
  return activeQuestions(quiz).map((question) => {
    const base = { id: question.id, type: question.type, prompt: question.prompt };
    if (question.type === "choice" || question.type === "order") {
      const seed = `${quizHash}:${attemptNumber}:${question.id}`;
      const hidden =
        question.type === "order"
          ? question.answer.map((index) => index)
          : question.options.map((_unused, index) => index);
      const order = seededOrder(hidden.length, seed, question.type === "order");
      return {
        ...base,
        options: order.map((position, slot) => ({
          label: LABELS[slot] ?? String(slot + 1),
          text: question.options[hidden[position]!]!,
          index: hidden[position]!,
        })),
      };
    }
    if (question.type === "open") {
      return { ...base, rubricPoints: question.rubric.length };
    }
    return base;
  });
}

function letters(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim().toUpperCase()).filter((item) => item.length > 0);
  }
  if (typeof value === "string") {
    const cleaned = value.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
    if (cleaned === "") return [];
    return cleaned.includes(" ") ? cleaned.split(" ") : cleaned.split("");
  }
  return undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  const text = value.trim().toLowerCase();
  if (["true", "t", "yes", "y"].includes(text)) return true;
  if (["false", "f", "no", "n"].includes(text)) return false;
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const parsed = Number(value.replace(/[,\s%]/g, ""));
  return value.trim() !== "" && Number.isFinite(parsed) ? parsed : undefined;
}

function gradeExact(question: Question, paper: PaperQuestion, given: unknown): boolean {
  if (given === undefined || given === null) return false;
  switch (question.type) {
    case "choice": {
      const picked = letters(given);
      if (!picked || picked.length !== 1) return false;
      const option = paper.options?.find((item) => item.label === picked[0]);
      return option !== undefined && option.index === question.answer;
    }
    case "order": {
      const picked = letters(given);
      if (!picked || picked.length !== question.answer.length) return false;
      const indexes = picked.map(
        (label) => paper.options?.find((item) => item.label === label)?.index,
      );
      return indexes.every((value, position) => value === question.answer[position]);
    }
    case "true_false":
      return asBoolean(given) === question.answer;
    case "number": {
      const value = asNumber(given);
      return value !== undefined && Math.abs(value - question.answer) <= (question.tolerance ?? 0) + 1e-9;
    }
    default:
      return false;
  }
}

function correctAnswerText(question: Question): string {
  switch (question.type) {
    case "choice":
      return question.options[question.answer] ?? "";
    case "order":
      return question.answer.map((index) => question.options[index]).join(" → ");
    case "true_false":
      return question.answer ? "True" : "False";
    case "number":
      return String(question.answer);
    default:
      return question.rubric.join("; ");
  }
}

export type Answers = Record<string, unknown>;

export interface QuizRunOptions {
  courseId?: string | undefined;
  pretest?: boolean | undefined;
  /** Return the question paper of the next attempt and record nothing. */
  print?: boolean | undefined;
  answers?: Answers | undefined;
  /** Asks the learner in a terminal when no answers were given. */
  ask?: ((paper: PaperQuestion[]) => Promise<Answers>) | undefined;
}

export interface QuizRunResult {
  courseId: string;
  moduleId: string;
  pretest: boolean;
  attemptNumber: number;
  paper: PaperQuestion[];
  /** False when only the paper was printed. */
  graded: boolean;
  exactCorrect: number;
  exactTotal: number;
  score: number;
  passScore: number;
  passed: boolean;
  /** Pre-test only: the score reached pass_score, so the article may be skipped. */
  maySkip: boolean;
  /** Failed test only: what to re-read. Never the correct answers. */
  reread: Array<{ questionId: string; passageId: string }>;
  /** Passed test only. */
  key: Array<{ questionId: string; prompt: string; answer: string; passageId: string; correct: boolean }>;
  open: Array<{ questionId: string; met: number[]; points: number }>;
}

function openAnswer(given: unknown, points: number): { answer?: string; met: number[]; points: number } {
  if (typeof given === "string") {
    return { answer: given, met: [], points };
  }
  if (given !== null && typeof given === "object" && !Array.isArray(given)) {
    const record = given as { answer?: unknown; met?: unknown };
    const met = Array.isArray(record.met)
      ? [...new Set(record.met.map(Number))]
          .filter((value) => Number.isInteger(value) && value >= 1 && value <= points)
          .sort((left, right) => left - right)
      : [];
    return {
      ...(typeof record.answer === "string" ? { answer: record.answer } : {}),
      met,
      points,
    };
  }
  return { met: [], points };
}

/** Runs the locked quiz. The only code that can record a pass. */
export async function runQuiz(
  projectRoot: string,
  moduleId: string,
  options: QuizRunOptions = {},
): Promise<QuizRunResult> {
  const loaded = await loadModuleContext(projectRoot, moduleId, options.courseId);
  refuseUnavailable(loaded);
  const { context, quizText, quizHash, problems } = await checkIntegrity(loaded);
  const pretest = options.pretest === true;

  const lock = context.state.quiz;
  if (lock === undefined || quizText === undefined || quizHash === undefined) {
    throw new QuizError(
      `The quiz of "${moduleId}" is not locked. Run speclearn quiz lock ${moduleId}${pretest ? " --pretest" : ""} first.`,
    );
  }
  if (problems.includes(SOURCE_CHANGED)) {
    throw new QuizError(`Module "${moduleId}" is invalidated: ${SOURCE_CHANGED}`);
  }
  if (problems.includes(QUIZ_CHANGED)) {
    throw new QuizError(`The quiz was not run: ${QUIZ_CHANGED} Restore the locked file.`);
  }
  if (pretest) {
    if (context.state.read_confirmed_at !== undefined) {
      throw new QuizError("A pre-test runs only before the reading is confirmed.");
    }
    if (context.state.attempts.some((attempt) => attempt.kind === "pretest")) {
      throw new QuizError(`The pre-test of "${moduleId}" was already taken. It runs once.`);
    }
  } else if (context.state.read_confirmed_at === undefined) {
    throw new QuizError(
      `The reading of "${moduleId}" is not confirmed. Run speclearn read ${moduleId} --confirm first.`,
    );
  }

  const quiz = parseQuiz(quizText);
  const attemptNumber = context.state.attempts.length + 1;
  const paper = buildPaper(quiz, quizHash, attemptNumber);
  const passScore = context.module.verification.pass_score;
  const empty: QuizRunResult = {
    courseId: context.course.id,
    moduleId,
    pretest,
    attemptNumber,
    paper,
    graded: false,
    exactCorrect: 0,
    exactTotal: 0,
    score: 0,
    passScore,
    passed: false,
    maySkip: false,
    reread: [],
    key: [],
    open: [],
  };
  if (options.print) return empty;

  const answers = options.answers ?? (options.ask ? await options.ask(paper) : undefined);
  if (answers === undefined) {
    throw new QuizError(
      "No answers were given. In a terminal the quiz asks each question; otherwise use --print to show the paper and --answers <file> to grade it.",
    );
  }
  const known = new Set(paper.map((item) => item.id));
  const unknown = Object.keys(answers).filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new QuizError(`The answers name questions that are not on the paper: ${unknown.join(", ")}`);
  }

  const recordedAnswers: Attempt["answers"] = {};
  const recordedOpen: Attempt["open"] = {};
  let exactTotal = 0;
  let exactCorrect = 0;
  for (const question of activeQuestions(quiz)) {
    const sheet = paper.find((item) => item.id === question.id)!;
    const given = answers[question.id];
    if (question.type === "open") {
      recordedOpen[question.id] = openAnswer(given, question.rubric.length);
      continue;
    }
    exactTotal += 1;
    const correct = gradeExact(question, sheet, given);
    if (correct) exactCorrect += 1;
    recordedAnswers[question.id] = { given: given ?? null, correct };
  }
  const score = exactTotal === 0 ? 0 : Math.round((exactCorrect / exactTotal) * 10000) / 10000;
  const reached = exactTotal > 0 && score >= passScore;
  const passed = !pretest && reached;

  const at = new Date().toISOString();
  const unsigned = {
    number: attemptNumber,
    kind: pretest ? ("pretest" as const) : ("test" as const),
    at,
    quiz_hash: quizHash,
    exact_total: exactTotal,
    exact_correct: exactCorrect,
    score,
    passed,
    answers: recordedAnswers,
    open: recordedOpen,
  };
  const attempt: Attempt = {
    ...unsigned,
    signature: attemptSignature(context.course.id, moduleId, unsigned),
  };

  const base = passed ? clearInvalidation(context.state) : context.state;
  await saveModuleState(context, {
    ...base,
    attempts: [...base.attempts, attempt],
    ...(passed
      ? {
          passed_at: base.passed_at ?? at,
          step: base.step === "learned" ? ("learned" as const) : ("tested" as const),
        }
      : {}),
  });

  return {
    ...empty,
    graded: true,
    exactCorrect,
    exactTotal,
    score,
    passed,
    maySkip: pretest && reached,
    reread:
      pretest || passed
        ? []
        : activeQuestions(quiz)
            .filter((question) => recordedAnswers[question.id]?.correct === false)
            .map((question) => ({ questionId: question.id, passageId: question.passage_id })),
    key: passed
      ? activeQuestions(quiz).map((question) => ({
          questionId: question.id,
          prompt: question.prompt,
          answer: correctAnswerText(question),
          passageId: question.passage_id,
          correct: question.type === "open" ? true : recordedAnswers[question.id]?.correct === true,
        }))
      : [],
    open: Object.entries(recordedOpen).map(([questionId, result]) => ({
      questionId,
      met: result.met,
      points: result.points,
    })),
  };
}

export function attemptSignature(
  courseId: string,
  moduleId: string,
  attempt: Omit<Attempt, "signature">,
): string {
  return signature({ course_id: courseId, module_id: moduleId, ...attempt });
}

export interface RetireResult {
  courseId: string;
  moduleId: string;
  questionId: string;
  hash: string;
}

async function modulesWithQuestion(
  projectRoot: string,
  questionId: string,
): Promise<Array<{ courseId: string; moduleId: string }>> {
  const store = await readLearningStore(projectRoot);
  const { courses } = await listLearningCourses(projectRoot);
  const matches: Array<{ courseId: string; moduleId: string }> = [];
  for (const { course } of courses) {
    for (const module of course.modules) {
      const state = store.courses[course.id]?.modules.find((item) => item.id === module.id);
      if (state?.quiz === undefined) continue;
      try {
        const source = await openSource(projectRoot, module);
        const text = await source.files.read(QUIZ_FILE);
        if (text !== undefined && parseQuiz(text).questions.some((item) => item.id === questionId)) {
          matches.push({ courseId: course.id, moduleId: module.id });
        }
      } catch {
        continue;
      }
    }
  }
  return matches;
}

/** Takes a faulty question out of scoring and records why. The lock is re-recorded. */
export async function retireQuestion(
  projectRoot: string,
  questionId: string,
  options: { moduleId?: string | undefined; courseId?: string | undefined; reason: string },
): Promise<RetireResult> {
  const reason = options.reason.trim();
  if (reason === "") {
    throw new QuizError("Give the reason for retiring the question with --reason.");
  }
  let moduleId = options.moduleId;
  let courseId = options.courseId;
  if (moduleId === undefined) {
    const matches = await modulesWithQuestion(projectRoot, questionId);
    if (matches.length === 0) {
      throw new QuizError(`No locked quiz contains a question "${questionId}".`);
    }
    if (matches.length > 1) {
      throw new QuizError(
        `Several locked quizzes contain "${questionId}". Name the module with --module: ${matches.map((match) => match.moduleId).join(", ")}`,
      );
    }
    moduleId = matches[0]!.moduleId;
    courseId = matches[0]!.courseId;
  }

  const loaded = await loadModuleContext(projectRoot, moduleId, courseId);
  const { context, source, quizText, quizHash, problems } = await checkIntegrity(loaded);
  const lock = context.state.quiz;
  if (lock === undefined || quizText === undefined || quizHash === undefined) {
    throw new QuizError(`The quiz of "${moduleId}" is not locked, so nothing can be retired.`);
  }
  if (problems.length > 0) {
    throw new QuizError(`The question was not retired: ${problems.join(" ")}`);
  }
  const quiz = parseQuiz(quizText);
  const question = quiz.questions.find((item) => item.id === questionId);
  if (!question) {
    throw new QuizError(`The quiz of "${moduleId}" has no question "${questionId}".`);
  }
  if (question.retired === true) {
    throw new QuizError(`Question "${questionId}" is already retired.`);
  }
  const remaining = activeQuestions(quiz).filter((item) => item.id !== questionId && isExact(item));
  if (remaining.length === 0) {
    throw new QuizError("Retiring this question would leave no exact question to score.");
  }

  const document = parseDocument(quizText);
  const questions = document.get("questions");
  if (!isSeq(questions)) {
    throw new QuizError(`${QUIZ_FILE} has no questions list.`);
  }
  for (const item of questions.items) {
    if (isMap(item) && item.get("id") === questionId) {
      item.set("retired", true);
      item.set("retired_reason", reason);
    }
  }
  const updatedText = document.toString();
  parseQuiz(updatedText);
  await source.files.write(QUIZ_FILE, updatedText);
  const hash = sha256(updatedText);

  await saveModuleState(context, {
    ...context.state,
    quiz: {
      ...lock,
      hash,
      retired: [
        ...lock.retired,
        {
          question_id: questionId,
          reason,
          retired_at: new Date().toISOString(),
          previous_hash: quizHash,
        },
      ],
    },
  });
  return { courseId: context.course.id, moduleId, questionId, hash };
}
