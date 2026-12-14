import { describe, expect, it } from "vitest";
import { checkQuote, numberPassages, parsePassages } from "../src/source/passages.js";

const TEXT = `# Title

First paragraph with *emphasis*
wrapped over two lines.

## Section

- one
- two

- three

\`\`\`js
const a = 1;

const b = 2;
\`\`\`

---

| a | b |
| - | - |
| 1 | 2 |

Last paragraph with a [link](https://example.com).
`;

describe("numbered passages", () => {
  it("numbers content blocks and leaves headings and rules alone", () => {
    const { text, count } = numberPassages(TEXT);
    expect(count).toBe(5);
    expect(text).toContain("# Title\n\n[p1]\n\nFirst paragraph");
    expect(text).toContain("## Section\n\n[p2]\n\n- one");
    expect(text).not.toMatch(/\[p\d+\]\n\n#/);
    expect(text).not.toMatch(/\[p\d+\]\n\n---/);
  });

  it("keeps a list and a code block as one passage each", () => {
    const passages = parsePassages(numberPassages(TEXT).text);
    expect(passages.map((passage) => passage.id)).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(passages[1]?.text).toContain("- three");
    expect(passages[2]?.text).toContain("const b = 2;");
    expect(passages[3]?.text).toContain("| 1 | 2 |");
  });

  it("gives the same reading copy when a reading copy is numbered again", () => {
    const once = numberPassages(TEXT).text;
    expect(numberPassages(once).text).toBe(once);
  });

  it("finds a quote despite line wrapping and emphasis marks", () => {
    const passages = parsePassages(numberPassages(TEXT).text);
    const found = checkQuote(passages, "p1", "paragraph with emphasis wrapped over");
    expect(found.ok).toBe(true);
    expect(checkQuote(passages, undefined, "paragraph with a link").ok).toBe(true);
  });

  it("refuses a quote that is missing, reworded or in another passage", () => {
    const passages = parsePassages(numberPassages(TEXT).text);
    const reworded = checkQuote(passages, "p1", "First paragraph wrapped");
    expect(reworded.ok).toBe(false);
    const elsewhere = checkQuote(passages, "p1", "Last paragraph");
    expect(elsewhere.ok ? "" : elsewhere.reason).toContain("they are in p5");
    const unknown = checkQuote(passages, "p9", "one");
    expect(unknown.ok ? "" : unknown.reason).toContain("p9 does not exist");
    expect(checkQuote(passages, "p1", "   ").ok).toBe(false);
  });
});
