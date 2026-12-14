import { mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadLearningCourse } from "../src/learning/course-file.js";
import { modeOf, ScopedFiles, ScopeError } from "../src/learning/modes.js";
import {
  detectRepositoryKind,
  readLearningStore,
  RepositoryKindError,
  statePath,
} from "../src/learning/state.js";
import { htmlToMarkdown } from "../src/source/convert.js";
import { addSource, SourceCollisionError } from "../src/source/ingest.js";
import { annotate, confirmRead, skipModule, startModule } from "../src/source/reading.js";
import { ARTICLE, COURSE_ID, ingest, makeRepo, MODULE_ID, SECOND_ARTICLE, sourcePath } from "./learning-helpers.js";

const HTML = `<!doctype html><html><head><title>Rule of 72 - Example Site</title>
<meta name="author" content="Jane Example"></head><body>
<nav><a href="/">Home</a><a href="/about">About</a></nav>
<article><h1>Rule of 72</h1>
<p>The rule of 72 is a quick way to estimate how long an investment takes to double at a fixed annual rate of return.</p>
<p>Divide 72 by the annual rate. At 6% a year the result is 12 years, and at 9% it is 8 years, which is close to the exact figures.</p>
<h2>Limits</h2>
<p>The estimate is most accurate for rates between 6% and 10%. Outside that range the error grows and other divisors work better.</p>
<table><tr><th>Rate</th><th>Years</th></tr><tr><td>6%</td><td>12</td></tr></table>
<script>track("visit")</script></article>
<footer>Copyright Example Site</footer></body></html>`;

describe("source mode: scope", () => {
  it("maps every command to exactly one mode", () => {
    expect(modeOf("source add")).toBe("source");
    expect(modeOf("quiz run")).toBe("source");
    expect(modeOf("hub accept")).toBe("hub");
    expect(modeOf("hub map")).toBe("hub");
  });

  it("refuses writes outside the scope and through links", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      const scope = new ScopedFiles("source", join(root, "inside"));
      await scope.write("note.md", "kept");
      await expect(scope.write("../outside.md", "x")).rejects.toBeInstanceOf(ScopeError);
      await expect(scope.write(join(root, "absolute.md"), "x")).rejects.toBeInstanceOf(ScopeError);
      await expect(scope.remove(".")).rejects.toBeInstanceOf(ScopeError);

      await mkdir(join(root, "elsewhere"));
      await symlink(join(root, "elsewhere"), join(root, "inside", "link"));
      await expect(scope.write("link/escaped.md", "x")).rejects.toBeInstanceOf(ScopeError);
      await expect(stat(join(root, "elsewhere", "escaped.md"))).rejects.toThrow();
      expect(await scope.read("note.md")).toBe("kept");
    } finally {
      await cleanup();
    }
  });
});

describe("source mode: ingest", () => {
  it("saves a numbered private copy, metadata, a course module and the ingested step", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      const result = await ingest(root);
      expect(result).toMatchObject({
        sourceId: MODULE_ID,
        moduleId: MODULE_ID,
        courseId: COURSE_ID,
        courseCreated: true,
        moduleCreated: true,
        passages: 6,
      });
      const copy = await readFile(sourcePath(root, "source.md"), "utf8");
      expect(copy).toContain("[p1]\n\nCompound interest is interest");
      expect(copy).not.toContain("author: Jane Example");
      const meta = await readFile(sourcePath(root, "meta.yaml"), "utf8");
      expect(meta).toContain("id: compound-interest");
      expect(meta).toContain("author: Jane Example");
      expect(meta).toContain("file: article.md");
      expect(meta).toMatch(/content_hash: [a-f0-9]{64}/);

      const { course } = await loadLearningCourse(join(root, ".speclearn", "specs", "finance.course.md"));
      expect(course.modules[0]).toMatchObject({ id: MODULE_ID, source: "sources/compound-interest" });
      const store = await readLearningStore(root);
      expect(store.courses[COURSE_ID]?.modules[0]).toMatchObject({ status: "available", step: "ingested" });
    } finally {
      await cleanup();
    }
  });

  it("extracts the article from a web page and drops navigation and scripts", async () => {
    const converted = htmlToMarkdown(HTML);
    expect(converted.title).toContain("Rule of 72");
    expect(converted.markdown).toContain("Divide 72 by the annual rate");
    expect(converted.markdown).toContain("| Rate | Years |");
    expect(converted.markdown).not.toContain("track(");
    expect(converted.markdown).not.toContain("Copyright Example Site");
  });

  it("fetches a URL without sending anything but the address", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      const calls: Array<{ url: string; agent: string | null }> = [];
      const fetcher = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        calls.push({ url: String(input), agent: new Headers(init?.headers).get("user-agent") });
        return new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
      }) as typeof fetch;
      const result = await addSource(root, "https://example.com/rule-of-72", {
        courseId: COURSE_ID,
        id: "rule-of-72",
        fetcher,
      });
      expect(result.passages).toBeGreaterThanOrEqual(3);
      expect(calls).toEqual([{ url: "https://example.com/rule-of-72", agent: "speclearn" }]);
      expect(await readFile(sourcePath(root, "meta.yaml", "rule-of-72"), "utf8")).toContain(
        "url: https://example.com/rule-of-72",
      );
      await expect(
        addSource(root, "https://example.com/rule-of-72", { courseId: COURSE_ID, id: "again", fetcher }),
      ).rejects.toBeInstanceOf(SourceCollisionError);
    } finally {
      await cleanup();
    }
  });

  it("refuses a duplicate id or a text that was already ingested, and writes nothing", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await expect(ingest(root)).rejects.toThrow(/already exists/);
      await expect(ingest(root, { id: "same-text" })).rejects.toThrow(/already ingested as "compound-interest"/);
      await expect(stat(sourcePath(root, "source.md", "same-text"))).rejects.toThrow();
      const { course } = await loadLearningCourse(join(root, ".speclearn", "specs", "finance.course.md"));
      expect(course.modules).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it("appends to an existing path and fills a module that was planned first", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await writeFile(
        join(root, ".speclearn", "specs", "finance.course.md"),
        `---\nschema_version: "2.0"\nid: finance\ntitle: Finance\nmodules:\n  # planned by the mentor\n  - id: interest\n    title: Interest\n    source: sources/compound-interest\n---\n\n# Finance\n\nGoal: basics.\n`,
        "utf8",
      );
      const linked = await ingest(root);
      expect(linked).toMatchObject({ moduleId: "interest", moduleCreated: false, courseCreated: false });

      const appended = await ingest(root, { text: SECOND_ARTICLE, id: "saving-early", file: "second.md" });
      expect(appended.moduleCreated).toBe(true);
      const text = await readFile(join(root, ".speclearn", "specs", "finance.course.md"), "utf8");
      expect(text).toContain("# planned by the mentor");
      expect(text).toContain("Goal: basics.");
      expect(text).toContain("source: sources/saving-early");
    } finally {
      await cleanup();
    }
  });

  it("needs a course, enough text and a supported file type", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await writeFile(join(root, "article.md"), ARTICLE, "utf8");
      await writeFile(join(root, "short.md"), "# Short\n\nToo short.\n", "utf8");
      await writeFile(join(root, "paper.pdf"), "%PDF", "utf8");
      await expect(addSource(root, join(root, "article.md"))).rejects.toThrow(/--course/);
      await expect(addSource(root, join(root, "short.md"), { courseId: COURSE_ID })).rejects.toThrow(/Too little text/);
      await expect(addSource(root, join(root, "paper.pdf"), { courseId: COURSE_ID })).rejects.toThrow(/Unsupported file type/);
      await expect(addSource(root, join(root, "article.md"), { courseId: COURSE_ID, kind: "video" })).rejects.toThrow(/Unsupported kind/);
    } finally {
      await cleanup();
    }
  });
});

describe("learning state", () => {
  it("refuses a repository that holds code-course progress", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await mkdir(join(root, ".speclearn", "state"), { recursive: true });
      await writeFile(statePath(root), JSON.stringify({ courses: { legacy: { modules: [] } } }), "utf8");
      expect(await detectRepositoryKind(root)).toBe("code");
      await expect(readLearningStore(root)).rejects.toBeInstanceOf(RepositoryKindError);
      await expect(ingest(root)).rejects.toBeInstanceOf(RepositoryKindError);
      expect(JSON.parse(await readFile(statePath(root), "utf8"))).toEqual({ courses: { legacy: { modules: [] } } });
    } finally {
      await cleanup();
    }
  });

  it("invalidates an entry that was changed outside the CLI", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      expect(await detectRepositoryKind(root)).toBe("learning");
      const raw = JSON.parse(await readFile(statePath(root), "utf8"));
      raw.courses[COURSE_ID].modules[0].step = "learned";
      raw.courses[COURSE_ID].modules[0].status = "completed";
      await writeFile(statePath(root), JSON.stringify(raw), "utf8");
      const store = await readLearningStore(root);
      expect(store.courses[COURSE_ID]?.modules[0]?.status).toBe("invalidated");
      expect(store.courses[COURSE_ID]?.modules[0]?.invalid_reason).toContain("outside the CLI");
    } finally {
      await cleanup();
    }
  });
});

describe("source mode: reading", () => {
  it("starts a module, shows the introduction once and records the read confirmation", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      const first = await startModule(root, MODULE_ID);
      expect(first).toMatchObject({ status: "in_progress", step: "ingested", showCourseIntro: true, passages: 6 });
      expect(first.readingCopy).toBe(sourcePath(root, "source.md"));
      expect((await startModule(root, MODULE_ID)).showCourseIntro).toBe(false);
      expect((await startModule(root, MODULE_ID, { intro: true })).showCourseIntro).toBe(true);

      const confirmed = await confirmRead(root, MODULE_ID);
      expect(confirmed.alreadyConfirmed).toBe(false);
      expect((await confirmRead(root, MODULE_ID)).confirmedAt).toBe(confirmed.confirmedAt);
      const store = await readLearningStore(root);
      expect(store.courses[COURSE_ID]?.modules[0]).toMatchObject({ step: "read", status: "in_progress" });
    } finally {
      await cleanup();
    }
  });

  it("keeps a module locked until its prerequisites are learned or skipped", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      await ingest(root, { text: SECOND_ARTICLE, id: "saving-early", file: "second.md" });
      const file = join(root, ".speclearn", "specs", "finance.course.md");
      await writeFile(
        file,
        (await readFile(file, "utf8")).replace(
          /prerequisites: \[\]\n(\s+)source: sources\/saving-early/,
          "prerequisites: [compound-interest]\n$1source: sources/saving-early",
        ),
        "utf8",
      );
      await expect(startModule(root, "saving-early")).rejects.toThrow(/locked.*compound-interest/);
      await expect(confirmRead(root, "saving-early")).rejects.toThrow(/locked/);
      await skipModule(root, MODULE_ID, { reason: "known" });
      expect((await startModule(root, "saving-early")).status).toBe("in_progress");
      const store = await readLearningStore(root);
      expect(store.courses[COURSE_ID]?.modules[0]).toMatchObject({ status: "skipped", skip_reason: "known" });
      expect(store.courses[COURSE_ID]?.modules[0]?.step).not.toBe("learned");
    } finally {
      await cleanup();
    }
  });

  it("saves a highlight with its passage and refuses words that are not in the source", async () => {
    const { root, cleanup } = await makeRepo();
    try {
      await ingest(root);
      const saved = await annotate(root, MODULE_ID, {
        quote: "starting early matters more",
        comment: "My case",
      });
      expect(saved.annotation).toMatchObject({ id: "a1", passage_id: "p4", comment: "My case" });
      const updated = await annotate(root, MODULE_ID, { id: "a1", discussion: "Talked about time." });
      expect(updated.created).toBe(false);
      await expect(annotate(root, MODULE_ID, { quote: "words that are not there" })).rejects.toThrow(/not in the source/);
      await expect(annotate(root, MODULE_ID, { quote: "starting early", passageId: "p1" })).rejects.toThrow(/they are in p4/);
      const text = await readFile(sourcePath(root, "annotations.yaml"), "utf8");
      expect(text).toContain("discussion: Talked about time.");
      expect(text.match(/- id:/g)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
