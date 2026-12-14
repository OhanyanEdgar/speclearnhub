/**
 * A reading copy is Markdown in which every content block is preceded by a
 * marker line `[pN]`. Headings and rules carry no marker. Highlights, quiz
 * questions and Hub records point to a passage by its id and quote its words.
 */

export interface Passage {
  id: string;
  text: string;
}

const MARKER = /^\[p(\d+)\]$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;
const RULE = /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/;

function splitBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    if (current.length > 0) {
      blocks.push(current.join("\n"));
      current = [];
    }
  };

  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const fenceMatch = FENCE.exec(line);
    if (fence !== undefined) {
      current.push(line);
      if (fenceMatch && fenceMatch[1]!.startsWith(fence[0]!) && fenceMatch[1]!.length >= fence.length && line.trim() === fenceMatch[1]) {
        fence = undefined;
        flush();
      }
      continue;
    }
    if (fenceMatch) {
      flush();
      fence = fenceMatch[1]!;
      current.push(line);
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    if (HEADING.test(line) || RULE.test(line)) {
      flush();
      blocks.push(line);
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

function isStructural(block: string): boolean {
  return !block.includes("\n") && (HEADING.test(block) || RULE.test(block));
}

function isListBlock(block: string): boolean {
  return LIST_ITEM.test(block.split("\n")[0] ?? "");
}

function continuesList(block: string): boolean {
  return isListBlock(block) || /^(?: {2,}|\t)/.test(block);
}

/** Removes markers, so a reading copy can be numbered again. */
function stripMarkers(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => !MARKER.test(line.trim()))
    .join("\n");
}

/** Turns plain Markdown into a reading copy with numbered passages. */
export function numberPassages(markdown: string): { text: string; count: number } {
  const blocks = splitBlocks(stripMarkers(markdown));
  const merged: string[] = [];
  for (const block of blocks) {
    const previous = merged[merged.length - 1];
    if (
      previous !== undefined &&
      !isStructural(previous) &&
      isListBlock(previous) &&
      !isStructural(block) &&
      continuesList(block)
    ) {
      merged[merged.length - 1] = `${previous}\n\n${block}`;
    } else {
      merged.push(block);
    }
  }

  let count = 0;
  const output: string[] = [];
  for (const block of merged) {
    if (isStructural(block)) {
      output.push(block);
    } else {
      count += 1;
      output.push(`[p${count}]`, block);
    }
  }
  return { text: `${output.join("\n\n")}\n`, count };
}

/** Reads the numbered passages back out of a reading copy. */
export function parsePassages(readingCopy: string): Passage[] {
  const passages: Passage[] = [];
  let currentId: string | undefined;
  let lines: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    if (currentId !== undefined) {
      passages.push({ id: currentId, text: lines.join("\n").trim() });
    }
    currentId = undefined;
    lines = [];
  };

  for (const line of readingCopy.replace(/\r\n?/g, "\n").split("\n")) {
    const fenceMatch = FENCE.exec(line);
    if (fence !== undefined) {
      if (currentId !== undefined) lines.push(line);
      if (fenceMatch && fenceMatch[1]!.startsWith(fence[0]!) && fenceMatch[1]!.length >= fence.length && line.trim() === fenceMatch[1]) {
        fence = undefined;
      }
      continue;
    }
    const marker = MARKER.exec(line.trim());
    if (marker) {
      flush();
      currentId = `p${marker[1]}`;
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1]!;
      if (currentId !== undefined) lines.push(line);
      continue;
    }
    if (HEADING.test(line) || RULE.test(line)) {
      flush();
      continue;
    }
    if (currentId !== undefined) lines.push(line);
  }
  flush();
  return passages;
}

/**
 * Text as compared for quotes: line wrapping, emphasis marks, link targets
 * and Markdown escapes are ignored; every word and its order must match.
 */
export function comparable(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!=<>~|])/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function passageContains(passage: Passage, quote: string): boolean {
  const wanted = comparable(quote);
  return wanted.length > 0 && comparable(passage.text).includes(wanted);
}

/** Every passage that contains the quoted words. */
export function findQuote(passages: Passage[], quote: string): Passage[] {
  return passages.filter((passage) => passageContains(passage, quote));
}

export type QuoteCheck =
  | { ok: true; passage: Passage }
  | { ok: false; reason: string };

/** Checks that a quote stands word for word in the passage it names. */
export function checkQuote(
  passages: Passage[],
  passageId: string | undefined,
  quote: string,
): QuoteCheck {
  if (comparable(quote).length === 0) {
    return { ok: false, reason: "the quoted passage is empty" };
  }
  if (passageId !== undefined) {
    const passage = passages.find((item) => item.id === passageId);
    if (!passage) {
      return { ok: false, reason: `passage ${passageId} does not exist in the source` };
    }
    if (!passageContains(passage, quote)) {
      const elsewhere = findQuote(passages, quote).map((item) => item.id);
      return {
        ok: false,
        reason:
          elsewhere.length > 0
            ? `the quoted words are not in ${passageId}; they are in ${elsewhere.join(", ")}`
            : `the quoted words are not in ${passageId} or anywhere else in the source`,
      };
    }
    return { ok: true, passage };
  }
  const matches = findQuote(passages, quote);
  if (matches.length === 0) {
    return { ok: false, reason: "the quoted words are not in the source" };
  }
  return { ok: true, passage: matches[0]! };
}
