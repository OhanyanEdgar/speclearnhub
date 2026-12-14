import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AgentAdapter, TemplateSet } from "./types.js";
import { managedSection, MANAGED_END, MANAGED_START, SLX_COMMAND_TEMPLATES } from "./templates.js";

async function writeFileIdempotent(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  let existing = "";
  try {
    existing = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  if (existing !== content) {
    await writeFile(filePath, content, "utf8");
  }
}

async function updateManagedSection(filePath: string, content: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  let existing = "";
  try {
    existing = await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }

  const start = existing.indexOf(MANAGED_START);
  const end = existing.indexOf(MANAGED_END);
  let updated: string;
  if (start >= 0 && end > start) {
    updated = `${existing.slice(0, start)}${content}${existing.slice(end + MANAGED_END.length)}`;
  } else {
    const separator = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    updated = `${existing}${separator}${content}\n`;
  }
  await writeFile(filePath, updated, "utf8");
}

const CODE_COURSE_DESCRIPTIONS: Record<keyof typeof SLX_COMMAND_TEMPLATES, string> = {
  propose: "Propose a new SpecLearn course grounded in your repository's real stack and ADRs",
  start: "Start a course module in an isolated learning environment",
  status: "Show progress for a selected SpecLearn course",
  explain: "Teach and experiment with a universal concept in an isolated scratchpad",
  verify: "Check your work: run tests and record module completion",
  recap: "Write or update a concise, evidence-based learning recap",
};

/** The template set for code courses. It is the default of every adapter. */
export const codeCourseTemplateSet: TemplateSet = {
  commands: Object.fromEntries(
    Object.entries(SLX_COMMAND_TEMPLATES).map(([name, template]) => [
      name,
      {
        template,
        description: CODE_COURSE_DESCRIPTIONS[name as keyof typeof SLX_COMMAND_TEMPLATES],
      },
    ]),
  ),
  managedSection,
  cursor: {
    description: "SpecLearn /slx learning workflows and guardrails",
    extraLines: ["- Use the `.speclearn/specs/` course and module data for active learning context."],
  },
};

export const claudeAdapter: AgentAdapter = {
  id: "claude",
  name: "Claude Code",
  async apply(projectRoot: string, templates: TemplateSet = codeCourseTemplateSet) {
    for (const [name, command] of Object.entries(templates.commands)) {
      await writeFileIdempotent(
        join(projectRoot, ".claude", "commands", "slx", `${name}.md`),
        command.template,
      );
    }
    await updateManagedSection(join(projectRoot, "CLAUDE.md"), templates.managedSection());
  },
};

export const copilotAdapter: AgentAdapter = {
  id: "copilot",
  name: "GitHub Copilot",
  async apply(projectRoot: string, templates: TemplateSet = codeCourseTemplateSet) {
    for (const [name, command] of Object.entries(templates.commands)) {
      await writeFileIdempotent(
        join(projectRoot, ".github", "prompts", `slx-${name}.prompt.md`),
        command.template,
      );
    }
    await updateManagedSection(
      join(projectRoot, ".github", "copilot-instructions.md"),
      templates.managedSection(),
    );
  },
};

export const antigravityAdapter: AgentAdapter = {
  id: "antigravity",
  name: "Antigravity",
  async apply(projectRoot: string, templates: TemplateSet = codeCourseTemplateSet) {
    for (const [name, command] of Object.entries(templates.commands)) {
      await writeFileIdempotent(
        join(projectRoot, ".gemini", "commands", `slx-${name}.md`),
        command.template,
      );
    }
    await updateManagedSection(join(projectRoot, "ANTIGRAVITY.md"), templates.managedSection());
  },
};

export const cursorAdapter: AgentAdapter = {
  id: "cursor",
  name: "Cursor",
  async apply(projectRoot: string, templates: TemplateSet = codeCourseTemplateSet) {
    const content = [
      "---",
      `description: ${templates.cursor.description}`,
      "alwaysApply: true",
      "---",
      "",
      templates.managedSection(templates.cursor.extraLines),
      "",
      ...Object.values(templates.commands).map((command) => command.template),
    ].join("\n");
    await writeFileIdempotent(join(projectRoot, ".cursor", "rules", "speclearn.mdc"), content);
  },
};

export const genericAdapter: AgentAdapter = {
  id: "generic",
  name: "Generic Agent (.agents/skills)",
  async apply(projectRoot: string, templates: TemplateSet = codeCourseTemplateSet) {
    for (const [name, command] of Object.entries(templates.commands)) {
      const skillName = `slx-${name}`;
      const content = [
        "---",
        `name: ${skillName}`,
        `description: ${command.description}`,
        "---",
        "",
        command.template,
      ].join("\n");
      await writeFileIdempotent(
        join(projectRoot, ".agents", "skills", skillName, "SKILL.md"),
        content,
      );
    }
    await updateManagedSection(join(projectRoot, "AGENTS.md"), templates.managedSection());
  },
};
