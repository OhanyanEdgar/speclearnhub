# Design

## Context

The old modes (`sandbox`, `workspace`, `chaos`) are studied in `docs/mode-approaches.md`. The new modes reuse their approaches (isolation by folder, scope stored as data, fail-closed collision checks, hash locks, checksummed state) and none of their code.

## Goals / Non-Goals

**Goals**
- The whole loop (ingest, read, confirm, test, collect, hub) works with plain files.
- The old modes keep working and their tests stay green.
- The old code can later be deleted without touching the new code.

**Non-Goals**
- The reader screen (Phase 2), practice and review (Phase 3).
- Deleting anything.
- PDF ingestion.

## Decisions

### New code imports no old mode code
New modules import only from each other and from `src/adapters/`. They do not import `src/sandbox/`, `src/commands/verify.ts`, `src/security/`, `src/state/`, `src/lint/`, `src/parser/` or the v1 schema. Hashing, state, course loading and the introduction preference are written again in `src/learning/` and `src/source/`.

### One repository, one kind
The old state code drops unknown fields when it rewrites `progress.json`, so the two state formats cannot share the file. The learning state carries `schema_version: "2.0"`. Shared commands (`start`, `status`, `skip`, `verify`, `list`) read the kind from the state file, or from the course when the state is empty, and each side refuses the other's repository with a clear message.

### The mode follows from the command
`src/learning/modes.ts` maps every command to `source` or `hub`. A scoped writer takes a root folder and refuses any path outside it. Source-mode commands get a writer rooted at the active Source folder; Hub-mode commands get one rooted at the Hub. State is written only by the state module.

### Passages are visible markers in `source.md`
Each content block (paragraph, list, quote, code block, table) is preceded by a line `[pN]`. Headings are not numbered. The marker is readable in a text editor and in a Markdown preview. `content_hash` is the SHA-256 of the whole file, so any edit invalidates the quiz written from it.

### Quote matching
A quoted passage must appear in the passage it names. Matching ignores line wrapping and Markdown emphasis marks, and nothing else.

### Quiz answers
`choice` answers are zero-based indexes into `options`. `order` lists `options` in any order and gives the correct sequence as indexes in `answer`. `number` accepts an optional `tolerance`. Options are shuffled per attempt with a seed from the quiz hash and the attempt number, so the printed paper and the grading agree.

### Three ways to run a quiz
Interactive in a terminal; `--print` for the question paper of the next attempt; `--answers <file>` to grade answers collected by the mentor. Only a graded run records an attempt. Open answers carry the rubric points the mentor judged as met; they are stored and shown and never counted.

### Learned means tested and collected
A module's step moves `ingested`, `read`, `tested`, `learned`. It becomes `learned` (status `completed`) when the quiz is passed, at least one takeaway is accepted, and no proposed record is waiting.

### Hub merges
Accepting a record whose id already exists is refused, with two exceptions from the Hub rules: a fact gains a source (and becomes `corroborated`), and an author gains a source. `conflicts_with` and `related` are written on both records. A proposal may name records it `supersedes`; accepting it marks those `superseded`.

### Templates beside the old ones
`src/adapters/learning-templates.ts` holds the new command set. Adapters take a template set as a parameter; the old set stays the default, so their output for code courses does not change. `speclearn init --learning` applies the new set.

## Risks / Trade-offs

- A web page may convert poorly. The learner can save the article as Markdown and ingest the file.
- The answer key sits in `quiz.yaml`. The lock protects against a changed test, not against the learner reading the file.
- `--learning` is a temporary flag. It becomes the only behaviour when the old modes are removed.

## Migration Plan

None. v1 courses keep working until the deletion change.
