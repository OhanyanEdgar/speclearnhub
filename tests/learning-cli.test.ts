import * as clack from "@clack/prompts";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";
import { createBuiltInAdapterRegistry } from "../src/adapters/index.js";
import { LEARNING_COMMAND_TEMPLATES, learningTemplateSet } from "../src/adapters/learning-templates.js";
import { createCli } from "../src/cli.js";
import { initializeLearningRepository } from "../src/init/initialize-learning.js";
import { parseQuiz } from "../src/source/quiz.js";
import {
  answersFor,
  ARTICLE,
  makeRepo,
  MODULE_ID,
  sourcePath,
  takeawayProposal,
  writeProposal,
  writeQuiz,
} from "./learning-helpers.js";

vi.mock("@clack/prompts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clack/prompts")>();
  return { ...actual, outro: vi.fn(), intro: vi.fn() };
});

const BANNED = [
  "sandbox",
  "workspace",
  "chaos",
  "worktree",
  "test_command",
  "test_files",
  "target_files",
  "regression_command",
  "baseline",
  "scratchpad",
];

describe("learning CLI", () => {
  let root: string;
  let cleanup: () => Promise<void>;
  let previousDirectory: string;
  let previousExitCode: typeof process.exitCode;
  let output: string[];

  const run = async (...args: string[]): Promise<{ exitCode: typeof process.exitCode; text: string }> => {
    process.exitCode = undefined;
    output = [];
    await createCli().parseAsync(["node", "speclearn", ...args]);
    return { exitCode: process.exitCode, text: output.join("\n") };
  };

  beforeEach(async () => {
    ({ root, cleanup } = await makeRepo());
    previousDirectory = process.cwd();
    previousExitCode = process.exitCode;
    process.chdir(root);
    output = [];
    const capture = (...parts: unknown[]) => {
      output.push(parts.map(String).join(" "));
    };
    vi.spyOn(console, "log").mockImplementation(capture);
    vi.mocked(clack.outro).mockImplementation(capture);
    vi.spyOn(clack.log, "message").mockImplementation(capture);
    vi.spyOn(clack.log, "error").mockImplementation(capture);
    vi.spyOn(clack.log, "success").mockImplementation(capture);
    vi.spyOn(clack.log, "warning").mockImplementation(capture);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    process.chdir(previousDirectory);
    process.exitCode = previousExitCode;
    await cleanup();
  });

  it("registers the source, quiz and hub commands beside the existing ones", () => {
    const program = createCli();
    const names = program.commands.map((command) => command.name());
    expect(names).toEqual(expect.arrayContaining(["source", "read", "annotate", "quiz", "hub", "start", "verify"]));
    const sub = (name: string) =>
      program.commands.find((command) => command.name() === name)!.commands.map((command) => command.name());
    expect(sub("source")).toEqual(["add"]);
    expect(sub("quiz")).toEqual(["lock", "run", "retire"]);
    expect(sub("hub")).toEqual(["propose", "accept", "reject", "map"]);
  });

  it("takes one article through all six steps", async () => {
    await run("init", "--learning", "--agents", "claude", "--yes");
    await writeFile(join(root, "article.md"), ARTICLE, "utf8");

    // 1. Ingest
    const added = await run("source", "add", "article.md", "--course", "finance", "--id", MODULE_ID);
    expect(added.text).toContain("Added source compound-interest to finance (new learning path)");
    expect((await run("validate", ".speclearn/specs/finance.course.md")).text).toContain("Valid COURSE-SPEC 2.0");
    expect((await run("lint")).exitCode).toBe(0);

    // 2. Read
    const started = await run("start", MODULE_ID);
    expect(started.text).toContain("[source mode]");
    expect(started.text).toContain("Course introduction: show");
    await run("annotate", MODULE_ID, "--quote", "interest on interest", "--comment", "Key idea");
    expect(await readFile(sourcePath(root, "annotations.yaml"), "utf8")).toContain("passage_id: p1");

    // 3. Confirm
    expect((await run("quiz", "lock", MODULE_ID)).exitCode).toBe(1);
    expect((await run("read", MODULE_ID)).exitCode).toBe(1);
    expect((await run("read", MODULE_ID, "--confirm")).text).toContain("confirmed");

    // 4. Test
    const quiz = await writeQuiz(root);
    expect((await run("quiz", "lock", MODULE_ID)).text).toContain("8 questions (7 exact, 1 open)");
    const printed = await run("quiz", "run", MODULE_ID, "--print");
    expect(printed.text).toContain("q1 [choice]");
    expect(printed.text).not.toContain("passage");
    const paper = JSON.parse((await run("quiz", "run", MODULE_ID, "--print", "--json")).text).paper;
    expect(JSON.stringify(paper)).not.toContain("index");

    const answers = join(root, ".speclearn", "sources", MODULE_ID, "answers");
    await mkdir(answers, { recursive: true });
    const sheet = paper.map((question: { id: string; options?: Array<{ label: string; text: string }> }) => ({
      ...question,
      options: question.options?.map((option) => {
        const source = quiz.questions.find((item) => item.id === question.id)!;
        const options = "options" in source ? source.options : [];
        return { ...option, index: options.indexOf(option.text) };
      }),
    }));
    await writeFile(join(answers, "attempt-1.yaml"), stringify(answersFor(sheet, quiz, ["q1", "q2", "q3"])), "utf8");
    const failed = await run("quiz", "run", MODULE_ID, "--answers", join(answers, "attempt-1.yaml"));
    expect(failed.exitCode).toBe(1);
    expect(failed.text).toContain("Not passed: 57% (4/7 exact questions); 80% is needed");
    expect(failed.text).toContain("Re-read: p1 (q1), p2 (q2), p3 (q3)");
    expect(failed.text).not.toContain("accumulated interest");
    expect((await run("hub", "propose", MODULE_ID)).exitCode).toBe(1);

    const second = JSON.parse((await run("quiz", "run", MODULE_ID, "--print", "--json")).text).paper;
    const secondSheet = second.map((question: { id: string; options?: Array<{ label: string; text: string }> }) => ({
      ...question,
      options: question.options?.map((option) => {
        const source = quiz.questions.find((item) => item.id === question.id)!;
        const options = "options" in source ? source.options : [];
        return { ...option, index: options.indexOf(option.text) };
      }),
    }));
    await writeFile(join(answers, "attempt-2.yaml"), stringify(answersFor(secondSheet, quiz)), "utf8");
    const passed = await run("quiz", "run", MODULE_ID, "--answers", join(answers, "attempt-2.yaml"));
    expect(passed.exitCode).toBeUndefined();
    expect(passed.text).toContain("Passed: 100% (7/7 exact questions)");
    expect(passed.text).toContain("q8 (open, not counted): 1 of 2 rubric point(s) met");

    // 5. Collect
    await writeProposal(root, "interest-on-interest", takeawayProposal());
    await writeProposal(root, "second", takeawayProposal({ id: "second" }));
    expect((await run("hub", "propose", MODULE_ID)).text).toContain("ready  takeaway interest-on-interest");

    // 6. Hub
    const accepted = await run("hub", "accept", "interest-on-interest", "--module", MODULE_ID);
    expect(accepted.text).toContain("Accepted takeaway interest-on-interest");
    expect(accepted.text).toContain("1 proposed record(s) still waiting");
    expect((await run("hub", "reject", "second")).text).toContain("compound-interest is learned");
    expect((await run("hub", "map", "personal-finance")).text).toContain("root((Personal finance))");

    const status = await run("status");
    expect(status.text).toContain("100% (1/1 learned)");
    expect(status.text).toContain("compound-interest: completed · learned");
    expect((await run("list")).text).toContain("finance — Finance (1 learned, 0 skipped of 1)");
    expect((await run("verify", "--all")).exitCode).toBeUndefined();
    expect((await run("verify", MODULE_ID)).text).toContain("speclearn quiz run");
    expect((await run("skip", MODULE_ID)).text).toContain("already learned");
  });

  it("keeps code courses and learning paths in separate repositories", async () => {
    await run("init", "--learning", "--yes");
    await writeFile(
      join(root, "code.course.yaml"),
      `schema_version: "1.0"\nid: code\ntitle: Code\nauthor: T\ntier: personal\nlevel: beginner\nestimated_hours: 1\nmodules:\n  - id: one\n    title: One\n    universal_concepts: [Testing]\n    arch_context: [App]\n    verification:\n      test_command: "true"\n      rubric_checks: [Works]\n`,
      "utf8",
    );
    const refused = await run("start", "code.course.yaml");
    expect(refused.exitCode).toBe(1);
    expect(refused.text).toContain("code courses cannot be started here");
    expect(JSON.parse(await readFile(join(root, ".speclearn", "state", "progress.json"), "utf8")).schema_version).toBe("2.0");
    expect((await run("start", MODULE_ID, "--worktree")).exitCode).toBe(1);
  });

  it("refuses learning commands in a repository with code-course progress", async () => {
    await mkdir(join(root, ".speclearn", "state"), { recursive: true });
    const state = JSON.stringify({ courses: { legacy: { modules: [] } } });
    await writeFile(join(root, ".speclearn", "state", "progress.json"), state, "utf8");
    await writeFile(join(root, "article.md"), ARTICLE, "utf8");
    const added = await run("source", "add", "article.md", "--course", "finance");
    expect(added.exitCode).toBe(1);
    expect(added.text).toContain("code-course progress");
    expect((await run("init", "--learning", "--yes")).exitCode).toBe(1);
    expect(await readFile(join(root, ".speclearn", "state", "progress.json"), "utf8")).toBe(state);
    await expect(stat(join(root, "hub"))).rejects.toThrow();
  });

  it("reports schema and lint problems of a learning path", async () => {
    const file = join(root, ".speclearn", "specs", "path.course.md");
    await writeFile(
      file,
      `---\nschema_version: "2.0"\nid: path\ntitle: Path\nmode: hub\nmodules:\n  - id: one\n    title: One\n    source: sources/one\n---\n`,
      "utf8",
    );
    const invalid = await run("validate", file);
    expect(invalid.exitCode).toBe(1);
    expect(invalid.text).toContain("mode");
    expect((await run("lint", file)).text).toContain("lint.course.invalid_spec");

    await writeFile(
      file,
      `---\nschema_version: "2.0"\nid: path\ntitle: Path\nmodules:\n  - id: one\n    title: One\n    prerequisites: [two]\n    source: sources/one\n  - id: two\n    title: Two\n    source: sources/two\n---\n`,
      "utf8",
    );
    const linted = await run("lint", "path", "--json");
    const report = JSON.parse(linted.text);
    expect(report.exitCode).toBe(0);
    expect(report.diagnostics.map((entry: { rule: string }) => entry.rule)).toEqual(
      expect.arrayContaining(["lint.module.prerequisite_order", "lint.source.not_ingested"]),
    );
    expect((await run("lint", "path", "--strict")).exitCode).toBe(1);
  });
});

describe("learning templates and adapters", () => {
  it("gives every adapter the ten learning commands and the mentor rules", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await initializeLearningRepository({
        projectRoot: root,
        agents: ["claude", "copilot", "antigravity", "cursor", "generic"],
      });
      const commands = Object.keys(LEARNING_COMMAND_TEMPLATES);
      expect(commands).toEqual(["propose", "ingest", "pretest", "start", "explain", "read", "verify", "collect", "map", "status"]);
      expect((await readdir(join(root, ".claude", "commands", "slx"))).sort()).toEqual(
        commands.map((name) => `${name}.md`).sort(),
      );
      for (const name of commands) {
        const template = LEARNING_COMMAND_TEMPLATES[name as keyof typeof LEARNING_COMMAND_TEMPLATES];
        expect(await readFile(join(root, ".github", "prompts", `slx-${name}.prompt.md`), "utf8")).toBe(template);
        expect(await readFile(join(root, ".gemini", "commands", `slx-${name}.md`), "utf8")).toBe(template);
        const skill = await readFile(join(root, ".agents", "skills", `slx-${name}`, "SKILL.md"), "utf8");
        expect(skill).toContain(`name: slx-${name}`);
        expect(skill).toContain(template);
        expect(template).toMatch(/\*\*(Source|Hub) mode\*\*/);
        expect(template).toContain("Never read or write files under `.speclearn/state/`");
      }
      const cursor = await readFile(join(root, ".cursor", "rules", "speclearn.mdc"), "utf8");
      expect(cursor).toContain("# /slx:collect");
      for (const file of ["CLAUDE.md", "AGENTS.md", "ANTIGRAVITY.md", join(".github", "copilot-instructions.md")]) {
        const text = await readFile(join(root, file), "utf8");
        expect(text).toContain("Only `speclearn hub accept` adds a record to the Hub");
        expect(text).not.toContain("/slx:recap");
      }

      const verify = LEARNING_COMMAND_TEMPLATES.verify;
      expect(verify).toContain("Never print questions or answers in the chat before the lock");
      expect(verify).toContain("Do not reveal the correct answers");
      expect(LEARNING_COMMAND_TEMPLATES.start).toContain("Ask one focused question at a time");
      expect(LEARNING_COMMAND_TEMPLATES.collect).toContain("3 to 7 takeaways");
      expect(LEARNING_COMMAND_TEMPLATES.read).toContain("Only on the learner's explicit statement");
    } finally {
      await cleanup();
    }
  });

  it("sets up folders, the 2.0 schema and ignore rules, and is safe to repeat", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await writeFile(join(root, ".gitignore"), "node_modules/\n", "utf8");
      await initializeLearningRepository({ projectRoot: root, agents: [] });
      await initializeLearningRepository({ projectRoot: root, agents: [] });
      const ignore = (await readFile(join(root, ".gitignore"), "utf8")).split("\n");
      expect(ignore.filter((line) => line === ".speclearn/sources/")).toHaveLength(1);
      expect(ignore.filter((line) => line === ".speclearn/state/")).toHaveLength(1);
      expect(ignore).toContain("node_modules/");
      expect(ignore).not.toContain("hub/");
      expect(await readFile(join(root, ".speclearn", "course-spec.v2.schema.json"), "utf8")).toBe(
        await readFile(join(process.cwd(), "schemas", "course-spec.v2.schema.json"), "utf8"),
      );
      expect(await readFile(join(root, "hub", "INDEX.md"), "utf8")).toContain("No records yet");
      await expect(stat(join(root, ".speclearn", "sources"))).resolves.toBeDefined();
      await expect(
        initializeLearningRepository({ projectRoot: root, agents: ["unknown"] }),
      ).rejects.toThrow(/Unsupported agent/);
    } finally {
      await cleanup();
    }
  });

  it("leaves the default template set of every adapter unchanged", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await createBuiltInAdapterRegistry().get("claude")!.apply(root);
      expect((await readdir(join(root, ".claude", "commands", "slx"))).sort()).toEqual([
        "explain.md",
        "propose.md",
        "recap.md",
        "start.md",
        "status.md",
        "verify.md",
      ]);
      expect(Object.keys(learningTemplateSet.commands)).not.toContain("recap");
    } finally {
      await cleanup();
    }
  });

  it("uses no code-course vocabulary in the new code and templates", async () => {
    const files: string[] = [];
    const walk = async (directory: string): Promise<void> => {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) await walk(path);
        else files.push(path);
      }
    };
    const source = join(process.cwd(), "src");
    for (const folder of ["learning", "source", "hub"]) await walk(join(source, folder));
    files.push(
      join(source, "schema", "course-spec-v2.ts"),
      join(source, "adapters", "learning-templates.ts"),
      join(source, "init", "initialize-learning.ts"),
      join(process.cwd(), "schemas", "course-spec.v2.schema.json"),
    );
    const hits: string[] = [];
    for (const file of files) {
      const text = (await readFile(file, "utf8")).toLowerCase();
      for (const word of BANNED) {
        if (text.includes(word)) hits.push(`${file}: ${word}`);
      }
    }
    expect(hits).toEqual([]);
    expect(files.length).toBeGreaterThan(20);
  });

  it("parses the quiz example from the templates", () => {
    const block = /```yaml\n(module: <module-id>[\s\S]*?)```/.exec(LEARNING_COMMAND_TEMPLATES.verify)?.[1];
    expect(block).toBeDefined();
    const quiz = parseQuiz(block!.replace("<content_hash from meta.yaml>", "a".repeat(64)));
    expect(quiz.questions.map((question) => question.type)).toEqual(["choice", "true_false", "order", "number", "open"]);
  });
});
