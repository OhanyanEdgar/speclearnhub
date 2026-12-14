import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acceptRecord, CollectError, drawMap, proposeRecords, rejectRecord } from "../src/hub/collect.js";
import { parseRecord, RecordError } from "../src/hub/records.js";
import { auditLearning } from "../src/learning/audit.js";
import { readLearningStore, statePath } from "../src/learning/state.js";
import { lockQuiz } from "../src/source/quiz.js";
import { confirmRead } from "../src/source/reading.js";
import {
  COURSE_ID,
  ingest,
  makeRepo,
  MODULE_ID,
  record,
  SECOND_ARTICLE,
  sourcePath,
  takeawayProposal,
  takeQuiz,
  writeProposal,
  writeQuiz,
} from "./learning-helpers.js";

const SECOND = "saving-early";

async function pass(root: string, sourceId = MODULE_ID): Promise<void> {
  await confirmRead(root, sourceId);
  const quiz = await writeQuiz(
    root,
    sourceId === MODULE_ID
      ? undefined
      : (data) => {
          data.questions = [
            {
              id: "s1",
              type: "number",
              prompt: "Which number does the rule divide?",
              answer: 72,
              passage_id: "p1",
              passage: "dividing 72 by the yearly rate",
            },
            {
              id: "s2",
              type: "true_false",
              prompt: "An emergency fund comes before investing.",
              answer: true,
              passage_id: "p2",
              passage: "comes before any investing",
            },
          ];
        },
    sourceId,
  );
  await lockQuiz(root, sourceId);
  expect((await takeQuiz(root, quiz, { moduleId: sourceId })).passed).toBe(true);
}

async function ingestSecond(root: string): Promise<void> {
  await ingest(root, { text: SECOND_ARTICLE, id: SECOND, file: "second.md" });
  const file = join(root, ".speclearn", "specs", "finance.course.md");
  await writeFile(
    file,
    (await readFile(file, "utf8")).replace(
      /(source: sources\/saving-early\n\s+verification:\n\s+pass_score: 0\.8\n\s+min_questions: )8/,
      "$12",
    ),
    "utf8",
  );
}

const term = record(
  {
    id: "apr",
    type: "term",
    title: "APR",
    subject: "personal-finance",
    topics: ["compound-interest"],
    source: MODULE_ID,
    passage_id: "p6",
    passage: "APR is the annual percentage rate",
  },
  "**APR**: the yearly cost of borrowing, without compounding.",
);
const fact = (source: string, passageId: string, passage: string) =>
  record(
    {
      id: "rule-of-72",
      type: "fact",
      title: "Rule of 72",
      subject: "personal-finance",
      topics: source === MODULE_ID ? ["compound-interest"] : ["saving"],
      sources: [source],
      passages: [{ source, passage_id: passageId, passage }],
    },
    "Dividing 72 by the yearly rate gives the approximate years to double.",
  );
const author = record(
  { id: "jane-example", type: "author", subject: "personal-finance", topics: ["compound-interest"], sources: [MODULE_ID] },
  "Jane Example\n\nWrites plain-language guides to saving.",
);
const card = record(
  { id: MODULE_ID, type: "source", subject: "personal-finance", topics: ["compound-interest"], author: "jane-example", kind: "article" },
  "How compound interest works\n\nWhy interest on interest makes time the main factor in saving.",
);

async function proposeAll(root: string): Promise<void> {
  await writeProposal(root, "interest-on-interest", takeawayProposal());
  await writeProposal(root, "apr", term);
  await writeProposal(root, "rule-of-72", fact(MODULE_ID, "p2", "Divide 72 by the annual interest rate"));
  await writeProposal(root, "jane-example", author);
  await writeProposal(root, "source-card", card);
}

describe("hub records", () => {
  it("names the missing subject, topic or passage", () => {
    const missing = (() => {
      try {
        parseRecord(
          record({ id: "x", type: "takeaway", source: MODULE_ID, topics: [] }, "Claim.\n\nWhen to apply: now."),
          "proposed/x.md",
        );
      } catch (error) {
        return error instanceof RecordError ? error.problems.join("\n") : "";
      }
      return "";
    })();
    expect(missing).toContain("subject");
    expect(missing).toContain("topics: A record needs at least one topic");
    expect(missing).toContain("passage_id");
    expect(missing).toContain("passage:");
  });

  it("needs the line on when to apply a takeaway", () => {
    expect(() => parseRecord(takeawayProposal({}, "Just a claim."), "x")).toThrow(RecordError);
    expect(() => parseRecord(record({ type: "summary" }, "text"), "x")).toThrow(/not a record/);
  });
});

describe("hub mode: collect", () => {
  it("refuses to propose or accept before the quiz is passed", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await writeProposal(root, "interest-on-interest", takeawayProposal());
      await expect(proposeRecords(root, MODULE_ID)).rejects.toThrow(/only after the quiz/);
      await expect(acceptRecord(root, "interest-on-interest")).rejects.toThrow(/no passing quiz result/);
      await expect(stat(join(root, "hub", "takeaways", "interest-on-interest.md"))).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });

  it("checks proposals without writing to the Hub", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await pass(root);
      await proposeAll(root);
      await writeProposal(root, "no-passage", takeawayProposal({ id: "no-passage", passage: "words that are not there" }));
      await writeProposal(root, "wrong-source", takeawayProposal({ id: "wrong-source", source: "another-source" }));
      await writeProposal(root, "broken", "no frontmatter here");
      const result = await proposeRecords(root, MODULE_ID);
      const byFile = Object.fromEntries(result.proposals.map((item) => [item.file, item]));
      expect(byFile["proposed/interest-on-interest.md"]).toMatchObject({ action: "create", problems: [] });
      expect(byFile["proposed/no-passage.md"]?.problems.join()).toContain("not in p1");
      expect(byFile["proposed/wrong-source.md"]?.problems.join()).toContain('must be "compound-interest"');
      expect(byFile["proposed/broken.md"]?.action).toBe("blocked");
      expect(result.counts).toMatchObject({ takeaway: 3, term: 1, fact: 1, author: 1, source: 1 });
      await expect(stat(join(root, "hub", "takeaways"))).rejects.toThrow();
      await expect(acceptRecord(root, "no-passage")).rejects.toBeInstanceOf(CollectError);
    } finally {
      await cleanup();
    }
  });

  it("promotes the five record types, redraws the index and map, and marks the source learned", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await pass(root);
      await proposeAll(root);
      await writeProposal(root, "weak", takeawayProposal({ id: "weak" }));

      const first = await acceptRecord(root, "interest-on-interest", { now: new Date("2026-12-12T10:00:00Z") });
      expect(first).toMatchObject({ type: "takeaway", merged: false, waiting: 5, learned: false, subject: "personal-finance" });
      const saved = await readFile(join(root, "hub", "takeaways", "interest-on-interest.md"), "utf8");
      expect(saved).toContain("accepted_at: 2026-12-12");
      expect(saved).toContain("status: active");
      expect(saved).toContain("topics: [compound-interest, saving]");
      expect(saved).toContain("When to apply:");
      await expect(stat(sourcePath(root, "proposed/interest-on-interest.md"))).rejects.toThrow();

      await acceptRecord(root, "apr");
      await acceptRecord(root, "rule-of-72");
      await acceptRecord(root, "jane-example");
      const cardResult = await acceptRecord(root, MODULE_ID);
      expect(cardResult).toMatchObject({ type: "source", waiting: 1, learned: false });
      const rejected = await rejectRecord(root, "weak");
      expect(rejected).toMatchObject({ waiting: 0, learned: true });

      const index = await readFile(join(root, "hub", "INDEX.md"), "utf8");
      expect(index).toContain("5 active record(s) in 1 subject(s)");
      expect(index).toContain("- Takeaway: [Interest on interest](takeaways/interest-on-interest.md)");
      expect(index).toContain("- Fact: [Rule of 72](facts/rule-of-72.md) (single-source)");
      expect(index).toContain("- [Jane Example](authors/jane-example.md)");
      expect(index).not.toContain("weak");

      const map = await drawMap(root, "personal-finance");
      expect(map.map).toContain("```mermaid\nmindmap\n  root((Personal finance))\n    Compound interest\n      Terms\n        APR\n      Facts\n        Rule of 72\n      Takeaways\n        Interest on interest\n    Saving\n      Takeaways\n        Interest on interest\n    Authors\n      Jane Example\n    Sources\n      How compound interest works\n```");
      await expect(drawMap(root, "cooking")).rejects.toThrow(/no active record.*personal-finance/);

      const state = (await readLearningStore(root)).courses[COURSE_ID]!.modules[0]!;
      expect(state).toMatchObject({ step: "learned", status: "completed" });
      expect(state.accepted.map((item) => item.type)).toEqual(["takeaway", "term", "fact", "author", "source"]);
      expect(state.rejected).toHaveLength(1);
      expect((await auditLearning(root)).exitCode).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it("corroborates a fact from a second source and refuses other duplicates", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await pass(root);
      await writeProposal(root, "rule-of-72", fact(MODULE_ID, "p2", "Divide 72 by the annual interest rate"));
      await writeProposal(root, "interest-on-interest", takeawayProposal());
      await acceptRecord(root, "rule-of-72");
      await acceptRecord(root, "interest-on-interest");

      await ingestSecond(root);
      await pass(root, SECOND);
      await writeProposal(root, "rule-of-72", fact(SECOND, "p1", "dividing 72 by the yearly rate"), SECOND);
      await writeProposal(
        root,
        "interest-on-interest",
        takeawayProposal({ source: SECOND, passage: "Automatic transfers on payday", passage_id: "p3" }),
        SECOND,
      );
      const proposed = await proposeRecords(root, SECOND);
      expect(proposed.proposals.find((item) => item.file.endsWith("rule-of-72.md"))?.action).toBe("merge");
      expect(proposed.proposals.find((item) => item.file.endsWith("interest-on-interest.md"))?.problems.join()).toContain("already in the Hub");

      const merged = await acceptRecord(root, "rule-of-72");
      expect(merged.moduleId).toBe(SECOND);
      expect(merged.merged).toBe(true);
      const text = await readFile(join(root, "hub", "facts", "rule-of-72.md"), "utf8");
      expect(text).toContain("support: corroborated");
      expect(text).toContain("sources: [compound-interest, saving-early]");
      expect(text).toContain("topics: [compound-interest, saving]");
      await expect(acceptRecord(root, "interest-on-interest", { moduleId: SECOND })).rejects.toThrow(/was not accepted/);
    } finally {
      await cleanup();
    }
  });

  it("links conflicts both ways and marks a superseded record", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await pass(root);
      await writeProposal(root, "interest-on-interest", takeawayProposal());
      await acceptRecord(root, "interest-on-interest");
      await writeProposal(
        root,
        "rate-first",
        takeawayProposal({ id: "rate-first", title: "Rate first", conflicts_with: ["interest-on-interest"], passage_id: "p5", passage: "time, not the rate" }),
      );
      await writeProposal(root, "unknown-link", takeawayProposal({ id: "unknown-link", related: ["nowhere"] }));
      await expect(acceptRecord(root, "unknown-link")).rejects.toThrow(/was not accepted/);
      await acceptRecord(root, "rate-first");
      expect(await readFile(join(root, "hub", "takeaways", "interest-on-interest.md"), "utf8")).toContain(
        "conflicts_with: [rate-first]",
      );

      await writeProposal(
        root,
        "time-first",
        takeawayProposal({ id: "time-first", title: "Time first", supersedes: ["rate-first"], passage_id: "p5", passage: "time, not the rate" }),
      );
      await acceptRecord(root, "time-first");
      expect(await readFile(join(root, "hub", "takeaways", "rate-first.md"), "utf8")).toContain("status: superseded");
      const index = await readFile(join(root, "hub", "INDEX.md"), "utf8");
      expect(index).toContain("Time first");
      expect(index).not.toContain("Rate first");
    } finally {
      await cleanup();
    }
  });

  it("audits recorded results and reports what no longer matches", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await pass(root);
      await writeProposal(root, "interest-on-interest", takeawayProposal());
      await acceptRecord(root, "interest-on-interest");
      expect((await auditLearning(root)).exitCode).toBe(0);

      await writeFile(join(root, "hub", "INDEX.md"), "# edited by hand\n", "utf8");
      const edited = await auditLearning(root);
      expect(edited.hubProblems.join()).toContain("INDEX.md is out of date");
      await drawMap(root, "personal-finance");

      await rm(join(root, "hub", "takeaways", "interest-on-interest.md"));
      const missing = await auditLearning(root);
      expect(missing.modules[0]).toMatchObject({ outcome: "invalidated" });
      expect(missing.modules[0]?.reasons.join()).toContain("missing from the Hub");
      expect(missing.exitCode).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it("catches a quiz result that was edited together with its checksum", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await confirmRead(root, MODULE_ID);
      const quiz = await writeQuiz(root);
      await lockQuiz(root, MODULE_ID);
      await takeQuiz(root, quiz, { wrong: ["q1", "q2", "q3"] });
      const raw = JSON.parse(await readFile(statePath(root), "utf8"));
      raw.courses[COURSE_ID].modules[0].attempts[0].passed = true;
      await writeFile(statePath(root), JSON.stringify(raw), "utf8");
      const audit = await auditLearning(root);
      expect(audit.modules[0]?.outcome).toBe("invalidated");
      await expect(proposeRecords(root, MODULE_ID)).rejects.toThrow(/only after the quiz/);
    } finally {
      await cleanup();
    }
  });
});
