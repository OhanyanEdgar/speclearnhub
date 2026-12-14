# Proposal

## Why

SpecLearn teaches from a code repository. The fork teaches from written sources (posts, articles, course modules), so a learner can follow a learning path on any subject and keep what they learned in one knowledge base. `FORK-GUIDE.md` defines the target; this change is its build step.

## What Changes

- Add COURSE-SPEC 2.0: a course has a `hub` path, each module has a `source` path and quiz settings, and the course-level `mode` field is gone.
- Add `source` mode: one enclosed folder per source under `.speclearn/sources/<source-id>/`, holding the private copy in numbered passages, metadata, annotations, worked examples, the locked quiz and proposed records.
- Add `hub` mode: one knowledge base under `hub/` with five record types (takeaway, term, fact, author, source card), a generated index and one generated mind map per subject.
- Add the CLI commands `source add`, `read --confirm`, `annotate`, `quiz lock`, `quiz run`, `quiz retire`, `hub propose`, `hub accept`, `hub reject` and `hub map`.
- Make `start`, `status`, `skip`, `validate`, `lint`, `list` and `verify --all` work on learning paths.
- Add a second set of `/slx` templates with the mentor rules for reading, testing and collecting, and `speclearn init --learning` to set up a learning repository with them.
- Keep every existing mode, command and template working. The new code sits beside the old code and imports none of it. Removing the old modes is a separate change that starts only after the learner confirms.

## Capabilities

### New Capabilities
- `source-mode`: Ingest a source, read and annotate it, and keep all work on it inside one folder.
- `locked-quiz-verification`: Lock a quiz by hash before the learner sees it, grade exact questions with no LLM, and record signed results.
- `hub-mode`: Propose, accept and reject records, and generate the index and the subject maps.

### Modified Capabilities
- `course-spec-format`: Add schema version 2.0 beside 1.0.
- `cli-entrypoint`: Add the new commands and route shared commands by repository kind.
- `agent-adapter-system`: Generate the learning template set for every supported agent.
- `project-bootstrap`: Initialize a learning repository.

## Impact

New modules under `src/source/`, `src/hub/`, `src/learning/` and `src/schema/`; changes to `src/cli.ts`, `src/adapters/` and `src/init/`. New runtime dependencies for turning a web page into Markdown: `@mozilla/readability`, `linkedom`, `turndown` and `@joplin/turndown-plugin-gfm`. The CLI still makes no LLM calls. A repository holds either code courses or learning paths, never both, until the old modes are removed.
