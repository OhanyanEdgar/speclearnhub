# Mode approaches: what the old modes do and what the new ones keep

Study note for the fork described in `FORK-GUIDE.md`. It records how `sandbox`, `workspace` and `chaos` work today, which approaches the new `source` and `hub` modes reuse, and what happens to every code-course feature. This file is deleted in the deletion step.

## How the old modes work

All three modes share one entry point, `startCourse` in `src/sandbox/start.ts`. The mode is picked as CLI flag, then the course's `mode` field, then `sandbox`.

| Question | `sandbox` | `workspace` | `chaos` |
| --- | --- | --- | --- |
| Where the learner works | `.speclearn/sandbox/<course-slug>/`, created by `createSandboxDirectory` | The real project files | The real project files |
| Where tests run | Inside that folder (`executionRoot` in `src/commands/verify.ts`) | Project root | Project root |
| What limits edits | The folder itself | `target_files` per module, enforced by the mentor template and checked by lint | `target_files`, same as `workspace` |
| Difference in code | Own folder | Same code path as `chaos` | Same code path as `workspace`; only the label differs |

### Isolation

- `sandbox` isolates by folder. Everything the learner and mentor write goes under one path derived from the course id (`courseSlug`), so a course can be thrown away by deleting a folder.
- A second level, `--worktree`, isolates by git checkout (`createLearningWorktree`): a new branch and a sibling folder. It needs a git repository with a clean tree.
- The path of the isolated space is stored in the course's progress (`sandbox.path`), and later commands resolve their working folder from that record, not from the current folder.

### Scoped writes

- `workspace` lets the mentor touch the real thing, but only the paths a module declares in `target_files`. The scope is data in the COURSE-SPEC, not code.
- Lint rejects a scope that leaves the project (`lint.target.unsafe_path`, `lint.reference.outside_project`).
- The CLI never edits learner files. The only thing it writes is progress state. Agents are told never to read or write `.speclearn/state/`.

### Collision detection

- `findCourseCollisions` (`src/sandbox/collisions.ts`) runs before any state changes. It compares the new course's declared paths with those of every unfinished course on the same branch.
- Two paths collide when they are equal or one contains the other (`targetOverlap`), after both are made absolute.
- If a scope is unknown (no declared paths), the check assumes a collision and demands isolation. It fails closed.
- The start is refused with a typed error (`CourseCollisionError`) that names the courses and paths. Nothing is written until the learner picks a resolution.

### State recording

- One file, `.speclearn/state/progress.json`, holds every course. Writes go to a temporary file and are renamed into place.
- Every module entry carries `state_updated_at` and a `state_checksum` (SHA-256 of its fields plus the course id). On read, an entry whose checksum does not match becomes `invalidated`.
- A module becomes `completed` only inside `verifyModule`, after the test command exits 0. `writeProgress` refuses a completed module that has no signature and no file hashes.
- Test files are hashed at the first check and compared on every later one (`src/security/integrity.ts`). A changed, missing or undeclared file stops verification.
- `verify --all` re-runs every completed module and downgrades any that fails to `invalidated`. Prerequisites are re-evaluated after every change (`reconcilePrerequisiteAvailability`), so an invalidated module locks what depends on it.

## Approaches carried into the new modes

The new code applies these ideas and shares no code with `src/sandbox/`, `src/commands/verify.ts`, `src/security/integrity.ts`, `src/state/progress.ts`, `src/lint/` or the v1 schema.

| Approach | From | In `source` mode | In `hub` mode |
| --- | --- | --- | --- |
| Isolation by folder | `sandbox` | One folder per Source, `.speclearn/sources/<source-id>/`. Every Source-mode write of the CLI is resolved against that folder and refused if it lands outside | Not used |
| Scope stored as data, checked before writing | `workspace` (`target_files`) | The module's `source` path is the scope | The course's `hub` path is the scope. Only five record folders, `INDEX.md` and `maps/` can be written, and only by the CLI |
| Reject a scope that leaves the repository | lint path rules | `source` must be `sources/<id>` | `hub` must stay inside the repository |
| Fail-closed collision check before any write | `collisions.ts` | `source add` refuses an id that already exists and a text that was already ingested under another id | `hub accept` refuses an id that already exists with another type, and merges only where the rules allow (a fact gaining a source, an author gaining a source) |
| Resolve location from recorded state | `sandbox.path` | Commands find the Source through the course module, not through the current folder | The Hub path comes from the course |
| Hash lock, compared on every use | `test_files` lock | The quiz file and the source text | Not used |
| Only one command can record a pass | `verifyModule` | `quiz run` | `hub accept` checks for that pass |
| Checksummed entries, invalid on mismatch | `progress.json` | Same idea, new state code | Same |
| Atomic write of state | `writeProgress` | Same idea | Same; also used for Hub files |
| Audit that re-checks everything | `verify --all` | Quiz hashes, source hashes, result signatures | Record structure, index and maps up to date |

One rule follows from the state design. The old and the new state formats cannot live in one `progress.json`: the old code drops fields it does not know when it rewrites the file. Until the deletion step, a repository is therefore either a code-course repository or a learning repository. The CLI checks this and refuses to mix them.

## Old features and their decisions

The guide's table of seven features is confirmed by the code. The list below is the full inventory found in the code; it is longer than the guide's table. The learner approves it before the deletion step.

| Old feature | Where it lives | What it does for code | Learning use | Decision |
| --- | --- | --- | --- | --- |
| Modes `sandbox`, `workspace`, `chaos` | `mode` in the schema; `--sandbox`, `--workspace`, `--chaos` on `start`; `mode` and `sandbox` in state | Choose where the learner works | None as modes. The approaches are kept (table above) | Drop the modes, keep the approaches |
| Sandbox folder | `createSandboxDirectory` | Isolated practice folder | One enclosed space per source | Adapt, as the Source folder |
| `worktree` | `--worktree`, `createLearningWorktree`, `createLearningBranch` (unused) | Isolates parallel courses in separate git checkouts | None beyond what a Source folder gives | Drop |
| Collision check | `collisions.ts`, `--continue-on-branch` | Stops two courses editing the same files | Duplicate Source and duplicate Hub record checks | Adapt, new code |
| `target_files` | Schema, lint, templates | Limits which files the agent may edit | The mentor writes only inside the active Source | Already carried over as the Source write rule |
| `baseline` | `verify --baseline`, `initial_failure_verified`, `lint --check-tests` (`src/lint/live.ts`) | Proves tests fail before work starts | A pre-test before reading | Adapt, as the optional pre-test |
| `test_command` | `verifyModule`, `runCommand` | Runs the module's tests with no LLM | The CLI grading exact quiz questions | Already carried over as `quiz run` |
| `test_files` | `src/security/integrity.ts`, `test_file_sha256` | Locks test files by hash | The quiz locked by hash | Already carried over as `quiz lock` |
| `regression_command` | `verifyModule`, `verifyAllModules` | Catches breakage elsewhere | Questions from earlier sources come back | Adapt, in `/slx:review` (Phase 3) |
| `rubric_checks` and the git diff review | Schema, `/slx:verify` template | Mentor reviews the diff against a checklist | `rubric` points on open quiz questions | Adapt, as the open-question rubric |
| `verify --all` | `verifyAllModules` | Re-runs tests for completed modules | Re-checks quiz hashes, source hashes and result signatures | Adapt, new code under the same command |
| `scratchpad` | `.speclearn/scratchpad/`, `createScratchpadExample` (used only in a test), `harness_rules.scratchpad_enabled` | Micro-examples that explain a concept | Short worked examples saved in the Source | Adapt, as `examples.md` in the Source |
| `context_sources` | Schema, lint (`lint.reference.adr_missing`, `remote_unavailable`) | Points the mentor at ADRs, MCP resources and a reference repo | None. The source text is the only context | Drop |
| `harness_rules` | Schema (`socratic_mode`, `allow_full_code_spoiler`, `scratchpad_enabled`) | Tunes the code mentor | None. The mentor rules are fixed in the templates | Drop. **Not in the guide's table** |
| `universal_concepts`, `arch_context` | Required module fields | Tie a module to concepts and to the repository's architecture | None. A module is tied to its source | Drop. **Not in the guide's table** |
| `author`, `tier`, `level`, `estimated_hours`, `locale` | Required course fields | Describe a code course | Useful as optional course details | Carry over as optional fields. **Not in the guide's table**; the guide's example omits them, so they can no longer be required |
| `/slx:recap` and notes | Template, `speclearn notes`, `src/notes.ts`, `auto_recap`, `track_notes`, the managed `.gitignore` block, `.speclearn/notes/` | Writes a note per module from the code diff | `/slx:collect` and the Hub | Drop, replaced. The guide names only `/slx:recap`; the `notes` command and the two settings go with it |
| Course introduction | `course_intro` setting, `--intro`, `--no-intro`, `course_start_history` | Short welcome on the first start | Same use for a learning path | Carry over, new code |
| `skip` | `speclearn skip`, `skipped`, `skipped_mastered` (never set by any code) | Skips a module without credit | Skipping a known article | Carry over, new code. `skipped_mastered` is dropped |
| Statuses and prerequisites | `locked`, `available`, `in_progress`, `completed`, `skipped`, `invalidated` | The learning path | Same | Carry over, new code, with step states added |
| Static lint rules for code | `src/lint/static.ts`: test-file, assertion, command-path, target and ADR rules | Catch weak tests and broken references | A small lint for learning paths (source paths, quiz settings, reading order) | Adapt, new code. The code rules are dropped |
| Course install | `speclearn add`, `speclearn list`, `src/courses/library.ts` | Installs a COURSE-SPEC package from a path, URL or GitHub | Sharing a learning path without its sources. Not asked for in the guide | **Open: the guide is silent.** It only works with v1 courses. Default if not decided: drop `add`, keep `list` as new code |
| Mentor rules for code | Templates: 8-line code limit, three hint tiers, `TODO(speclearn)` stubs | Socratic code mentoring | The mentor rules in the guide | Drop, replaced |
| v1 schema | `src/schema/course-spec.ts`, `schemas/course-spec.v1.schema.json`, `.speclearn/course-spec.v1.schema.json`, `src/parser/load-spec.ts` | COURSE-SPEC 1.0 | None | Drop after v2 is proven |
| Example courses and fixtures | `examples/`, `test-fixtures/` | Two code courses, three fixtures | One example learning path | Drop, replace with a v2 example |

## Things that do not fit the guide

- **`initializeWorkspace` and "workspace initialized".** `src/init/initialize.ts` and its CLI messages use the word for the project folder, not for the mode. The vocabulary search will hit them, so they are renamed in the deletion step.
- **OpenSpec specs.** `openspec/specs/` describes the old behaviour (`learning-sandbox-isolation`, `concept-scratchpad`, `learning-recap-notes` and others), and `openspec/changes/archive/` holds the history. The guide's search covers "the docs". Proposed reading: the live specs are updated by the deletion change, and the archive is history and stays. The learner confirms.
- **`CHANGELOG.md`.** It records past releases in the old vocabulary. Proposed reading: history, stays.
- **Generated agent files in this repository** (`.claude/`, `.github/`, and so on) are not edited. They are for developing speclearn itself with OpenSpec, not output of the `/slx` templates.
- **Quiz answers need a learner.** The old verification ran a shell command, so an agent could run it unattended. A quiz needs the learner's answers. `quiz run` therefore has three forms: interactive in a terminal, `--print` to show the question paper, and `--answers <file>` to grade answers the mentor collected in the chat.
