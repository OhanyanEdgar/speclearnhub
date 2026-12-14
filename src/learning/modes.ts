import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

/**
 * Every session runs in exactly one mode, and the mode follows from the command.
 * Source mode: steps on one source, enclosed in that Source's folder.
 * Hub mode: the one knowledge base, written only by the CLI.
 */
export type ExecutionMode = "source" | "hub";

export const COMMAND_MODES = {
  "source add": "source",
  start: "source",
  annotate: "source",
  read: "source",
  "quiz lock": "source",
  "quiz run": "source",
  "quiz retire": "source",
  "hub propose": "source",
  "hub accept": "hub",
  "hub reject": "source",
  "hub map": "hub",
  status: "hub",
  list: "hub",
  skip: "hub",
  verify: "hub",
} as const satisfies Record<string, ExecutionMode>;

export type LearningCommand = keyof typeof COMMAND_MODES;

export function modeOf(command: LearningCommand): ExecutionMode {
  return COMMAND_MODES[command];
}

export class ScopeError extends Error {
  constructor(
    readonly mode: ExecutionMode,
    readonly root: string,
    readonly target: string,
  ) {
    super(
      `Refused to touch ${target}: ${mode} mode may only write inside ${root}.`,
    );
    this.name = "ScopeError";
  }
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

/**
 * File access confined to one folder. Every path is resolved against the
 * root and refused when it lands outside it or passes through a link.
 */
export class ScopedFiles {
  readonly root: string;

  constructor(
    readonly mode: ExecutionMode,
    root: string,
  ) {
    this.root = resolve(root);
  }

  path(relativePath: string): string {
    const target = resolve(this.root, relativePath);
    const offset = relative(this.root, target);
    if (
      isAbsolute(relativePath) ||
      offset === ".." ||
      offset.startsWith(`..${sep}`) ||
      isAbsolute(offset)
    ) {
      throw new ScopeError(this.mode, this.root, relativePath);
    }
    return target;
  }

  private async refuseLinks(target: string): Promise<void> {
    let current = target;
    while (current.length >= this.root.length) {
      try {
        if ((await lstat(current)).isSymbolicLink()) {
          throw new ScopeError(this.mode, this.root, current);
        }
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
      if (current === this.root) break;
      current = dirname(current);
    }
  }

  async exists(relativePath: string): Promise<boolean> {
    try {
      await lstat(this.path(relativePath));
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  }

  async read(relativePath: string): Promise<string | undefined> {
    const target = this.path(relativePath);
    await this.refuseLinks(target);
    try {
      return await readFile(target, "utf8");
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  /** Writes through a temporary file, so a reader never sees half a file. */
  async write(relativePath: string, content: string): Promise<string> {
    const target = this.path(relativePath);
    await this.refuseLinks(target);
    await mkdir(dirname(target), { recursive: true });
    const temporary = `${target}.tmp-${randomUUID()}`;
    await writeFile(temporary, content, "utf8");
    await rename(temporary, target);
    return target;
  }

  async remove(relativePath: string): Promise<void> {
    const target = this.path(relativePath);
    if (target === this.root) {
      throw new ScopeError(this.mode, this.root, relativePath);
    }
    await this.refuseLinks(target);
    await rm(target, { force: true });
  }

  /** File names directly inside a folder of the scope, sorted. */
  async list(relativePath = "."): Promise<string[]> {
    const target = this.path(relativePath);
    try {
      const entries = await readdir(target, { withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  }
}
