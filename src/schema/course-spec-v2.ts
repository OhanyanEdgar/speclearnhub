import { isAbsolute } from "node:path";
import { z } from "zod";

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SOURCE_PATH_PATTERN = /^sources\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const slugSchema = z
  .string()
  .trim()
  .regex(SLUG_PATTERN, "Must be a kebab-case slug");

export const quizSettingsSchema = z
  .object({
    pass_score: z
      .number()
      .gt(0, "pass_score must be above 0")
      .max(1, "pass_score must be 1 or less")
      .default(0.8),
    min_questions: z.number().int().min(1).default(8),
  })
  .strict()
  .default({});

export const learningModuleSchema = z
  .object({
    id: slugSchema,
    title: z.string().trim().min(1),
    prerequisites: z.array(slugSchema).default([]),
    source: z
      .string()
      .trim()
      .regex(SOURCE_PATH_PATTERN, "source must have the form sources/<source-id>"),
    verification: quizSettingsSchema,
  })
  .strict();

function staysInsideRepository(path: string): boolean {
  if (isAbsolute(path) || /^[a-zA-Z]:/.test(path)) return false;
  const segments = path.split(/[\\/]+/).filter((segment) => segment.length > 0);
  if (segments.length === 0) return false;
  return !segments.includes("..") && segments[0] !== ".speclearn" && segments[0] !== ".git";
}

export const learningCourseSchema = z
  .object({
    schema_version: z.literal("2.0"),
    id: slugSchema,
    title: z.string().trim().min(1),
    hub: z
      .string()
      .trim()
      .min(1)
      .default("hub")
      .refine(staysInsideRepository, {
        message: "hub must be a folder inside the repository, outside .speclearn/ and .git/",
      }),
    author: z.string().trim().min(1).optional(),
    tier: z.enum(["official", "community", "personal"]).optional(),
    level: z.enum(["beginner", "intermediate", "advanced"]).optional(),
    estimated_hours: z.number().positive().optional(),
    locale: z.string().trim().min(1).default("auto"),
    modules: z.array(learningModuleSchema).min(1, "At least one module is required"),
  })
  .strict()
  .superRefine((course, context) => {
    const seenIds = new Set<string>();
    const seenSources = new Map<string, string>();
    for (const [index, module] of course.modules.entries()) {
      if (seenIds.has(module.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["modules", index, "id"],
          message: `Duplicate module ID: ${module.id}`,
        });
      }
      seenIds.add(module.id);

      const owner = seenSources.get(module.source);
      if (owner !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["modules", index, "source"],
          message: `Source ${module.source} is already used by module ${owner}`,
        });
      }
      seenSources.set(module.source, module.id);
    }
    if (seenIds.size !== course.modules.length) {
      return;
    }

    for (const [index, module] of course.modules.entries()) {
      for (const prerequisite of module.prerequisites) {
        if (!seenIds.has(prerequisite)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["modules", index, "prerequisites"],
            message: `Unknown prerequisite module ID: ${prerequisite}`,
          });
        }
      }
    }

    const finished = new Set<string>();
    const open = new Set<string>();
    const visit = (moduleId: string, trail: string[]): boolean => {
      if (open.has(moduleId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["modules"],
          message: `Circular module dependency detected: ${[...trail, moduleId].join(" -> ")}`,
        });
        return true;
      }
      if (finished.has(moduleId)) return false;
      const module = course.modules.find((item) => item.id === moduleId);
      if (!module) return false;
      open.add(moduleId);
      for (const prerequisite of module.prerequisites) {
        if (visit(prerequisite, [...trail, moduleId])) {
          open.delete(moduleId);
          return true;
        }
      }
      open.delete(moduleId);
      finished.add(moduleId);
      return false;
    };
    for (const module of course.modules) {
      if (visit(module.id, [])) break;
    }
  });

export type LearningCourse = z.infer<typeof learningCourseSchema>;
export type LearningModule = z.infer<typeof learningModuleSchema>;
