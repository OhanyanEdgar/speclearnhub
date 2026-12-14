import { describe, expect, it } from "vitest";
import { learningCourseSchema } from "../src/schema/course-spec-v2.js";

const guideExample = {
  schema_version: "2.0",
  id: "personal-finance-basics",
  title: "Personal finance basics",
  hub: "hub",
  modules: [
    {
      id: "compound-interest",
      title: "How compound interest works",
      prerequisites: [],
      source: "sources/compound-interest",
      verification: { pass_score: 0.8, min_questions: 8 },
    },
  ],
};

function issues(data: unknown): string[] {
  const parsed = learningCourseSchema.safeParse(data);
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
}

describe("COURSE-SPEC 2.0", () => {
  it("accepts the example from the fork guide", () => {
    expect(issues(guideExample)).toEqual([]);
  });

  it("fills in the hub path and the quiz settings", () => {
    const course = learningCourseSchema.parse({
      schema_version: "2.0",
      id: "path",
      title: "Path",
      modules: [{ id: "one", title: "One", source: "sources/one" }],
    });
    expect(course.hub).toBe("hub");
    expect(course.modules[0]?.verification).toEqual({ pass_score: 0.8, min_questions: 8 });
    expect(course.modules[0]?.prerequisites).toEqual([]);
  });

  it("rejects fields that only exist for code courses", () => {
    expect(issues({ ...guideExample, mode: "source" }).join("\n")).toContain("mode");
    const withTests = {
      ...guideExample,
      modules: [{ ...guideExample.modules[0], verification: { test_command: "pnpm test" } }],
    };
    expect(issues(withTests).join("\n")).toContain("test_command");
  });

  it("rejects version 1.0", () => {
    expect(issues({ ...guideExample, schema_version: "1.0" })).not.toEqual([]);
  });

  it("keeps a source path inside the sources folder", () => {
    for (const source of ["../outside", "sources/../state", "compound-interest", "sources/Not_A_Slug"]) {
      const course = { ...guideExample, modules: [{ ...guideExample.modules[0], source }] };
      expect(issues(course).join("\n")).toContain("sources/<source-id>");
    }
  });

  it("keeps the hub inside the repository", () => {
    for (const hub of ["../hub", "/tmp/hub", ".speclearn/hub", ".git/hub"]) {
      expect(issues({ ...guideExample, hub }).join("\n")).toContain("hub must be a folder inside");
    }
    expect(issues({ ...guideExample, hub: "knowledge/hub" })).toEqual([]);
  });

  it("rejects duplicate modules, shared sources, unknown prerequisites and cycles", () => {
    const module = guideExample.modules[0]!;
    expect(issues({ ...guideExample, modules: [module, module] }).join("\n")).toContain("Duplicate module ID");
    expect(
      issues({ ...guideExample, modules: [module, { ...module, id: "other" }] }).join("\n"),
    ).toContain("already used by module");
    expect(
      issues({ ...guideExample, modules: [{ ...module, prerequisites: ["missing"] }] }).join("\n"),
    ).toContain("Unknown prerequisite");
    expect(
      issues({
        ...guideExample,
        modules: [
          { ...module, prerequisites: ["b"] },
          { ...module, id: "b", source: "sources/b", prerequisites: ["compound-interest"] },
        ],
      }).join("\n"),
    ).toContain("Circular module dependency");
  });

  it("limits the pass score to a share", () => {
    const module = guideExample.modules[0]!;
    expect(
      issues({ ...guideExample, modules: [{ ...module, verification: { pass_score: 1.5 } }] }),
    ).not.toEqual([]);
  });
});
