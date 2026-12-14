import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBuiltInAdapterRegistry } from "../adapters/index.js";
import { learningTemplateSet } from "../adapters/learning-templates.js";
import { INDEX_FILE } from "../hub/hub-files.js";
import { redrawHub } from "../hub/render.js";
import { ScopedFiles } from "../learning/modes.js";
import {
  detectRepositoryKind,
  emptyStore,
  RepositoryKindError,
  writeLearningStore,
} from "../learning/state.js";

const SCHEMA_FILE = "course-spec.v2.schema.json";
const IGNORED = [".speclearn/sources/", ".speclearn/state/"];
const DEFAULT_HUB = "hub";

export interface LearningInitOptions {
  projectRoot: string;
  agents: string[];
}

async function readPackagedSchema(): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  // Source tests and the bundled package place this module at different depths.
  for (const candidate of [
    resolve(here, "../../schemas", SCHEMA_FILE),
    resolve(here, "../schemas", SCHEMA_FILE),
  ]) {
    try {
      return await readFile(candidate, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  throw new Error(`Unable to locate the packaged COURSE-SPEC schema: ${SCHEMA_FILE}`);
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Prepares a repository for source-based learning: private Source folders,
 * CLI-owned state, a tracked Hub, the 2.0 schema and the agent commands.
 */
export async function initializeLearningRepository(options: LearningInitOptions): Promise<void> {
  const root = options.projectRoot;
  const kind = await detectRepositoryKind(root);
  if (kind === "code") {
    throw new RepositoryKindError(
      "This repository holds code-course progress. Source-based learning needs its own repository.",
    );
  }

  const registry = createBuiltInAdapterRegistry();
  const adapters = options.agents.map((agent) => {
    const adapter = registry.get(agent);
    if (!adapter) throw new Error(`Unsupported agent: ${agent}`);
    return adapter;
  });

  const schema = await readPackagedSchema();
  await Promise.all([
    mkdir(join(root, ".speclearn", "specs"), { recursive: true }),
    mkdir(join(root, ".speclearn", "sources"), { recursive: true }),
    mkdir(join(root, ".speclearn", "state"), { recursive: true }),
    mkdir(join(root, DEFAULT_HUB), { recursive: true }),
  ]);
  await writeFile(join(root, ".speclearn", SCHEMA_FILE), schema, "utf8");

  const configPath = join(root, ".speclearn", "config.json");
  if ((await readIfPresent(configPath)) === undefined) {
    await writeFile(configPath, `${JSON.stringify({ course_intro: "new-course" }, null, 2)}\n`, "utf8");
  }

  const gitignorePath = join(root, ".gitignore");
  let gitignore = (await readIfPresent(gitignorePath)) ?? "";
  for (const entry of IGNORED) {
    if (!gitignore.split(/\r?\n/).includes(entry)) {
      gitignore = `${gitignore}${gitignore.length > 0 && !gitignore.endsWith("\n") ? "\n" : ""}${entry}\n`;
    }
  }
  await writeFile(gitignorePath, gitignore, "utf8");

  if (kind === "empty") {
    await writeLearningStore(root, emptyStore());
  }
  const hub = new ScopedFiles("hub", join(root, DEFAULT_HUB));
  if (!(await hub.exists(INDEX_FILE))) {
    await redrawHub(hub);
  }

  for (const adapter of adapters) {
    await adapter.apply(root, learningTemplateSet);
  }
}
