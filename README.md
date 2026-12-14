<div align="center">

# SpecLearn

**Spec-Driven Learning (SDL) for Coding Agents**  
*Turn Claude Code, GitHub Copilot, Antigravity, Cursor, and any coding agent into Socratic mentors inside your IDE.*

[![NPM Version](https://img.shields.io/npm/v/speclearn?color=blue&style=flat-square)](https://www.npmjs.com/package/speclearn)
[![CI Status](https://img.shields.io/github/actions/workflow/status/hugomsm/speclearn/ci.yml?branch=main&style=flat-square)](https://github.com/hugomsm/speclearn/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)
[![Node >= 24](https://img.shields.io/badge/Node->=%2024%20LTS-brightgreen.svg?style=flat-square)](https://nodejs.org/)

[Website & Docs](https://speclearn.dev) · [Quickstart](#quickstart) · [Agent Skills](#agent-skills-slx) · [CLI Reference](#cli-reference) · [COURSE-SPEC](#the-course-spec-standard) · [Contributing](CONTRIBUTING.md)

</div>

---

## Why SpecLearn?

AI coding agents can scaffold production code in seconds, creating the **AI Engineering Paradox**: as code generation approaches zero marginal cost, engineers risk losing intuition for domain rules, edge cases, and system architecture.

**Spec-Driven Learning (SDL)** turns formal specifications into **executable learning curriculums**. Instead of generating solutions for you, your coding agent becomes a Socratic mentor grounded in your real codebase—while a deterministic, zero-LLM CLI verifies your work through local tests before unlocking progress.

| Dimension | Traditional Video LMS | SDD Harnesses | **SpecLearn (SDL)** |
| :--- | :--- | :--- | :--- |
| **Primary Goal** | Passive knowledge consumption | Automated code generation | Active developer mastery & mental models |
| **Human Role** | Spectator | Spec writer & PR reviewer | Hands-on engineer & active learner |
| **Agent Role** | None | Autonomous code generator | Socratic mentor & architecture coach |
| **Codebase Context** | Isolated browser toy examples | Target codebase | Dual-layer: universal concepts + repo ADRs/MCP |
| **Verification** | Multiple-choice quizzes | CI checks on agent output | Deterministic CLI test runner + anti-tamper checks |
| **Compatibility** | Browser only | Agent-specific | Universal (Claude, Copilot, Antigravity, Cursor, `.agents/skills/`) |

### How the Learning Loop Works

```mermaid
flowchart TD
    A["1. MEASURE\n(Baseline & Diagnostic)"] --> B["2. PLAN\n(Prerequisite Learning Path)"]
    B --> C["3. TEACH & SCAFFOLD\n(Socratic Prompts & Guardrails)"]
    C --> D["4. VERIFY\n(Deterministic CLI Test Run)"]
    D -- "Tests Fail" --> C
    D -- "Exit 0 + Integrity Verified" --> E["Advance Progress\n(.speclearn/state/progress.json)"]
    E --> B
```

---

## Quickstart

### 1. Initialize SpecLearn in your repository

```bash
npx speclearn init
```

Or configure specific agent adapters non-interactively:

```bash
npx speclearn init --agents claude,copilot,antigravity,cursor,generic --yes
```

This installs the `COURSE-SPEC` JSON Schema at `.speclearn/course-spec.v1.schema.json` and compiles native `/slx:*` skills and guardrails for your selected coding agents:

| Agent | Flag ID | Generated Files |
| :--- | :--- | :--- |
| **Claude Code** | `claude` | `.claude/commands/slx/*.md` & `CLAUDE.md` |
| **GitHub Copilot** | `copilot` | `.github/prompts/slx-*.prompt.md` & `.github/copilot-instructions.md` |
| **Antigravity** | `antigravity` | `.gemini/commands/slx-*.md` & `ANTIGRAVITY.md` |
| **Cursor** | `cursor` | `.cursor/rules/speclearn.mdc` |
| **Generic / Open Standard** | `generic` | `.agents/skills/slx-*/SKILL.md` & `AGENTS.md` |

### 2. Learn with `/slx:*` inside your IDE

Open your coding agent chat or terminal and drive the session with slash commands:

```text
/slx:propose "Design an event-driven Kafka course based on our ADRs"
/slx:start domain-entities-and-aggregates
/slx:explain "Why should domain entities avoid ORM annotations?"
/slx:verify
```

---

## Agent Skills (`/slx:*`)

Skills run inside your AI coding agent and enforce Socratic mentoring rules:

| Skill | Purpose |
| :--- | :--- |
| `/slx:propose` | Author a `COURSE-SPEC` grounded in your repository's real stack, tests, and ADRs |
| `/slx:start` | Start or resume a course with a baseline test check, learning roadmap, and Socratic coaching |
| `/slx:explain [concept]` | Explore a concept via runnable micro-examples inside `.speclearn/scratchpad/` |
| `/slx:verify` | Run deterministic verification, review your diff against rubric checks, and trigger recaps |
| `/slx:recap` | Record an evidence-based module summary in `.speclearn/notes/<course-id>.md` |
| `/slx:status` | Explain course progress across `completed`, `skipped`, and `invalidated` modules |

### Socratic Guardrails

When `harness_rules.socratic_mode: true` (the default), the mentor:
- **Asks one focused question at a time** and waits for your response before advancing.
- **Escalates hints in 3 tiers**: conceptual question → architectural pointer → `# TODO(speclearn)` stub.
- **Refuses full-code spoilers**: caps active-module snippets to 8 lines (excluding type/interface signatures) and never writes full production implementations.
- **Never bypasses verification**: even with `socratic_mode: false`, module completion requires passing the CLI's deterministic test and anti-tamper checks.

---

## CLI Reference

The `speclearn` CLI is a deterministic, zero-LLM compiler, course manager, and test runner.

| Command | Description |
| :--- | :--- |
| `speclearn init [--agents <list>] [--yes]` | Initialize workspace config, schema, and agent adapters |
| `speclearn add <source> [--force]` | Validate and install a course from a local path, GitHub shorthand/URL, or Git URL |
| `speclearn list` | List installed courses and their completion status |
| `speclearn start <course> [options]` | Activate a course (`--sandbox`, `--workspace`, `--chaos`, `--worktree`, `--continue-on-branch`, `--intro`, `--no-intro`) |
| `speclearn status [course-id]` | Display progress bar and prerequisite DAG for a course |
| `speclearn verify [module-id] [options]` | Confirm baseline failure (`--baseline`), verify a module, or audit all (`--all`), scoped via `--course <id>` |
| `speclearn skip <module> [--course <id>] [--reason <text>]` | Explicitly record a module as skipped (never marked verified or completed) |
| `speclearn notes [course-id]` | Print saved learning notes for a course to `stdout` |
| `speclearn config set <setting> <value>` | Configure `course_intro` (`new-course` \| `first-time` \| `never`), `auto_recap`, or `track_notes` |
| `speclearn validate <path>` | Validate a `.course.md` or `.course.yaml` file against the `COURSE-SPEC` schema |
| `speclearn lint [path-or-course-id] [options]` | Check spec structure, file references, and test quality (`--strict`, `--json`, `--check-tests`) |

> [!NOTE]
> Never read or edit `.speclearn/state/` directly. Always use `speclearn` CLI commands for progress tracking, verification, and skips.

---

## Source-Based Learning (fork, Phase 1)

This fork adds a second way to learn: from written sources (posts, articles, course modules) on any subject. It runs in its own learning repository, beside the code-course features above, which still work. A repository holds either code courses or learning paths, never both. The plan is in [`FORK-GUIDE.md`](FORK-GUIDE.md).

Each source goes through six steps. A source counts as learned only when its locked quiz is passed and its takeaways are accepted.

| Step | Agent command | CLI it calls |
| :--- | :--- | :--- |
| Plan a path | `/slx:propose <goal>` | `speclearn validate`, `speclearn lint` |
| 1. Ingest | `/slx:ingest <url-or-file>` | `speclearn source add <url-or-file> --course <id>` |
| Pre-test (optional) | `/slx:pretest <module>` | `speclearn quiz lock <module> --pretest`, `speclearn quiz run <module> --pretest` |
| 2. Read | `/slx:start <module>`, `/slx:explain <quote>` | `speclearn start <module>`, `speclearn annotate <module> --quote <text>` |
| 3. Confirm | `/slx:read` | `speclearn read <module> --confirm` |
| 4. Test | `/slx:verify` | `speclearn quiz lock <module>`, `speclearn quiz run <module>` |
| 5. Collect | `/slx:collect` | `speclearn hub propose <module>`, `speclearn hub accept <id>`, `speclearn hub reject <id>` |
| 6. Hub | `/slx:map <subject>`, `/slx:status` | `speclearn hub map <subject>`, `speclearn status` |

```bash
mkdir learning && cd learning && git init
npx speclearn init --learning --agents claude
npx speclearn source add https://example.com/article --course personal-finance-basics
```

- **Source mode: one folder per source.** `.speclearn/sources/<source-id>/` holds the private copy in numbered passages (`[p1]`, `[p2]`, ...), metadata, highlights, the quiz and proposed records. It is ignored by git. The mentor writes only there.
- **Hub mode: one knowledge base.** `hub/` holds accepted takeaways, terms, facts, authors and source cards, one per file, plus a generated `INDEX.md` and one Mermaid mind map per subject. It is tracked by git. Only `speclearn hub accept` writes a record.
- **Locked quiz.** The mentor writes `quiz.yaml`; `speclearn quiz lock` checks that every question quotes the source and records the file's hash before the learner sees it. `speclearn quiz run` grades exact questions with no LLM: interactively in a terminal, or with `--print` to show the question paper and `--answers <file>` to grade collected answers. A faulty question is retired with `speclearn quiz retire <question-id> --reason <text>`.
- **Audit.** `speclearn verify --all` re-checks quiz and source hashes, result signatures and the Hub's generated files.
- **Schema.** Learning paths use COURSE-SPEC 2.0: [`schemas/course-spec.v2.schema.json`](schemas/course-spec.v2.schema.json).

Web pages are turned into Markdown by the CLI. PDF files are not supported yet: save the text as Markdown and ingest that file.

---

## The `COURSE-SPEC` Standard

Courses are declared as hybrid Markdown documents (`.course.md` with YAML frontmatter) or pure YAML files (`.course.yaml`), validated against [`schemas/course-spec.v1.schema.json`](schemas/course-spec.v1.schema.json).

```markdown
---
schema_version: "1.0"
id: typescript-clean-architecture
title: TypeScript Clean Architecture & Hexagonal Ports
author: SpecLearn Core Authors
tier: official
level: intermediate
estimated_hours: 6
locale: en
context_sources:
  mcp_resources:
    - mcp://codebase-architecture
  mandatory_adrs:
    - docs/adr/001-hexagonal-architecture.md
harness_rules:
  socratic_mode: true
  allow_full_code_spoiler: false
  scratchpad_enabled: true
modules:
  - id: domain-entities-and-aggregates
    title: Domain Entities and Core Business Aggregates
    prerequisites: []
    universal_concepts:
      - Domain-Driven Design (DDD)
      - Aggregate Roots
    arch_context:
      - Core Domain Layer Isolation
    verification:
      test_command: pnpm test tests/unit/domain
      test_files:
        - tests/unit/domain/order-aggregate.test.ts
      rubric_checks:
        - Entity enforces its own business rules without external validation
---

# Tutor Guide

Challenge the learner to identify business rules and edge cases before writing constructors.
```

Explore full examples in [`examples/`](examples/):
- [`examples/typescript-clean-architecture.course.md`](examples/typescript-clean-architecture.course.md)
- [`examples/python-async-resilience.course.yaml`](examples/python-async-resilience.course.yaml)

### Delivery Modes

Configure `mode` in your `COURSE-SPEC` (or override it per session with `speclearn start <course> --sandbox|--workspace|--chaos`):

| Mode | Where Edits Happen | Best For |
| :--- | :--- | :--- |
| `sandbox` *(default)* | `.speclearn/sandbox/<course-id>/` | Isolated practice without touching application code |
| `workspace` | Real repository files (`target_files`) | Guided real-feature delivery with `regression_command` checks |
| `chaos` | Shared repository files | Broad, exploratory codebase experiments |

When running multiple workspace or chaos courses in parallel, SpecLearn checks declared `target_files` for collisions and supports isolated Git worktrees (`--worktree`).

---

## Documentation & Resources

Full guides—covering `COURSE-SPEC` authoring, Socratic mentor customization, multi-course workflows, CI linting, and CLI configuration—live on the SpecLearn website:

- **Website & Docs**: [speclearn.dev](https://speclearn.dev)
- **JSON Schema**: [`schemas/course-spec.v1.schema.json`](schemas/course-spec.v1.schema.json)
- **Example Courses**: [`examples/`](examples/)

---

## Development & Contributing

Requires **Node.js >= 24 LTS** and **pnpm >= 10**.

```bash
git clone https://github.com/hugomsm/speclearn.git
cd speclearn
pnpm install
pnpm build
pnpm test
pnpm typecheck && pnpm lint
```

Contributions are welcome! Please read our [Contributing Guide](CONTRIBUTING.md), [Code of Conduct](CODE_OF_CONDUCT.md), and [Security Policy](SECURITY.md) before opening a pull request.

## License

SpecLearn is licensed under the [MIT License](LICENSE).
