import {
  loadModuleContext,
  saveModuleState,
  today,
  type ModuleContext,
} from "../learning/context.js";
import { findLearningCourse, listLearningCourses } from "../learning/course-file.js";
import type { ScopedFiles } from "../learning/modes.js";
import type { ModuleState } from "../learning/state.js";
import { checkQuote, type Passage } from "../source/passages.js";
import { openSource, PROPOSED_FOLDER, type OpenedSource } from "../source/source-files.js";
import { hubScope, MAPS_FOLDER, readHub, recordPath, writeHubRecord } from "./hub-files.js";
import {
  parseRecord,
  RECORD_TYPES,
  RecordError,
  type HubRecord,
  type RecordData,
  type RecordType,
} from "./records.js";
import { redrawHub } from "./render.js";

export class CollectError extends Error {
  constructor(
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
    this.name = "CollectError";
  }
}

export interface Proposal {
  /** Path inside the Source folder, for example proposed/interest-on-interest.md. */
  file: string;
  record?: HubRecord;
  /** Reasons the record cannot be accepted as it is. */
  problems: string[];
  /** Things the learner should know before deciding. */
  notes: string[];
  /** What accepting would do. */
  action: "create" | "merge" | "blocked";
}

const CLAIM_TYPES: RecordType[] = ["takeaway", "term", "fact"];

/** A pass counts only when a recorded attempt carries it and the module is still trusted. */
export function hasPassed(state: ModuleState): boolean {
  return (
    state.status !== "invalidated" &&
    state.passed_at !== undefined &&
    state.attempts.some((attempt) => attempt.kind === "test" && attempt.passed)
  );
}

function quoteProblem(passages: Passage[], passageId: string, passage: string): string | undefined {
  const check = checkQuote(passages, passageId, passage);
  return check.ok ? undefined : `passage: ${check.reason}`;
}

function checkProposal(
  record: HubRecord,
  context: { sourceId: string; passages: Passage[]; hub: HubRecord[]; siblings: HubRecord[] },
): Pick<Proposal, "problems" | "notes" | "action"> {
  const data = record.data;
  const problems: string[] = [];
  const notes: string[] = [];

  if (data.type === "takeaway" || data.type === "term") {
    if (data.source !== context.sourceId) {
      problems.push(`source: must be "${context.sourceId}", the Source this record is proposed from`);
    } else {
      const problem = quoteProblem(context.passages, data.passage_id, data.passage);
      if (problem) problems.push(problem);
    }
  } else if (data.type === "fact") {
    if (!data.sources.includes(context.sourceId)) {
      problems.push(`sources: must include "${context.sourceId}"`);
    }
    const own = data.passages.filter((entry) => entry.source === context.sourceId);
    if (own.length === 0) {
      problems.push(`passages: needs a passage from "${context.sourceId}"`);
    }
    for (const entry of own) {
      const problem = quoteProblem(context.passages, entry.passage_id, entry.passage);
      if (problem) problems.push(problem);
    }
    for (const entry of data.passages) {
      if (!data.sources.includes(entry.source)) {
        problems.push(`passages: "${entry.source}" is not listed in sources`);
      }
    }
  } else if (data.type === "author") {
    if (!data.sources.includes(context.sourceId)) {
      problems.push(`sources: must include "${context.sourceId}"`);
    }
  } else if (data.id !== context.sourceId) {
    problems.push(`id: a source card carries the id of its Source, "${context.sourceId}"`);
  }

  if (data.type === "takeaway" || data.type === "term" || data.type === "fact") {
    for (const [field, ids] of [
      ["related", data.related],
      ["conflicts_with", data.conflicts_with],
      ["supersedes", data.supersedes],
    ] as const) {
      for (const id of ids) {
        const known = context.hub.some(
          (item) => CLAIM_TYPES.includes(item.data.type) && item.data.id === id,
        );
        if (!known) problems.push(`${field}: "${id}" is not a takeaway, term or fact in the Hub`);
      }
    }
  }
  if ((data.type === "takeaway" || data.type === "source") && data.author !== undefined) {
    const known = [...context.hub, ...context.siblings].some(
      (item) => item.data.type === "author" && item.data.id === data.author,
    );
    if (!known) notes.push(`author "${data.author}" is not in the Hub yet; propose an author record too`);
  }

  let action: Proposal["action"] = "create";
  const existing = context.hub.find(
    (item) => item.data.type === data.type && item.data.id === data.id,
  );
  if (existing) {
    if (
      (existing.data.type === "fact" || existing.data.type === "author") &&
      !existing.data.sources.includes(context.sourceId)
    ) {
      action = "merge";
      notes.push(
        existing.data.type === "fact"
          ? "this fact is already in the Hub; accepting adds this source and marks it corroborated"
          : "this author is already in the Hub; accepting adds this source",
      );
    } else {
      problems.push(`id: a ${data.type} "${data.id}" is already in the Hub`);
    }
  }

  if (context.hub.length > 0) {
    const subjects = new Set(context.hub.map((item) => item.data.subject));
    const topics = new Set(context.hub.flatMap((item) => item.data.topics));
    if (!subjects.has(data.subject)) notes.push(`"${data.subject}" is a new subject`);
    const fresh = data.topics.filter((topic) => !topics.has(topic));
    if (fresh.length > 0) notes.push(`new topic(s): ${fresh.join(", ")}`);
  }

  return { problems, notes, action: problems.length > 0 ? "blocked" : action };
}

async function readProposals(
  source: OpenedSource,
  hub: HubRecord[],
): Promise<Proposal[]> {
  const parsed: Array<{ file: string; record?: HubRecord; problems: string[] }> = [];
  for (const name of await source.files.list(PROPOSED_FOLDER)) {
    if (!name.endsWith(".md")) continue;
    const file = `${PROPOSED_FOLDER}/${name}`;
    try {
      parsed.push({
        file,
        record: parseRecord((await source.files.read(file)) ?? "", file),
        problems: [],
      });
    } catch (error) {
      parsed.push({
        file,
        problems:
          error instanceof RecordError && error.problems.length > 0
            ? error.problems
            : [error instanceof Error ? error.message : String(error)],
      });
    }
  }
  const siblings = parsed.flatMap((entry) => (entry.record ? [entry.record] : []));
  return parsed.map((entry) => {
    if (!entry.record) {
      return { file: entry.file, problems: entry.problems, notes: [], action: "blocked" as const };
    }
    const checked = checkProposal(entry.record, {
      sourceId: source.id,
      passages: source.passages,
      hub,
      siblings,
    });
    return { file: entry.file, record: entry.record, ...checked };
  });
}

export interface ProposeResult {
  courseId: string;
  moduleId: string;
  proposals: Proposal[];
  counts: Record<RecordType, number>;
  advice: string[];
}

/**
 * Checks the records waiting in the Source's proposed/ folder. Writes
 * nothing: proposals stay in the Source until the learner accepts them.
 */
export async function proposeRecords(
  projectRoot: string,
  moduleId: string,
  options: { courseId?: string | undefined } = {},
): Promise<ProposeResult> {
  const context = await loadModuleContext(projectRoot, moduleId, options.courseId);
  if (!hasPassed(context.state)) {
    throw new CollectError(
      `Records can be proposed only after the quiz of "${moduleId}" is passed. Run speclearn quiz run ${moduleId} first.`,
    );
  }
  const source = await openSource(projectRoot, context.module);
  const hub = await readHub(hubScope(projectRoot, context.course));
  const proposals = await readProposals(source, hub.records);

  const counts = Object.fromEntries(RECORD_TYPES.map((type) => [type, 0])) as Record<RecordType, number>;
  for (const proposal of proposals) {
    if (proposal.record) counts[proposal.record.data.type] += 1;
  }
  const accepted = (type: RecordType) =>
    hub.records.some(
      (record) =>
        record.data.type === type &&
        (type === "source" ? record.data.id === source.id : "sources" in record.data && record.data.sources.includes(source.id)),
    );
  const advice: string[] = [];
  if (proposals.length === 0) {
    advice.push(`No records are waiting in ${source.files.path(PROPOSED_FOLDER)}.`);
  } else {
    const takeaways = counts.takeaway + context.state.accepted.filter((item) => item.type === "takeaway").length;
    if (takeaways < 3 || takeaways > 7) {
      advice.push(`${takeaways} takeaway(s) for this source; the Hub rules ask for 3 to 7.`);
    }
    if (counts.author === 0 && !accepted("author")) advice.push("No author record is proposed.");
    if (counts.source === 0 && !accepted("source")) advice.push("No source card is proposed.");
  }
  return { courseId: context.course.id, moduleId, proposals, counts, advice };
}

interface LocatedProposal {
  context: ModuleContext;
  source: OpenedSource;
  hubFiles: ScopedFiles;
  hub: HubRecord[];
  proposal: Proposal;
  waiting: number;
}

function matches(proposal: Proposal, id: string, type: RecordType | undefined): boolean {
  if (proposal.record) {
    return proposal.record.data.id === id && (type === undefined || proposal.record.data.type === type);
  }
  return type === undefined && proposal.file === `${PROPOSED_FOLDER}/${id}.md`;
}

async function locateProposal(
  projectRoot: string,
  id: string,
  options: { moduleId?: string | undefined; courseId?: string | undefined; type?: RecordType | undefined },
): Promise<LocatedProposal> {
  const candidates: Array<{ moduleId: string; courseId: string }> = [];
  if (options.moduleId !== undefined) {
    const context = await loadModuleContext(projectRoot, options.moduleId, options.courseId);
    candidates.push({ moduleId: context.module.id, courseId: context.course.id });
  } else {
    const { courses } = await listLearningCourses(projectRoot);
    for (const { course } of courses) {
      if (options.courseId !== undefined && course.id !== options.courseId) continue;
      for (const module of course.modules) {
        candidates.push({ moduleId: module.id, courseId: course.id });
      }
    }
  }

  const found: LocatedProposal[] = [];
  for (const candidate of candidates) {
    const context = await loadModuleContext(projectRoot, candidate.moduleId, candidate.courseId);
    let source: OpenedSource;
    try {
      source = await openSource(projectRoot, context.module);
    } catch {
      continue;
    }
    const hubFiles = hubScope(projectRoot, context.course);
    const hub = (await readHub(hubFiles)).records;
    const proposals = await readProposals(source, hub);
    for (const proposal of proposals.filter((item) => matches(item, id, options.type))) {
      found.push({ context, source, hubFiles, hub, proposal, waiting: proposals.length });
    }
  }
  if (found.length === 0) {
    throw new CollectError(`No proposed record "${id}" was found.`);
  }
  if (found.length > 1) {
    const places = found.map(
      (item) => `${item.context.module.id}${item.proposal.record ? ` (${item.proposal.record.data.type})` : ""}`,
    );
    throw new CollectError(
      `Several proposed records are called "${id}": ${places.join(", ")}. Name one with --module or --type.`,
    );
  }
  return found[0]!;
}

function merged(existing: HubRecord, proposed: HubRecord): HubRecord {
  if (existing.data.type === "fact" && proposed.data.type === "fact") {
    const sources = [...new Set([...existing.data.sources, ...proposed.data.sources])];
    const passages = [...existing.data.passages];
    for (const entry of proposed.data.passages) {
      if (!passages.some((item) => item.source === entry.source && item.passage_id === entry.passage_id)) {
        passages.push(entry);
      }
    }
    return {
      body: existing.body,
      data: {
        ...existing.data,
        sources,
        passages,
        support: sources.length > 1 ? "corroborated" : "single-source",
        topics: [...new Set([...existing.data.topics, ...proposed.data.topics])],
      },
    };
  }
  if (existing.data.type === "author" && proposed.data.type === "author") {
    return {
      body: existing.body,
      data: {
        ...existing.data,
        sources: [...new Set([...existing.data.sources, ...proposed.data.sources])],
        topics: [...new Set([...existing.data.topics, ...proposed.data.topics])],
      },
    };
  }
  throw new CollectError(`A ${existing.data.type} "${existing.data.id}" is already in the Hub.`);
}

function finalRecord(proposed: HubRecord, now: Date): HubRecord {
  const base = { accepted_at: today(now), status: "active" as const };
  const data: RecordData =
    proposed.data.type === "fact"
      ? {
          ...proposed.data,
          ...base,
          support: proposed.data.sources.length > 1 ? "corroborated" : "single-source",
        }
      : { ...proposed.data, ...base };
  return { data, body: proposed.body };
}

/** Writes the other side of `related`, `conflicts_with` and `supersedes`. */
async function linkBack(hubFiles: ScopedFiles, hub: HubRecord[], record: HubRecord): Promise<void> {
  const data = record.data;
  if (data.type !== "takeaway" && data.type !== "term" && data.type !== "fact") return;
  const targets = (ids: string[]) =>
    hub.filter(
      (item) =>
        CLAIM_TYPES.includes(item.data.type) &&
        ids.includes(item.data.id) &&
        !(item.data.type === data.type && item.data.id === data.id),
    );
  const updates = new Map<string, HubRecord>();
  const edit = (target: HubRecord, change: (claim: Extract<RecordData, { related: string[] }>) => void) => {
    const key = recordPath(target.data.type, target.data.id);
    const current = updates.get(key) ?? { body: target.body, data: structuredClone(target.data) };
    if ("related" in current.data) change(current.data);
    updates.set(key, current);
  };
  for (const target of targets(data.related)) {
    edit(target, (claim) => {
      if (!claim.related.includes(data.id)) claim.related.push(data.id);
    });
  }
  for (const target of targets(data.conflicts_with)) {
    edit(target, (claim) => {
      if (!claim.conflicts_with.includes(data.id)) claim.conflicts_with.push(data.id);
    });
  }
  for (const target of targets(data.supersedes)) {
    edit(target, (claim) => {
      claim.status = "superseded";
    });
  }
  for (const updated of updates.values()) {
    await writeHubRecord(hubFiles, updated);
  }
}

function settle(state: ModuleState, waiting: number, now: Date): ModuleState {
  const hasTakeaway = state.accepted.some((item) => item.type === "takeaway");
  if (hasPassed(state) && hasTakeaway && waiting === 0 && state.step !== "learned") {
    return { ...state, step: "learned", status: "completed", learned_at: now.toISOString() };
  }
  return state;
}

export interface AcceptResult {
  courseId: string;
  moduleId: string;
  type: RecordType;
  id: string;
  /** Path of the record in the Hub. */
  path: string;
  merged: boolean;
  subject: string;
  mapPath: string;
  waiting: number;
  learned: boolean;
}

/**
 * Promotes one proposed record from its Source to the Hub. This is the only
 * way a record reaches the Hub.
 */
export async function acceptRecord(
  projectRoot: string,
  id: string,
  options: {
    moduleId?: string | undefined;
    courseId?: string | undefined;
    type?: RecordType | undefined;
    now?: Date;
  } = {},
): Promise<AcceptResult> {
  const located = await locateProposal(projectRoot, id, options);
  const { context, source, hubFiles, hub, proposal } = located;
  const now = options.now ?? new Date();

  if (!hasPassed(context.state)) {
    throw new CollectError(
      `"${id}" was not accepted: module "${context.module.id}" has no passing quiz result.`,
    );
  }
  if (!proposal.record || proposal.problems.length > 0) {
    throw new CollectError(`"${id}" was not accepted`, proposal.problems);
  }

  const existing = hub.find(
    (item) => item.data.type === proposal.record!.data.type && item.data.id === proposal.record!.data.id,
  );
  const record = existing
    ? merged(existing, finalRecord(proposal.record, now))
    : finalRecord(proposal.record, now);
  const path = await writeHubRecord(hubFiles, record);
  await linkBack(hubFiles, hub, record);
  await source.files.remove(proposal.file);
  await redrawHub(hubFiles);

  const waiting = located.waiting - 1;
  const withRecord: ModuleState = {
    ...context.state,
    accepted: [
      ...context.state.accepted,
      { type: record.data.type, id: record.data.id, at: now.toISOString() },
    ],
  };
  const saved = await saveModuleState(context, settle(withRecord, waiting, now));
  return {
    courseId: context.course.id,
    moduleId: context.module.id,
    type: record.data.type,
    id: record.data.id,
    path,
    merged: existing !== undefined,
    subject: record.data.subject,
    mapPath: hubFiles.path(`${MAPS_FOLDER}/${record.data.subject}.md`),
    waiting,
    learned: saved.state.step === "learned",
  };
}

export interface RejectResult {
  courseId: string;
  moduleId: string;
  id: string;
  waiting: number;
  learned: boolean;
}

/** Deletes a proposed record. The Hub is not touched. */
export async function rejectRecord(
  projectRoot: string,
  id: string,
  options: {
    moduleId?: string | undefined;
    courseId?: string | undefined;
    type?: RecordType | undefined;
    now?: Date;
  } = {},
): Promise<RejectResult> {
  const located = await locateProposal(projectRoot, id, options);
  const { context, source, proposal } = located;
  const now = options.now ?? new Date();
  await source.files.remove(proposal.file);
  const waiting = located.waiting - 1;
  const withRecord: ModuleState = {
    ...context.state,
    rejected: [
      ...context.state.rejected,
      { type: proposal.record?.data.type ?? "unknown", id, at: now.toISOString() },
    ],
  };
  const saved = await saveModuleState(context, settle(withRecord, waiting, now));
  return {
    courseId: context.course.id,
    moduleId: context.module.id,
    id,
    waiting,
    learned: saved.state.step === "learned",
  };
}

export interface MapResult {
  subject: string;
  path: string;
  map: string;
}

/** Redraws the Hub's generated files and returns one subject's map. */
export async function drawMap(
  projectRoot: string,
  subject: string,
  options: { courseId?: string | undefined } = {},
): Promise<MapResult> {
  const { course } = await findLearningCourse(projectRoot, options.courseId);
  const hubFiles = hubScope(projectRoot, course);
  const rendered = await redrawHub(hubFiles);
  const map = rendered.maps[subject];
  if (map === undefined) {
    const known = Object.keys(rendered.maps);
    throw new CollectError(
      `The Hub has no active record in the subject "${subject}".${known.length > 0 ? ` Subjects: ${known.join(", ")}` : ""}`,
    );
  }
  return { subject, path: hubFiles.path(`${MAPS_FOLDER}/${subject}.md`), map };
}
