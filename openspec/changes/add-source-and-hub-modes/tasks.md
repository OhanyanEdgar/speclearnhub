# Tasks

## 1. Study

- [x] 1.1 Write `docs/mode-approaches.md` with the approaches worth keeping and a decision for every old feature.

## 2. Schema and modes

- [x] 2.1 Add COURSE-SPEC 2.0 as a Zod schema and generate `course-spec.v2.schema.json` beside the v1 file; verify schema tests cover the guide's example, unknown v1 fields, cycles and duplicate ids.
- [x] 2.2 Add the mode map and the scoped writer; verify tests cover a write outside the scope.
- [x] 2.3 Add the learning state with checksums, atomic writes and the repository-kind check; verify tests cover tampering and mixed repositories.

## 3. Commands

- [x] 3.1 Implement `source add` for URLs and files with numbered passages, metadata and the course module; verify tests cover HTML, Markdown, duplicates and a new course.
- [x] 3.2 Implement `start`, `read --confirm`, `annotate`, `skip` and `status` for learning paths; verify tests cover prerequisites and step states.
- [x] 3.3 Implement `quiz lock`, `quiz run` (interactive, `--print`, `--answers`, `--pretest`) and `quiz retire`; verify tests cover every refusal in the CLI rules, grading of each question type, retakes and a changed source.
- [x] 3.4 Implement `hub propose`, `hub accept`, `hub reject` and `hub map` with the index and maps; verify tests cover the five record types, refusals, merges and the learned state.
- [x] 3.5 Extend `validate`, `lint`, `list` and `verify --all`; verify CLI tests cover both repository kinds.

## 4. Templates

- [x] 4.1 Add the learning template set with the mentor rules and make adapters take a template set; verify adapter tests show unchanged output for the old set and the new commands for every agent.
- [x] 4.2 Add `speclearn init --learning`; verify init tests cover folders, schema copy and ignore rules.

## 5. Proof

- [x] 5.1 Take one article through all six steps in a fresh learning repository and report. Done as a dry run in which the implementing agent played the learner; the learner's own run is still open.
- [x] 5.2 Run the full test suite, type check and lint.
