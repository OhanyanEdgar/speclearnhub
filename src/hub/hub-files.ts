import { join } from "node:path";
import { ScopedFiles } from "../learning/modes.js";
import type { LearningCourse } from "../schema/course-spec-v2.js";
import {
  parseRecord,
  RECORD_FOLDERS,
  RECORD_TYPES,
  RecordError,
  serializeRecord,
  type HubRecord,
  type RecordType,
} from "./records.js";

export const INDEX_FILE = "INDEX.md";
export const MAPS_FOLDER = "maps";

/** The one folder Hub-mode commands may write to. Only the CLI writes here. */
export function hubScope(projectRoot: string, course: Pick<LearningCourse, "hub">): ScopedFiles {
  return new ScopedFiles("hub", join(projectRoot, course.hub));
}

export function recordPath(type: RecordType, id: string): string {
  return `${RECORD_FOLDERS[type]}/${id}.md`;
}

export async function readHubRecord(
  hub: ScopedFiles,
  type: RecordType,
  id: string,
): Promise<HubRecord | undefined> {
  const text = await hub.read(recordPath(type, id));
  return text === undefined ? undefined : parseRecord(text, recordPath(type, id));
}

export async function writeHubRecord(hub: ScopedFiles, record: HubRecord): Promise<string> {
  return hub.write(recordPath(record.data.type, record.data.id), serializeRecord(record));
}

export interface HubContents {
  records: HubRecord[];
  problems: string[];
}

/** Every record in the Hub. Files that do not parse are reported, not dropped silently. */
export async function readHub(hub: ScopedFiles): Promise<HubContents> {
  const contents: HubContents = { records: [], problems: [] };
  for (const type of RECORD_TYPES) {
    const folder = RECORD_FOLDERS[type];
    for (const name of await hub.list(folder)) {
      if (!name.endsWith(".md")) continue;
      const label = `${folder}/${name}`;
      try {
        const record = parseRecord((await hub.read(label)) ?? "", label);
        if (record.data.type !== type) {
          contents.problems.push(`${label}: a ${record.data.type} record is in the ${folder} folder`);
        } else if (`${record.data.id}.md` !== name) {
          contents.problems.push(`${label}: the file name does not match the id "${record.data.id}"`);
        } else {
          contents.records.push(record);
        }
      } catch (error) {
        const details = error instanceof RecordError ? error.problems : [];
        contents.problems.push(
          [error instanceof Error ? error.message : String(error), ...details].join("; "),
        );
      }
    }
  }
  return contents;
}
