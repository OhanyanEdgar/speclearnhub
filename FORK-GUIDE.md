# SDL fork guide: source-based learning

Dec 12, 2026 · @Edgar

## Purpose

This guide tells a coding agent how to change a fork of [speclearn](https://github.com/hugomsm/speclearn) so it teaches from written sources (posts, articles, course modules) instead of from a code repository. The result is a learning flow for any subject.

How to use it:

1. Fork `hugomsm/speclearn` and clone the fork.
2. Save this guide in the fork as `FORK-GUIDE.md`.
3. Tell the agent: "Read FORK-GUIDE.md. Implement Phase 1 only. Follow the rules for the implementing agent."

Rules for the implementing agent:

- Keep the MIT `LICENSE` file and the original copyright notice.
- Work in this order: study the old modes, build the new ones, prove they work, and only then delete the old ones. Never delete first.
- **Study.** Before writing any code, read how `sandbox`, `workspace` and `chaos` are implemented. Write a short note, `docs/mode-approaches.md`, on the approaches worth carrying over: how isolation is done, how writes are scoped, how collisions are detected, how state is recorded. The note also lists every old feature slated for deletion with a decision (carry over, adapt or drop) and its learning use, if any. The learner approves that list before the deletion step.
- **Build.** Write two new execution modes, `source` and `hub`, as new code beside the old modes. They apply the approaches from the note: `source` takes isolation from `sandbox`, `hub` takes scoped writes to the real thing from `workspace`. The new code does not import from or edit the old mode code.
- **Prove.** The new modes are done when their tests pass and one article has gone through all six steps of the loop end to end. Then stop and report. Deletion starts only after the learner confirms.
- **Delete.** Remove the three old modes completely: their code, CLI flags, schema values, templates, docs, tests and example courses. Remove everything else that only serves code courses too: git worktree handling, the baseline check, test-command verification, the code scratchpad, `context_sources` and the v1.0 schema.
- Remove one feature per commit, so each removal can be reviewed and reverted. The remaining test suite must be green after every commit.
- Leave no code-course vocabulary behind. After the deletion, a search of `src/`, the templates, the schema and the docs for `sandbox`, `workspace`, `chaos`, `worktree`, `test_command`, `test_files`, `target_files`, `regression_command`, `baseline` and `scratchpad` returns nothing. `docs/mode-approaches.md` is deleted at this point as well. Two exceptions: `FORK-GUIDE.md` itself, and hits that belong to build tooling and not to the old features (for example a package-manager setting); the agent lists each such hit with its reason.
- Find where the `/slx` command templates and adapters are generated in `src/` before editing. Change the templates, never the generated files in `.claude/`, `.github/`, `.cursor/`, `.gemini/` or `.agents/`.
- Add the new schema as `course-spec.v2.schema.json` beside the v1.0 schema until the deletion step. Code courses written for v1.0 are not supported afterwards.
- Every new CLI command ships with tests in `tests/`.
- The repo has an `openspec/` folder. If it holds change proposals, write each change from this guide as a proposal there before coding it.
- Where this guide and the code disagree, stop and ask. Do not guess.

## The learning loop

Each source goes through six steps, and a source counts as learned only when its locked test passes and its takeaways are accepted.

1. **Ingest.** The learner gives a URL or a file. The tool saves a private copy as Markdown.
2. **Read.** The tool opens a reading copy. The learner highlights text, adds comments, and discusses any highlight with the mentor.
3. **Confirm.** The learner states that the reading is done. The CLI records it.
4. **Test.** The mentor writes a test from that source only. The CLI locks it before the learner sees a question, then runs it.
5. **Collect.** After a pass, the mentor proposes records from the article: takeaways, terms, facts, its author and a source card. The learner accepts, edits or rejects each one.
6. **Hub.** The CLI writes only accepted records to the Hub, each linked to its source and passage, and redraws the subject's map.

A failed test goes back to step 2, at the passages the wrong answers point to. The learner can retake after re-reading; the questions stay the same.

An optional pre-test can run between steps 1 and 2. The quiz is then written and locked at ingest, and the learner takes it before reading. It shows only the score. The same locked quiz is the final test in step 4, so the two scores show what the reading added.

The loop runs in two execution modes. Every session is in exactly one of them:

- **Source mode: one enclosed space per source.** Steps 1 to 5 happen here. A Source holds the copy of the article, the highlights, comments and discussion, the locked quiz and the proposed records. The mentor may write only inside the active Source. Nothing in one Source affects another Source or the Hub, so the learner can explore, be wrong and discard freely.
- **Hub mode: the one knowledge base.** Step 6 is the only way in: an approved record is promoted from its Source to the Hub by the CLI. Browsing the map, asking questions across subjects, review, practice and conflict handling also run in Hub mode. The mentor can read the Hub but never writes to it.

The tool runs in its own learning repository (for example `learning/`), whose only purpose is learning and collecting knowledge for later use. A learning path on any subject, such as "Personal finance basics", is one course; each source is one module.

## What stays and what changes

The fork keeps speclearn's three layers (COURSE-SPEC, mentor rules, deterministic CLI) and its integrity mechanism, and removes everything that exists only for code courses.

| speclearn today | In the fork |
| --- | --- |
| COURSE-SPEC with `modules[]` and `prerequisites`, stored at `.speclearn/specs/<id>.course.md` ([reference](https://www.speclearn.dev/docs/course-spec)) | Kept. The course-level `mode` field is removed, because the mode now follows from the command being run. The course gets a `hub` path; each module gets a `source` path and quiz settings |
| Modes `sandbox`, `workspace` and `chaos`, with sandbox isolation, git worktrees, `target_files` and collision checks | Removed completely. Two new modes are written from scratch: `source` and `hub`. They keep the approach (isolation, scoped writes) and share no code with the old modes |
| `context_sources` (ADRs, MCP resources, reference repo) | Removed |
| `verification.test_command`, `test_files`, `regression_command`, `rubric_checks` | Removed. A locked quiz replaces the test fields; the regression idea returns as review of earlier sources in Phase 3 |
| Baseline check: tests must fail before work starts ([reference](https://www.speclearn.dev/docs/verification)) | Removed. The read confirmation and the quiz lock replace it; the idea returns as the optional pre-test |
| Files locked by hash; progress in `.speclearn/state/progress.json` with signature and checksum | Kept. Applied to the quiz file and quiz results |
| Statuses `completed`, `skipped`, `invalidated` | Kept. Step states are added inside a module: `ingested`, `read`, `tested`, `learned` |
| `/slx:recap` writes notes to `.speclearn/notes/<course-id>.md` ([reference](https://www.speclearn.dev/docs/slx-commands)) | Removed. `/slx:collect` and the Hub replace it |
| `/slx:explain` with a code scratchpad | Changed. It discusses a highlighted passage. The code scratchpad is removed; the idea returns as short worked examples saved in the Source |
| Mentor rules for code: 8-line code limit, code hint tiers ([reference](https://www.speclearn.dev/docs/socratic-agent)) | Removed. The mentor rules in this guide replace them |
| Five adapters: `claude`, `copilot`, `cursor`, `antigravity`, `generic` ([reference](https://www.speclearn.dev/docs/adapters)) | Kept. The shared templates are rewritten so every adapter gets the new commands |

New folders:

- `.speclearn/sources/<source-id>/`: one Source. It holds the private copy, metadata, annotations, the locked quiz and proposed takeaways. Ignored by git by default.
- `hub/` at the repository root: the Hub, which is the knowledge base. Tracked in git.

Each code-course feature is checked for a learning use before it is deleted. The table gives the decision for each; the agent confirms during the study step that the code supports it and reports anything that does not fit.

| Old feature | What it does for code | Learning use | Decision |
| --- | --- | --- | --- |
| `baseline` | Proves the tests fail before any work starts | A pre-test before reading: shows what the learner already knows, measures the gain afterwards, and lets a known article be skipped | Adapt, as an optional pre-test |
| `regression_command` | Runs a wider test suite to catch breakage elsewhere | After new takeaways are accepted, re-asks questions from earlier sources to catch forgotten or contradicted knowledge | Adapt, in `/slx:review` (Phase 3) |
| `scratchpad` | Holds micro-examples that explain a concept, followed by an understanding check | Short worked examples during the discussion of a passage, saved in the Source | Adapt, as examples in the Source |
| `test_command` | Runs the module's tests with no LLM | The CLI grading exact quiz questions | Already carried over as `quiz run` |
| `test_files` | Locks test files by hash | The quiz locked by hash | Already carried over as `quiz lock` |
| `target_files` | Limits which files the agent may edit | The mentor writes only inside the active Source | Already carried over as the Source write rule |
| `worktree` | Isolates parallel courses in separate git checkouts | None beyond what a Source folder already gives | Drop |

An adapted feature gets a new name and new code. The old name and the old code are still deleted.

## Rules for the mentor agent

The mentor helps the learner understand the source, and it never does the understanding for them. These rules replace speclearn's code-mentoring rules in the shared template.

While the learner reads:

- Ask one focused question at a time and wait for the reply.
- Ground every statement in the source. Point to the passage. If the source does not cover something, say so before adding outside knowledge, and label it as outside the source.
- Do not summarize the whole source before the test is passed. Explaining a highlighted passage is allowed.
- A short worked example may be used to explain a passage. Keep it to a few lines, save it in the Source's `examples.md`, label it as not from the source, and follow it with one question that checks understanding.
- When the learner states something wrong, ask a question that exposes the gap. Do not correct it silently.
- When asked "just tell me", give a smaller hint or point to the passage.
- Answer in the learner's language. Keep commands, file names and schema keys in English.

When writing the test:

- Write the quiz file directly to disk and run the lock command. Never print questions or answers in the chat before the lock.
- Use only the source text. Do not use the learner's highlights, comments or discussion to pick questions.
- Cover the article's key terms and facts as well as its main claims.
- Never edit a locked quiz. A bad question is retired through the CLI with a reason.

After the test:

- On a failure, name the passages to re-read. Do not reveal the correct answers.
- Propose records only after a pass: takeaways, terms, facts, the author and a source card. Phrase each takeaway as a single claim the learner could apply.
- Give every proposed record its passage, one subject and one or more topics. Reuse subject and topic names that already exist in the Hub before inventing new ones.
- In Source mode, write only inside the active Source folder.
- Never write to `hub/` or `.speclearn/state/` directly, in either mode. Only the CLI writes there.
- Never mark a step done from the learner's or your own say-so, except the read confirmation, which the learner gives explicitly.

## Commands

The fork adds new agent commands for ingesting, pre-testing, confirming, collecting records, mapping, practice and review, changes the five it keeps, and removes `/slx:recap`. Each agent command calls the CLI for anything that records state.

| Step | Mode | Agent command | CLI it calls | Status |
| --- | --- | --- | --- | --- |
| Plan a path | Hub | `/slx:propose <goal>` | `speclearn validate`, `speclearn lint` | Changed: proposes a course with one module per source, in a sensible reading order |
| Ingest | Source | `/slx:ingest <url-or-file>` | `speclearn source add <url-or-file>` | New: creates the Source, saves the copy split into numbered passages, saves the metadata, adds a module to the course |
| Pre-test (optional) | Source | `/slx:pretest <module>` | `speclearn quiz lock <module> --pretest`, then `speclearn quiz run <module> --pretest` | New: writes and locks the quiz before reading and runs it once, showing only the score |
| Read | Source | `/slx:start <module>` | `speclearn start <module>` | Changed: opens the reading copy and starts the discussion. All old mode, worktree and branch flags are removed |
| Discuss | Source | `/slx:explain <quote or question>` | `speclearn annotate <module>` | Changed: discusses a passage and saves the highlight and comment |
| Confirm | Source | `/slx:read` | `speclearn read <module> --confirm` | New: records the confirmation time |
| Test | Source | `/slx:verify` | `speclearn quiz lock <module>` (skipped if already locked by a pre-test), then `speclearn quiz run <module>` | Changed: writes, locks and runs the quiz |
| Collect | Source, then Hub | `/slx:collect` | `speclearn hub propose`, `speclearn hub accept <id>`, `speclearn hub reject <id>` | New: replaces `/slx:recap`. Proposes takeaways, terms, facts, the author and a source card. Accepting promotes a record from the Source to the Hub |
| Map | Hub | `/slx:map <subject>` | `speclearn hub map <subject>` | New: shows the subject's mind map. The map is also redrawn after every accept |
| Progress | Hub | `/slx:status` | `speclearn status` | Changed: shows each source's step state |
| Practice (Phase 3) | Hub | `/slx:practice` | `speclearn practice <module>` | New: apply accepted takeaways to a real task |
| Review (Phase 3) | Hub | `/slx:review` | `speclearn hub review` | New: spaced questions on accepted takeaways, terms and facts, including questions from earlier sources |

CLI rules:

- `speclearn quiz lock` refuses to run before `speclearn read --confirm` for that module, unless it is called with `--pretest`.
- `speclearn quiz run --pretest` runs once per module and only before the read confirmation.
- `speclearn quiz run` refuses to run on a quiz that is not locked or whose hash changed, and, without `--pretest`, before the read confirmation.
- `speclearn hub accept` refuses a record whose module has no passing quiz result, and a record with no subject, topic or passage.
- `speclearn skip` keeps working: a skipped source is never shown as learned.

## Data formats

Plain-text files carry the loop: the course module, the Source files (metadata, annotations, quiz) and the five kinds of Hub record. Git and any AI assistant can read them.

Repository layout:

```
learning/
  .speclearn/
    specs/<course-id>.course.md
    sources/<source-id>/                 # one Source per article, git-ignored
      source.md                          # private copy, in numbered passages
      meta.yaml
      annotations.yaml                   # highlights, comments, discussion
      examples.md                        # short worked examples from the mentor
      quiz.yaml                          # locked by hash
      proposed/<record-id>.md            # waiting for accept or reject
    state/progress.json                  # CLI only
  hub/                                   # the Hub: the knowledge base
    INDEX.md                             # generated by the CLI
    maps/<subject>.md                    # generated mind map, one per subject
    takeaways/<id>.md                    # claims the learner adopted
    terms/<id>.md                        # buzzwords and their meaning
    facts/<id>.md                        # well-known facts
    authors/<id>.md
    sources/<id>.md                      # source cards: public details only
```

A module (inside the COURSE-SPEC frontmatter):

```yaml
schema_version: "2.0"
id: personal-finance-basics
title: Personal finance basics
hub: hub
modules:
  - id: compound-interest
    title: How compound interest works
    prerequisites: []
    source: sources/compound-interest
    verification:
      pass_score: 0.8
      min_questions: 8
```

Source metadata (`meta.yaml`):

```yaml
id: compound-interest
title: <title of the article>
url: <original URL>
author: <author>
kind: article            # article | post | course-module | doc
ingested_at: 2026-12-12
content_hash: <sha256 of source.md>
```

At ingest, `source.md` is split into numbered passages (`p1`, `p2`, and so on). Highlights, quiz questions and Hub records point to a passage by its id and quote its exact words, so every item can be traced back and reopened at the right place.

Annotations (`annotations.yaml`):

```yaml
- id: a1
  passage_id: p4
  quote: "<exact words from source.md>"
  comment: "<the learner's note>"
  discussion: "<short record of the exchange with the mentor>"
```

Quiz (`quiz.yaml` in the Source folder):

```yaml
module: compound-interest
source_hash: <content_hash of the source it was written from>
questions:
  - id: q1
    type: choice         # choice | true_false | order | number | open
    prompt: "<question>"
    options: ["<A>", "<B>", "<C>", "<D>"]
    answer: 1
    passage_id: p4
    passage: "<exact words from source.md that settle it>"
  - id: q7
    type: open
    prompt: "<explain in your own words ...>"
    rubric: ["<point 1 from the source>", "<point 2>"]
    passage_id: p9
    passage: "<exact words>"
```

Takeaway (`hub/takeaways/<takeaway-id>.md`):

```markdown
---
id: interest-on-interest
type: takeaway
subject: personal-finance
topics: [compound-interest, saving]
source: compound-interest
author: <author-id>
url: <original URL>
passage_id: p4
passage: "<exact words from the source>"
accepted_at: 2026-12-12
status: active           # active | superseded
related: []
conflicts_with: []
---
<One claim, in the learner's own accepted wording.>

When to apply: <one line>
```

The other four record types use the same header (`id`, `type`, `subject`, `topics`, `accepted_at`, `status`) and differ in the rest:

| Record | Folder | Own fields | Body |
| --- | --- | --- | --- |
| Term | `hub/terms/` | `source`, `passage_id`, `passage`, `related` | The term and a short definition |
| Fact | `hub/facts/` | `sources` (list), `passages` (list), `support`: `single-source` or `corroborated` | The statement: a definition, number, date or rule that is generally agreed |
| Author | `hub/authors/` | `sources` (list) | The name and what the author is known for |
| Source card | `hub/sources/` | `url`, `author`, `kind`, `published` | The title and one line on what the source covers. Never the copied text |

Subject map (`hub/maps/<subject>.md`), generated by the CLI as a text mind map that Markdown viewers with Mermaid support draw as a picture:

```
mindmap
  root((Personal finance))
    Compound interest
      Terms
        APR
        Principal
      Facts
        Rule of 72
      Takeaways
        Interest on interest
    Saving
      Takeaways
        Interest on interest
    Authors
      <author name>
    Sources
      <source title>
```

## Verification and integrity rules

A quiz is written by an LLM but graded by the CLI wherever an exact answer exists, and it cannot change after it is locked. This keeps as much of speclearn's "no LLM in verification" promise as written sources allow.

- **Lock before sight.** The mentor writes the quiz to disk and the CLI hashes it before any question is shown. The hash and the `source_hash` go into `progress.json`.
- **Source-bound.** Every question carries a `passage` that must appear word for word in `source.md`. `speclearn quiz lock` rejects a quiz with a passage it cannot find.
- **Mostly exact.** At least 70% of questions are exact types (`choice`, `true_false`, `order`, `number`). The CLI grades these with no LLM.
- **Open questions are separate.** The mentor grades `open` answers against the locked `rubric` points and records which points were met. Open results are shown but do not count toward `pass_score`.
- **Pass rule.** A module passes when the exact-question score reaches `pass_score` (default 0.8). Only `speclearn quiz run` can record a pass.
- **Retakes.** A retake uses the same locked questions, with options shuffled. Each attempt is recorded. Correct answers are shown only after a pass.
- **Retiring a question.** `speclearn quiz retire <question-id> --reason <text>` removes a faulty question from scoring and records the reason. The quiz hash is re-recorded with the retirement noted.
- **Changed source.** If `source.md` changes, its hash no longer matches `source_hash` and the module becomes `invalidated`.
- **Audit.** `speclearn verify --all` also re-checks quiz hashes and result signatures.

The pre-test follows the same rules with three additions. It runs once, before the read confirmation. It shows the score only: no correct answers and no passages. A pre-test score never records a pass; a learner who scores above `pass_score` may skip the article, which records it as `skipped`, not learned.

The answer key sits in the quiz file on disk. The lock stops the mentor from bending the test; it does not stop the learner from opening the file. For personal learning that is acceptable.

## Hub rules

The Hub holds only records the learner accepted, one per file, each traceable to a passage. There is one Hub for all subjects, so knowledge from different subjects can link.

- **Five record types.** Takeaway, term, fact, author and source card. A fact is common ground that sources agree on; a takeaway is one author's claim that the learner chose to adopt.
- **Acceptance is per record.** The mentor proposes records into the Source's `proposed/` folder: 3 to 7 takeaways per source, plus its key terms and facts, its author and its source card. The learner accepts, edits or rejects each one. An accepted record is promoted to its Hub folder; a rejected one is deleted.
- **Promotion is the only way in.** Nothing reaches the Hub except through `speclearn hub accept`. The Source keeps the full working record; the Hub keeps only the result.
- **One item per file.** A takeaway is a single statement plus one line on when to apply it. A term is one term; a fact is one statement. No summaries of the whole source.
- **Subject and topics.** Every record has one subject and one or more topics. The mentor proposes them and the learner approves them with the record. A record can sit under several topics.
- **Facts earn their status.** A fact starts as `single-source`. When a later source backs it, the mentor proposes adding that source, and the fact becomes `corroborated`.
- **Duplicates.** Before proposing, the mentor reads `hub/INDEX.md`. If a record already exists, it proposes adding the new source to the existing record instead of a new file. An author or source card is created once and reused.
- **Conflicts.** If a new claim contradicts an accepted one, the mentor shows both passages and asks the learner to decide: keep both with `conflicts_with` set, or mark the old one `superseded`. It never resolves a conflict on its own.
- **Index.** `hub/INDEX.md` is generated by the CLI and lists every active record by subject and topic. Nobody edits it by hand.
- **Map.** One mind map per subject, generated by the CLI from the records' subjects and topics and redrawn after every accept. The subject is the centre; topics are the main branches; terms, facts and takeaways hang under their topics; authors and sources are their own branches. Nobody draws it by hand.
- **Privacy.** Full copies of articles stay in the Source folders, which are git-ignored. `hub/` holds only the learner's wording, short quoted passages and links, so it can be shared with a team or given to an AI assistant as context.

## Build order

Phase 1 delivers the whole loop with plain files and no reader screen; the reader and the practice steps come after the loop has worked on real sources.

| Phase | Delivers | Done when |
| --- | --- | --- |
| 1. Core loop | The new `source` and `hub` modes, built beside the old ones; the v2 schema; `source add` with numbered passages, `read --confirm`, `quiz lock`, `quiz run`, `hub propose`, `hub accept`, `hub reject`, `hub map`; the five record types; rewritten `/slx` templates; the mentor rules. Last, after the learner confirms: the old modes and code-course support deleted. Reading happens in `source.md` in any text editor; highlights go through `/slx:explain`. | Three or four articles on one subject have gone through all six steps, `hub/` holds accepted records of every type, the subject map is generated, and the vocabulary search from the agent rules returns nothing |
| 2. Reader | `speclearn reader <module>` serves a local page of the source with highlight, comment and "discuss with mentor", saved to `annotations.yaml`. Failed questions link to their passage. The subject map is shown as a clickable map: a click on a branch opens the record and its passage. | A source can be read, annotated and discussed without opening the Markdown file |
| 3. Practice and review | `/slx:practice`: the learner applies accepted takeaways to a real task of their own choosing, and the mentor reviews the result against those takeaways. `/slx:review`: spaced questions on accepted takeaways, terms and facts, including questions from earlier sources to catch forgotten or contradicted knowledge. | A takeaway is marked as applied at least once, and old takeaways come back for review |

Within Phase 1, build in this order:

1. Study of the old modes, written up in `docs/mode-approaches.md`.
2. The v2 schema and the new `source` and `hub` modes.
3. `source add`, `read --confirm`, quiz lock and run with the optional pre-test, Hub commands.
4. Templates and mentor rules.
5. One article through the full loop, end to end. Stop and report.
6. After the learner confirms: deletion of the old modes and code-course support, one feature per commit.
7. The vocabulary search.

## Open questions

Five decisions are still open; the guide uses the default named in each until they are settled.

- [ ] **When is the quiz written?** Default: after the read confirmation. When the optional pre-test is used for an article, that article's quiz is written and locked at ingest instead, and the same locked quiz serves as pre-test and final test. Alternative: written and locked at ingest, hidden until the confirmation, so the reading discussion cannot influence it.
- [ ] **Pass score.** Default: 80% of exact questions, minimum 8 questions per source.
- [ ] **Name.** Default: keep the `speclearn` CLI name and `/slx` prefix in the fork. Renaming touches every template and adapter.
- [ ] **Reader form in Phase 2.** Default: a local web page served by the CLI. Alternative: a hosted page per source.
- [ ] **Where the Hub lives.** Default: `hub/` in the dedicated learning repository. Alternative: a separate repository shared with the team.

Not yet verified in the code: where the `/slx` templates and adapters are generated inside `src/`, and what the `openspec/` folder contains. The implementing agent confirms both before Phase 1 starts.

## Sources

- [speclearn repository](https://github.com/hugomsm/speclearn)
- [speclearn docs: overview](https://www.speclearn.dev/docs)
- [/slx commands](https://www.speclearn.dev/docs/slx-commands)
- [CLI reference](https://www.speclearn.dev/docs/cli)
- [COURSE-SPEC reference](https://www.speclearn.dev/docs/course-spec)
- [Verification and integrity](https://www.speclearn.dev/docs/verification)
- [Socratic agent](https://www.speclearn.dev/docs/socratic-agent)
- [Agent adapters](https://www.speclearn.dev/docs/adapters)
