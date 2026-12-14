import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseYaml, stringify } from "yaml";
import { addSource, type AddSourceResult } from "../src/source/ingest.js";
import { parseQuiz, runQuiz, type Answers, type PaperQuestion, type Quiz } from "../src/source/quiz.js";

export const ARTICLE = `---
title: How compound interest works
author: Jane Example
---
# How compound interest works

Compound interest is interest calculated on the initial principal and also on the accumulated interest of previous periods. It is often described as interest on interest.

## The rule of 72

The rule of 72 is a quick way to estimate how long an investment takes to double. Divide 72 by the annual interest rate to get the number of years.

- At 6% a year, money doubles in about 12 years.
- At 9% a year, money doubles in about 8 years.

## Why time matters

Because growth builds on earlier growth, starting early matters more than the amount saved each month. A saver who starts ten years earlier can end with more money while contributing less.

> The most powerful force in saving is time, not the rate.

APR is the annual percentage rate: the yearly cost of borrowing without compounding. APY includes compounding and is therefore higher than APR for the same loan.
`;

export const SECOND_ARTICLE = `# Saving early

The rule of 72 says that dividing 72 by the yearly rate gives the years needed to double a sum. It is an estimate that works best for rates between 6% and 10%.

An emergency fund of three to six months of expenses comes before any investing. Without it, one surprise bill forces a sale at a bad time.

Automatic transfers on payday remove the monthly decision to save, which is why they raise the amount people keep.
`;

export const COURSE_ID = "finance";
export const MODULE_ID = "compound-interest";

export async function makeRepo(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), "speclearn-learning-"));
  await mkdir(join(root, ".speclearn", "specs"), { recursive: true });
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

export async function ingest(
  root: string,
  options: { text?: string; id?: string; file?: string } = {},
): Promise<AddSourceResult> {
  const file = join(root, options.file ?? "article.md");
  await writeFile(file, options.text ?? ARTICLE, "utf8");
  return addSource(root, file, { courseId: COURSE_ID, id: options.id ?? MODULE_ID });
}

export function sourcePath(root: string, name: string, sourceId = MODULE_ID): string {
  return join(root, ".speclearn", "sources", sourceId, name);
}

export async function sourceHash(root: string, sourceId = MODULE_ID): Promise<string> {
  const meta = parseYaml(await readFile(sourcePath(root, "meta.yaml", sourceId), "utf8")) as {
    content_hash: string;
  };
  return meta.content_hash;
}

/** Eight questions on ARTICLE: seven exact, one open. */
export function quizData(hash: string, moduleId = MODULE_ID): Record<string, unknown> {
  return {
    module: moduleId,
    source_hash: hash,
    questions: [
      {
        id: "q1",
        type: "choice",
        prompt: "What is compound interest calculated on?",
        options: ["Only the principal", "The principal and accumulated interest", "Only fees", "Inflation"],
        answer: 1,
        passage_id: "p1",
        passage: "interest calculated on the initial principal and also on the accumulated interest",
      },
      {
        id: "q2",
        type: "true_false",
        prompt: "The rule of 72 gives an exact doubling time.",
        answer: false,
        passage_id: "p2",
        passage: "a quick way to estimate how long an investment takes to double",
      },
      {
        id: "q3",
        type: "number",
        prompt: "At 6% a year, in about how many years does money double?",
        answer: 12,
        passage_id: "p3",
        passage: "At 6% a year, money doubles in about 12 years.",
      },
      {
        id: "q4",
        type: "number",
        prompt: "Which number is divided by the annual rate?",
        answer: 72,
        passage_id: "p2",
        passage: "Divide 72 by the annual interest rate",
      },
      {
        id: "q5",
        type: "choice",
        prompt: "What matters more than the amount saved each month?",
        options: ["Starting early", "The bank", "The currency"],
        answer: 0,
        passage_id: "p4",
        passage: "starting early matters more than the amount saved each month",
      },
      {
        id: "q6",
        type: "true_false",
        prompt: "APY is higher than APR for the same loan.",
        answer: true,
        passage_id: "p6",
        passage: "APY includes compounding and is therefore higher than APR for the same loan",
      },
      {
        id: "q7",
        type: "order",
        prompt: "Order these by doubling time, shortest first.",
        options: ["9% a year", "6% a year"],
        answer: [0, 1],
        passage_id: "p3",
        passage: "At 9% a year, money doubles in about 8 years.",
      },
      {
        id: "q8",
        type: "open",
        prompt: "Explain in your own words why time matters.",
        rubric: ["Growth builds on earlier growth", "Starting early beats saving more"],
        passage_id: "p4",
        passage: "Because growth builds on earlier growth",
      },
    ],
  };
}

export async function writeQuiz(
  root: string,
  change: (data: Record<string, unknown>) => void = () => {},
  sourceId = MODULE_ID,
  moduleId = sourceId,
): Promise<Quiz> {
  const data = quizData(await sourceHash(root, sourceId), moduleId);
  change(data);
  const text = stringify(data);
  await writeFile(sourcePath(root, "quiz.yaml", sourceId), text, "utf8");
  return parseQuiz(text);
}

/** Answers for a printed paper. `wrong` lists question ids to answer incorrectly. */
export function answersFor(paper: PaperQuestion[], quiz: Quiz, wrong: string[] = []): Answers {
  const answers: Answers = {};
  for (const sheet of paper) {
    const question = quiz.questions.find((item) => item.id === sheet.id)!;
    const miss = wrong.includes(sheet.id);
    if (question.type === "choice") {
      const option = sheet.options!.find((item) => (item.index === question.answer) !== miss)!;
      answers[sheet.id] = option.label;
    } else if (question.type === "true_false") {
      answers[sheet.id] = miss ? !question.answer : question.answer;
    } else if (question.type === "number") {
      answers[sheet.id] = miss ? question.answer + 1 : question.answer;
    } else if (question.type === "order") {
      const labels = question.answer.map(
        (index) => sheet.options!.find((item) => item.index === index)!.label,
      );
      answers[sheet.id] = (miss ? [...labels].reverse() : labels).join(" ");
    } else {
      answers[sheet.id] = { answer: "Growth builds on growth.", met: [1] };
    }
  }
  return answers;
}

export async function takeQuiz(
  root: string,
  quiz: Quiz,
  options: { wrong?: string[]; pretest?: boolean; moduleId?: string } = {},
) {
  const moduleId = options.moduleId ?? MODULE_ID;
  const printed = await runQuiz(root, moduleId, { print: true, pretest: options.pretest });
  return runQuiz(root, moduleId, {
    pretest: options.pretest,
    answers: answersFor(printed.paper, quiz, options.wrong),
  });
}

export function takeawayProposal(overrides: Record<string, unknown> = {}, body?: string): string {
  const data = {
    id: "interest-on-interest",
    type: "takeaway",
    title: "Interest on interest",
    subject: "personal-finance",
    topics: ["compound-interest", "saving"],
    source: MODULE_ID,
    author: "jane-example",
    passage_id: "p1",
    passage: "It is often described as interest on interest.",
    ...overrides,
  };
  return `---\n${stringify(data)}---\n${body ?? "Interest earns interest, so growth speeds up over time.\n\nWhen to apply: when comparing a savings account with a one-off payout."}\n`;
}

export async function writeProposal(
  root: string,
  name: string,
  text: string,
  sourceId = MODULE_ID,
): Promise<void> {
  const folder = sourcePath(root, "proposed", sourceId);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, `${name}.md`), text, "utf8");
}

export function record(data: Record<string, unknown>, body: string): string {
  return `---\n${stringify(data)}---\n${body}\n`;
}
