import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { readLearningStore } from "../src/learning/state.js";
import { buildPaper, lockQuiz, QuizError, retireQuestion, runQuiz } from "../src/source/quiz.js";
import { confirmRead, startModule } from "../src/source/reading.js";
import {
  answersFor,
  COURSE_ID,
  ingest,
  makeRepo,
  MODULE_ID,
  sourcePath,
  takeQuiz,
  writeQuiz,
} from "./learning-helpers.js";

type Questions = Array<Record<string, unknown>>;

async function moduleState(root: string) {
  return (await readLearningStore(root)).courses[COURSE_ID]!.modules[0]!;
}

async function problemsOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof QuizError) return [error.message, ...error.problems].join("\n");
    throw error;
  }
  return "";
}

describe("quiz lock", () => {
  it("refuses to lock before the read confirmation unless it is a pre-test", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await writeQuiz(root);
      await expect(lockQuiz(root, MODULE_ID)).rejects.toThrow(/not confirmed/);
      const locked = await lockQuiz(root, MODULE_ID, { pretest: true });
      expect(locked).toMatchObject({ alreadyLocked: false, pretest: true, questions: 8, exact: 7, open: 1 });
      expect((await moduleState(root)).quiz).toMatchObject({ hash: locked.hash, pretest: true });
    } finally {
      await cleanup();
    }
  });

  it("rejects a quiz that is not bound to the source or breaks the rules", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await confirmRead(root, MODULE_ID);

      await writeQuiz(root, (data) => {
        const questions = data.questions as Questions;
        questions[0]!.passage = "words that are not in the article";
        questions[1]!.passage_id = "p5";
        questions[4]!.answer = 7;
        questions[6]!.answer = [0, 0];
        data.source_hash = "0".repeat(64);
        data.module = "another-module";
      });
      const found = await problemsOf(lockQuiz(root, MODULE_ID));
      expect(found).toContain("q1: the quoted words are not in p1 or anywhere else");
      expect(found).toContain("q2: the quoted words are not in p5; they are in p2");
      expect(found).toContain("q5: answer must be a zero-based index");
      expect(found).toContain("q7: answer must list every option index exactly once");
      expect(found).toContain("source_hash does not match");
      expect(found).toContain('module is "another-module"');

      await writeQuiz(root, (data) => {
        data.questions = (data.questions as Questions).slice(0, 5);
      });
      expect(await problemsOf(lockQuiz(root, MODULE_ID))).toContain("needs at least 8");

      await writeQuiz(root, (data) => {
        const questions = data.questions as Questions;
        for (const question of questions.slice(0, 3)) {
          question.type = "open";
          question.rubric = ["A point"];
          delete question.answer;
          delete question.options;
        }
      });
      expect(await problemsOf(lockQuiz(root, MODULE_ID))).toContain("at least 70%");

      await writeFile(sourcePath(root, "quiz.yaml"), "module: [unclosed", "utf8");
      expect(await problemsOf(lockQuiz(root, MODULE_ID))).toContain("not valid YAML");
      expect((await moduleState(root)).quiz).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it("locks once and refuses a locked quiz that was edited", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await confirmRead(root, MODULE_ID);
      const quiz = await writeQuiz(root);
      const first = await lockQuiz(root, MODULE_ID);
      expect((await lockQuiz(root, MODULE_ID)).alreadyLocked).toBe(true);
      expect((await lockQuiz(root, MODULE_ID)).hash).toBe(first.hash);

      const path = sourcePath(root, "quiz.yaml");
      const original = await readFile(path, "utf8");
      await writeFile(path, original.replace("answer: 12", "answer: 13"), "utf8");
      await expect(lockQuiz(root, MODULE_ID)).rejects.toThrow(/was changed/);
      await expect(runQuiz(root, MODULE_ID, { print: true })).rejects.toThrow(/changed after it was locked/);
      await writeFile(path, original, "utf8");
      expect((await takeQuiz(root, quiz)).passed).toBe(true);
    } finally {
      await cleanup();
    }
  });
});

describe("quiz run", () => {
  it("refuses to run without a lock or before the read confirmation", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await writeQuiz(root);
      await expect(runQuiz(root, MODULE_ID, { print: true })).rejects.toThrow(/not locked/);
      await lockQuiz(root, MODULE_ID, { pretest: true });
      await expect(runQuiz(root, MODULE_ID, { print: true })).rejects.toThrow(/not confirmed/);
      await expect(runQuiz(root, MODULE_ID, {})).rejects.toThrow(/not confirmed/);
    } finally {
      await cleanup();
    }
  });

  it("runs a pre-test once, shows only the score and never records a pass", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      const quiz = await writeQuiz(root);
      await lockQuiz(root, MODULE_ID, { pretest: true });
      const result = await takeQuiz(root, quiz, { pretest: true });
      expect(result).toMatchObject({ pretest: true, score: 1, passed: false, maySkip: true });
      expect(result.key).toEqual([]);
      expect(result.reread).toEqual([]);
      const state = await moduleState(root);
      expect(state.passed_at).toBeUndefined();
      expect(state.step).toBe("ingested");
      expect(state.attempts[0]).toMatchObject({ kind: "pretest", passed: false });

      await expect(takeQuiz(root, quiz, { pretest: true })).rejects.toThrow(/already taken/);
      await confirmRead(root, MODULE_ID);
      await expect(runQuiz(root, MODULE_ID, { pretest: true, print: true })).rejects.toThrow(/only before/);
      expect((await lockQuiz(root, MODULE_ID)).alreadyLocked).toBe(true);
      const final = await takeQuiz(root, quiz);
      expect(final).toMatchObject({ passed: true, attemptNumber: 2 });
    } finally {
      await cleanup();
    }
  });

  it("names passages on a failure, keeps the answers back, and lets the learner retake", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await startModule(root, MODULE_ID);
      await confirmRead(root, MODULE_ID);
      const quiz = await writeQuiz(root);
      await lockQuiz(root, MODULE_ID);

      const failed = await takeQuiz(root, quiz, { wrong: ["q1", "q3", "q7"] });
      expect(failed).toMatchObject({ passed: false, exactCorrect: 4, exactTotal: 7, attemptNumber: 1 });
      expect(failed.score).toBeCloseTo(0.5714, 4);
      expect(failed.reread).toEqual([
        { questionId: "q1", passageId: "p1" },
        { questionId: "q3", passageId: "p3" },
        { questionId: "q7", passageId: "p3" },
      ]);
      expect(failed.key).toEqual([]);
      expect((await moduleState(root)).step).toBe("read");

      const passed = await takeQuiz(root, quiz, { wrong: ["q2"] });
      expect(passed).toMatchObject({ passed: true, exactCorrect: 6, attemptNumber: 2 });
      expect(passed.key).toHaveLength(8);
      expect(passed.key.find((item) => item.questionId === "q2")).toMatchObject({ correct: false, answer: "False" });
      expect(passed.open).toEqual([{ questionId: "q8", met: [1], points: 2 }]);
      const state = await moduleState(root);
      expect(state).toMatchObject({ step: "tested", status: "in_progress" });
      expect(state.attempts.map((attempt) => attempt.passed)).toEqual([false, true]);
      expect(state.attempts[1]?.signature).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      await cleanup();
    }
  });

  it("shuffles options per attempt and still grades by the quiz file", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      const quiz = await writeQuiz(root);
      const orders = new Set(
        [1, 2, 3, 4, 5, 6].map((attempt) =>
          buildPaper(quiz, "a".repeat(64), attempt)[0]!.options!.map((option) => option.index).join(""),
        ),
      );
      expect(orders.size).toBeGreaterThan(1);
      const paper = buildPaper(quiz, "a".repeat(64), 1);
      expect(buildPaper(quiz, "a".repeat(64), 1)).toEqual(paper);
      expect(JSON.stringify(paper.map(({ id, prompt, options }) => ({ id, prompt, text: options?.map((o) => o.text) })))).not.toContain("passage");
      const order = paper.find((item) => item.id === "q7")!;
      expect(order.options!.map((option) => option.index)).toEqual([1, 0]);
      expect(answersFor(paper, quiz).q7).toBe("B A");
    } finally {
      await cleanup();
    }
  });

  it("needs answers, and rejects answers for unknown questions", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await confirmRead(root, MODULE_ID);
      await writeQuiz(root);
      await lockQuiz(root, MODULE_ID);
      await expect(runQuiz(root, MODULE_ID, {})).rejects.toThrow(/No answers were given/);
      await expect(runQuiz(root, MODULE_ID, { answers: { q99: "A" } })).rejects.toThrow(/not on the paper: q99/);
      expect((await moduleState(root)).attempts).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it("retires a faulty question, records the reason and scores without it", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await confirmRead(root, MODULE_ID);
      const quiz = await writeQuiz(root);
      const locked = await lockQuiz(root, MODULE_ID);
      const retired = await retireQuestion(root, "q3", { reason: "Two readings are possible" });
      expect(retired.moduleId).toBe(MODULE_ID);
      expect(retired.hash).not.toBe(locked.hash);
      const state = await moduleState(root);
      expect(state.quiz?.retired[0]).toMatchObject({
        question_id: "q3",
        reason: "Two readings are possible",
        previous_hash: locked.hash,
      });
      expect(await readFile(sourcePath(root, "quiz.yaml"), "utf8")).toContain("retired: true");

      const result = await takeQuiz(root, quiz, { wrong: ["q1"] });
      expect(result.paper.map((item) => item.id)).not.toContain("q3");
      expect(result).toMatchObject({ exactTotal: 6, exactCorrect: 5, passed: true });
      await expect(retireQuestion(root, "q3", { reason: "again" })).rejects.toThrow(/already retired/);
      await expect(retireQuestion(root, "q99", { reason: "missing" })).rejects.toThrow(/No locked quiz/);
      await expect(retireQuestion(root, "q1", { reason: "  " })).rejects.toThrow(/reason/);
    } finally {
      await cleanup();
    }
  });

  it("invalidates the module when the source changes and recovers when it is restored", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await confirmRead(root, MODULE_ID);
      const quiz = await writeQuiz(root);
      await lockQuiz(root, MODULE_ID);
      const path = sourcePath(root, "source.md");
      const original = await readFile(path, "utf8");
      await writeFile(path, original.replace("12 years", "13 years"), "utf8");
      await expect(runQuiz(root, MODULE_ID, { print: true })).rejects.toThrow(/invalidated/);
      expect(await moduleState(root)).toMatchObject({ status: "invalidated" });
      expect((await moduleState(root)).invalid_reason).toContain("source.md changed");

      await writeFile(path, original, "utf8");
      expect((await takeQuiz(root, quiz)).passed).toBe(true);
      expect((await moduleState(root)).status).toBe("in_progress");
    } finally {
      await cleanup();
    }
  });
});
