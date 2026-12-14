import { saveModuleState, type ModuleContext } from "../learning/context.js";
import { sha256 } from "../learning/hash.js";
import { settledStatus, type ModuleState } from "../learning/state.js";
import { openSource, QUIZ_FILE, type OpenedSource } from "./source-files.js";

export const SOURCE_CHANGED = "source.md changed after it was ingested or after its quiz was locked.";
export const QUIZ_CHANGED = "quiz.yaml changed after it was locked.";

export interface IntegrityReport {
  context: ModuleContext;
  source: OpenedSource;
  /** SHA-256 of quiz.yaml on disk, when the file exists. */
  quizHash?: string;
  quizText?: string;
  problems: string[];
}

function withoutInvalidation(state: ModuleState): ModuleState {
  const { invalid_reason: _reason, ...rest } = state;
  void _reason;
  return { ...rest, status: settledStatus({ ...rest, status: "available" }) };
}

/**
 * Compares the source text and the quiz file with their recorded hashes.
 * A changed source invalidates the module; restoring the file clears it.
 */
export async function checkIntegrity(
  context: ModuleContext,
  options: { invalidateOnQuizChange?: boolean } = {},
): Promise<IntegrityReport> {
  const source = await openSource(context.projectRoot, context.module);
  const quizText = await source.files.read(QUIZ_FILE);
  const quizHash = quizText === undefined ? undefined : sha256(quizText);
  const lock = context.state.quiz;

  const problems: string[] = [];
  const sourceChanged = !source.intact || (lock !== undefined && lock.source_hash !== source.hash);
  const quizChanged = lock !== undefined && quizHash !== lock.hash;
  if (sourceChanged) problems.push(SOURCE_CHANGED);
  if (quizChanged) problems.push(QUIZ_CHANGED);

  let next = context;
  const reason = sourceChanged
    ? SOURCE_CHANGED
    : quizChanged && options.invalidateOnQuizChange
      ? QUIZ_CHANGED
      : undefined;
  const recorded = context.state.invalid_reason;
  if (reason !== undefined) {
    if (context.state.status !== "invalidated" || recorded !== reason) {
      next = await saveModuleState(context, {
        ...context.state,
        status: "invalidated",
        invalid_reason: reason,
      });
    }
  } else if (
    context.state.status === "invalidated" &&
    (recorded === SOURCE_CHANGED || (recorded === QUIZ_CHANGED && !quizChanged))
  ) {
    next = await saveModuleState(context, withoutInvalidation(context.state));
  }

  return {
    context: next,
    source,
    ...(quizHash !== undefined ? { quizHash } : {}),
    ...(quizText !== undefined ? { quizText } : {}),
    problems,
  };
}

/** Clears an invalidation of any kind. Used when new, trusted evidence is recorded. */
export function clearInvalidation(state: ModuleState): ModuleState {
  return state.status === "invalidated" ? withoutInvalidation(state) : state;
}
