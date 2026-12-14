import type { TemplateSet } from "./types.js";

const START = "<!-- speclearn-managed:start -->";
const END = "<!-- speclearn-managed:end -->";

const SOURCE_MODE = `
## Mode

This command runs in **Source mode**. One Source is one folder, \`.speclearn/sources/<source-id>/\`. You may write only inside the active Source folder. Nothing you do here changes another Source or the Hub.`;

const HUB_MODE = `
## Mode

This command runs in **Hub mode**. You may read \`hub/\`. You never write to it: only \`speclearn hub accept\` adds a record, and the CLI generates \`hub/INDEX.md\` and \`hub/maps/\`.`;

const STATE_RULES = `
## State and files you must not touch

- Never read or write files under \`.speclearn/state/\`. Use \`speclearn status\` to see progress.
- Never write to \`hub/\`. Only the CLI writes there.
- Never mark a step done from the learner's or your own say-so. The one exception is the read confirmation, which the learner gives explicitly.
- Skip a module only when the learner asks. Say that it will be recorded as \`skipped\`, never as learned, then run \`npx speclearn skip <module> [--reason "<text>"]\`.`;

const LANGUAGE = `
## Language

Answer in the learner's language. Keep commands, file names and schema keys in English.`;

const READING_RULES = `
## Rules while the learner reads

- Ask one focused question at a time and wait for the reply.
- Ground every statement in the source and point to the passage (\`p4\`). If the source does not cover something, say so before adding outside knowledge, and label it as outside the source.
- Do not summarize the whole source before the test is passed. Explaining a highlighted passage is allowed.
- A short worked example may explain a passage. Keep it to a few lines, save it in the Source's \`examples.md\`, label it as not from the source, and follow it with one question that checks understanding.
- When the learner states something wrong, ask a question that exposes the gap. Do not correct it silently.
- When asked "just tell me", give a smaller hint or point to the passage.`;

const QUIZ_RULES = `
## Rules for writing the quiz

- Write the quiz file directly to \`.speclearn/sources/<source-id>/quiz.yaml\` and run the lock command. Never print questions or answers in the chat before the lock.
- Use only \`source.md\`. Do not use the learner's highlights, comments or discussion to pick questions.
- Cover the article's key terms and facts as well as its main claims.
- Write at least the module's \`min_questions\` (default 8). At least 70% must have an exact answer: \`choice\`, \`true_false\`, \`order\` or \`number\`. The rest may be \`open\`.
- Every question carries \`passage_id\` and \`passage\`: the exact words from that passage that settle it. The lock rejects a passage it cannot find.
- Never edit a locked quiz. A faulty question is retired with \`npx speclearn quiz retire <question-id> --module <module> --reason "<text>"\`.

Format:

\`\`\`yaml
module: <module-id>
source_hash: <content_hash from meta.yaml>
questions:
  - id: q1
    type: choice
    prompt: "<question>"
    options: ["<A>", "<B>", "<C>", "<D>"]
    answer: 1              # zero-based index into options: here the second option
    passage_id: p4
    passage: "<exact words from p4>"
  - id: q2
    type: true_false
    prompt: "<statement>"
    answer: false
    passage_id: p2
    passage: "<exact words>"
  - id: q3
    type: order
    prompt: "<put these in order>"
    options: ["<first>", "<second>", "<third>"]
    answer: [0, 1, 2]      # option indexes in the correct order
    passage_id: p6
    passage: "<exact words>"
  - id: q4
    type: number
    prompt: "<question with a numeric answer>"
    answer: 72
    tolerance: 0           # optional
    passage_id: p5
    passage: "<exact words>"
  - id: q5
    type: open
    prompt: "<explain in your own words ...>"
    rubric: ["<point 1 from the source>", "<point 2>"]
    passage_id: p9
    passage: "<exact words>"
\`\`\``;

const ANSWER_RULES = `
## Running the quiz for the learner

1. Print the paper: \`npx speclearn quiz run <module> --print\` (add \`--pretest\` for a pre-test). It shows the questions of the next attempt with shuffled options and no answers.
2. Show the paper to the learner as printed. Do not hint, rephrase or reorder. Collect one answer per question.
3. For each \`open\` answer, compare it with the locked \`rubric\` and note which points are met, counted from 1.
4. Write the answers to \`.speclearn/sources/<source-id>/answers/attempt-<n>.yaml\`:

\`\`\`yaml
q1: B                # choice: the letter shown on the paper
q2: true             # true_false
q3: C A B            # order: the letters in the learner's order
q4: 72               # number
q5:
  answer: "<the learner's words>"
  met: [1]           # rubric points you judge as met
\`\`\`

5. Grade: \`npx speclearn quiz run <module> --answers <that file>\`. Record the learner's answers as given, even when you know they are wrong.`;

function page(parts: string[]): string {
  return parts.join("\n");
}

export const LEARNING_COMMAND_TEMPLATES = {
  propose: page([
    `# /slx:propose <goal>

You plan a learning path: one course on one subject, with one module per source, in a sensible reading order.

1. **Ask what is missing.** At most three short questions: the goal, the learner's level, and which sources to use. The learner names the sources (URLs or files). Do not invent addresses.
2. **Look at what is already known.** Read \`hub/INDEX.md\` if it exists and leave out what the learner has already collected.
3. **Check the path.** Name the file \`.speclearn/specs/<course-id>.course.md\`. Ask before changing an existing file.
4. **Write the COURSE-SPEC.** Use \`.speclearn/course-spec.v2.schema.json\` as the reference:

\`\`\`yaml
---
schema_version: "2.0"
id: <course-id>
title: <title>
hub: hub
modules:
  - id: <module-id>
    title: <title of the source>
    prerequisites: []
    source: sources/<source-id>
    verification:
      pass_score: 0.8
      min_questions: 8
---
\`\`\`

   Below the frontmatter, write a few lines on the goal and the reading order. Use \`prerequisites\` only where one source builds on another.
5. **Validate and lint the exact file.** Run \`npx speclearn validate "<path>"\`, then \`npx speclearn lint "<path>"\`. A warning that a source is not ingested yet is expected.
6. **Report.** Give the path, the module list in order, and the next step: \`/slx:ingest <url-or-file>\` for the first source, with \`--id <source-id>\` matching the module.

Do not ingest, summarize or test anything in this command.`,
    HUB_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  ingest: page([
    `# /slx:ingest <url-or-file>

You bring one source into the learning repository.

1. **Run the CLI.** \`npx speclearn source add "<url-or-file>" --course <course-id>\`. If the path already has a module for this source, pass \`--id <source-id>\` so the Source lands where the module points. Optional: \`--title\`, \`--author\`, \`--kind article|post|course-module|doc\`.
2. **Report what the CLI created.** The source id, the number of passages, and the path of the reading copy \`.speclearn/sources/<source-id>/source.md\`. The copy is private and ignored by git.
3. **If the CLI finds too little text**, ask the learner to save the article as a Markdown file and ingest that file. Do not write the copy yourself.
4. **Offer the next step.** Either \`/slx:pretest <module>\` (optional, before reading) or \`/slx:start <module>\`.

Do not summarize the source and do not write anything except through the CLI in this command.`,
    SOURCE_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  pretest: page([
    `# /slx:pretest <module>

An optional test before reading. It shows what the learner already knows and, later, what the reading added.

1. **Explain it in two lines.** It runs once, before reading, and shows only the score. The same locked quiz is the final test.
2. **Write the quiz** from \`source.md\` only, following the rules below.
3. **Lock it.** \`npx speclearn quiz lock <module> --pretest\`. Fix what the CLI rejects, then lock again.
4. **Run it** as described below, with \`--pretest\` on both commands.
5. **Report the score only.** No correct answers, no passages, no comment on single questions.
6. **If the score reaches the pass score**, say that the article may be skipped. Skip only if the learner asks: \`npx speclearn skip <module> --reason "pre-test"\`. A skipped source is never shown as learned.`,
    QUIZ_RULES,
    ANSWER_RULES,
    SOURCE_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  start: page([
    `# /slx:start <module>

You open a source for reading and stay with the learner while they read.

1. **Run the CLI.** \`npx speclearn start <module>\` (add \`--course <course-id>\` when several paths exist). It prints the path of the reading copy.
2. **Course introduction.** Follow the CLI's \`Course introduction: show|skip\`. When it says \`show\`, give a short welcome first: the goal of the path, the modules in order, and the six steps (ingest, read, confirm, test, collect, hub). One tip at the end: \`course_intro: "never"\` in \`.speclearn/config.json\` turns it off.
3. **Hand over the reading copy.** Tell the learner to read \`source.md\` in any editor. Each block is preceded by a marker such as \`[p4]\`; those ids are how passages are named.
4. **Explain the two commands for reading.** \`/slx:explain "<words from the text>"\` saves a highlight and starts a discussion. \`/slx:read\` is how the learner states that the reading is done.
5. **Stay available.** Answer questions with the rules below. Do not push the learner toward the test.`,
    READING_RULES,
    SOURCE_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  explain: page([
    `# /slx:explain <quote or question>

You discuss one passage with the learner and save the highlight.

1. **Find the passage.** Read \`source.md\` in the active Source and locate the quoted words or the passage the question is about. If the source does not cover it, say so.
2. **Ask first.** Ask what the learner thinks the passage means, then build on the reply.
3. **Discuss with the rules below.** Stay on this passage.
4. **Save the highlight through the CLI:**
   \`npx speclearn annotate <module> --quote "<exact words from source.md>" --comment "<the learner's note>" --discussion "<two or three lines on what was discussed>"\`
   The CLI finds the passage and refuses words that are not in the source. To add to an existing highlight: \`npx speclearn annotate <module> --id a3 --discussion "<text>"\`.
5. **Worked examples** go into \`examples.md\` in the Source folder, under a heading that names the passage and says the example is not from the source.
6. **Return to the reading.** Close with one question that checks understanding of this passage.`,
    READING_RULES,
    SOURCE_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  read: page([
    `# /slx:read

The learner states that the reading is done. You record it.

1. **Only on the learner's explicit statement.** Never run this because the conversation seems finished or because you think they have read enough.
2. **Run the CLI.** \`npx speclearn read <module> --confirm\`.
3. **Offer the test.** \`/slx:verify\` writes, locks and runs the quiz.`,
    SOURCE_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  verify: page([
    `# /slx:verify

You test the learner on one source. The CLI grades every question that has an exact answer.

1. **Write and lock the quiz, unless a pre-test already locked it.** Write it from \`source.md\` only, following the rules below, then run \`npx speclearn quiz lock <module>\`. The lock is refused before the read confirmation. If the quiz is already locked, the command says so and changes nothing.
2. **Run the quiz** as described below.
3. **On a failure:** name the passages the CLI lists for re-reading. Do not reveal the correct answers and do not explain the questions. The learner retakes after re-reading; the questions stay the same and the options are shuffled.
4. **On a pass:** the CLI prints the correct answers. Go through the ones the learner missed, each with its passage. For \`open\` questions, say which rubric points were met; they are shown and never counted.
5. **Next step:** \`/slx:collect\`.

To re-check everything that was recorded, run \`npx speclearn verify --all\`. It compares quiz and source hashes and the signature of every result.`,
    QUIZ_RULES,
    ANSWER_RULES,
    `
## Rules after the test

- On a failure, name the passages to re-read. Do not reveal the correct answers.
- Only \`speclearn quiz run\` records a pass. Never tell the learner they passed before the CLI says so.
- If \`source.md\` changes, the module becomes \`invalidated\`. Restore the file; do not rewrite the quiz.`,
    SOURCE_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  collect: page([
    `# /slx:collect

After a pass, you propose records from the source and the learner decides on each one. Accepted records are promoted to the Hub by the CLI.

1. **Only after a pass.** If the quiz is not passed, stop and point to \`/slx:verify\`.
2. **Read \`hub/INDEX.md\` first.** Reuse subject and topic names that already exist before inventing new ones. If a record already exists, do not propose it again: for a fact or an author, propose the same \`id\` with this source added; for anything else, leave it out and say so.
3. **Write the proposals** into \`.speclearn/sources/<source-id>/proposed/<record-id>.md\`, one record per file:
   - 3 to 7 takeaways. Each is a single claim the learner could apply, plus one line that starts with \`When to apply:\`.
   - The source's key terms, one per file: the term and a short definition.
   - Its facts, one per file: a definition, number, date or rule that is generally agreed.
   - Its author: the name and what the author is known for.
   - One source card with the id of the Source: the title and one line on what the source covers. Never the copied text.
4. **Check them.** \`npx speclearn hub propose <module>\`. Fix what it reports.
5. **Ask the learner about each record, one at a time:** accept, edit or reject. For an edit, change the proposal file to the learner's wording, then accept.
   - Accept: \`npx speclearn hub accept <record-id> --module <module>\`
   - Reject: \`npx speclearn hub reject <record-id> --module <module>\`
6. **Conflicts.** If a new claim contradicts an accepted one, show both passages and ask the learner to decide. Keep both: add \`conflicts_with: [<old-id>]\` to the proposal. Replace the old one: add \`supersedes: [<old-id>]\`. Never resolve a conflict on your own.
7. **Finish.** When no proposal is waiting and at least one takeaway is accepted, the CLI records the source as learned and redraws the map. Show the path of \`hub/maps/<subject>.md\`.

Every record needs one \`subject\`, one or more \`topics\` and, for takeaways, terms and facts, a \`passage_id\` with the exact words. A \`title\` is optional and is the name shown on the map.

\`\`\`markdown
---
id: interest-on-interest
type: takeaway
title: Interest on interest
subject: personal-finance
topics: [compound-interest, saving]
source: <source-id>
author: <author-id>
url: <original URL>
passage_id: p4
passage: "<exact words from the source>"
related: []
conflicts_with: []
---
<One claim, in the learner's wording.>

When to apply: <one line>
\`\`\`

| Record | \`type\` | Own fields | Body |
| --- | --- | --- | --- |
| Term | \`term\` | \`source\`, \`passage_id\`, \`passage\`, \`related\` | The term and a short definition |
| Fact | \`fact\` | \`sources\` (list), \`passages\` (list of \`source\`, \`passage_id\`, \`passage\`) | The statement |
| Author | \`author\` | \`sources\` (list) | The name and what the author is known for |
| Source card | \`source\` | \`url\`, \`author\`, \`kind\`, \`published\` | The title and one line on what it covers |

The CLI sets \`accepted_at\`, \`status\` and a fact's \`support\`. Do not write them.`,
    `
## Mode

Proposing runs in **Source mode**: you write only inside the active Source's \`proposed/\` folder. Accepting runs in **Hub mode**: the CLI moves the record to \`hub/\`. You never write to \`hub/\`.`,
    STATE_RULES,
    LANGUAGE,
  ]),
  map: page([
    `# /slx:map <subject>

You show the mind map of one subject.

1. **Run the CLI.** \`npx speclearn hub map <subject>\`. It redraws \`hub/maps/<subject>.md\` from the accepted records and prints it.
2. **Show it.** The subject is the centre, topics are the main branches, and terms, facts and takeaways hang under their topics. Authors and sources are their own branches. A Markdown viewer with Mermaid support draws it as a picture.
3. **Answer questions from the Hub.** Read the record files the map names. Say which record and passage each answer comes from.

The map is generated. Never draw or edit it by hand.`,
    HUB_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
  status: page([
    `# /slx:status

You report progress on a learning path.

1. **Run the CLI.** \`npx speclearn status [course-id]\`.
2. **Explain each source's state.** The steps are \`ingested\`, \`read\`, \`tested\` and \`learned\`. A source is \`learned\` only when its locked quiz is passed and its takeaways are accepted. \`skipped\` is never learned. \`invalidated\` means a recorded hash or signature no longer matches; say what the CLI names as the reason.
3. **Name the next step** for the source the learner is on: \`/slx:start\`, \`/slx:read\`, \`/slx:verify\` or \`/slx:collect\`.

Use the module ids exactly as the CLI prints them. Do not infer progress from files.`,
    HUB_MODE,
    STATE_RULES,
    LANGUAGE,
  ]),
} as const;

const DESCRIPTIONS: Record<keyof typeof LEARNING_COMMAND_TEMPLATES, string> = {
  propose: "Plan a learning path with one module per source, in reading order",
  ingest: "Save a private copy of an article and add it to a learning path",
  pretest: "Optional test before reading: lock the quiz and show only the score",
  start: "Open a source for reading and discuss it with the mentor",
  explain: "Discuss a highlighted passage and save the highlight",
  read: "Record that the learner has finished reading a source",
  verify: "Write, lock and run the quiz for a source",
  collect: "Propose takeaways, terms, facts, the author and a source card, and promote accepted ones to the Hub",
  map: "Show the mind map of a subject in the Hub",
  status: "Show each source's step state in a learning path",
};

export function learningGuardrails(extraLines: string[] = []): string {
  return [
    "## SpecLearn Guardrails",
    "- SpecLearn CLI commands are deterministic and make no LLM API calls.",
    "- Preserve existing user-authored content outside SpecLearn managed markers.",
    "- Use `/slx:propose`, `/slx:ingest`, `/slx:pretest`, `/slx:start`, `/slx:explain`, `/slx:read`, `/slx:verify`, `/slx:collect`, `/slx:map` and `/slx:status` for source-based learning.",
    "- Every session is in one mode. Source mode: write only inside the active `.speclearn/sources/<source-id>/` folder. Hub mode: read `hub/`, never write to it.",
    "- Never read or write files under `.speclearn/state/`, and never write to `hub/`. Only the CLI writes there.",
    "- Ground every statement in the source and point to the passage. Label anything from outside the source.",
    "- Do not summarize a whole source before its test is passed.",
    "- Write a quiz to disk and lock it before showing any question. Never edit a locked quiz.",
    "- On a failed test, name the passages to re-read. Do not reveal the correct answers.",
    "- Propose records only after a pass. Only `speclearn hub accept` adds a record to the Hub.",
    "- Never mark a step done from the learner's or your own say-so, except the read confirmation, which the learner gives explicitly.",
    "- Answer in the learner's language. Keep commands, file names and schema keys in English.",
    ...extraLines,
  ].join("\n");
}

export const learningTemplateSet: TemplateSet = {
  commands: Object.fromEntries(
    Object.entries(LEARNING_COMMAND_TEMPLATES).map(([name, template]) => [
      name,
      { template, description: DESCRIPTIONS[name as keyof typeof DESCRIPTIONS] },
    ]),
  ),
  managedSection: (extraLines: string[] = []) =>
    `${START}\n${learningGuardrails(extraLines)}\n${END}`,
  cursor: {
    description: "SpecLearn /slx source-based learning commands and guardrails",
    extraLines: ["- Use the `.speclearn/specs/` learning path and module data for active learning context."],
  },
};
