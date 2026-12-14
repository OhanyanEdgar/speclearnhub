# Spec Delta

## Purpose

A quiz is written by the mentor, locked by hash before the learner sees it, and graded by the CLI wherever an exact answer exists.

## ADDED Requirements

### Requirement: Lock before sight
`speclearn quiz lock` SHALL validate the quiz and record its hash and the source hash in progress state.

#### Scenario: Lock is requested before the read confirmation
- **WHEN** the module's reading is not confirmed and `--pretest` is not given
- **THEN** the CLI SHALL refuse

#### Scenario: A quiz is not bound to the source
- **WHEN** a question's `passage` is not found word for word in the passage it names
- **THEN** the CLI SHALL refuse the lock and name the question

#### Scenario: A quiz has too few exact questions
- **WHEN** fewer than 70% of questions are `choice`, `true_false`, `order` or `number`, or there are fewer questions than `min_questions`
- **THEN** the CLI SHALL refuse the lock

### Requirement: Deterministic grading
`speclearn quiz run` SHALL grade exact questions with no LLM and SHALL be the only way to record a pass.

#### Scenario: The quiz is not locked or was changed
- **WHEN** no lock is recorded or the file's hash differs from the lock
- **THEN** the CLI SHALL refuse to run

#### Scenario: The learner passes
- **WHEN** the exact-question score reaches `pass_score`
- **THEN** the CLI SHALL record a signed attempt, set the step to `tested` and show the correct answers

#### Scenario: The learner fails
- **WHEN** the score is below `pass_score`
- **THEN** the CLI SHALL record the attempt and name the passages to re-read
- **AND** SHALL NOT show correct answers

#### Scenario: Open questions
- **WHEN** an answer to an `open` question is given with the rubric points met
- **THEN** the CLI SHALL store and show them and SHALL NOT count them toward the score

### Requirement: Pre-test
`speclearn quiz run --pretest` SHALL run once per module, only before the read confirmation, and SHALL show only the score.

#### Scenario: A pre-test is passed
- **WHEN** the pre-test score reaches `pass_score`
- **THEN** the CLI SHALL NOT record a pass and SHALL say the article may be skipped

### Requirement: Retiring a question
`speclearn quiz retire` SHALL remove a question from scoring, record the reason and re-record the quiz hash.

#### Scenario: A faulty question is retired
- **WHEN** the mentor runs `speclearn quiz retire <question-id> --reason <text>`
- **THEN** later runs SHALL not score that question

### Requirement: Changed source
The CLI SHALL mark a module `invalidated` when `source.md` no longer matches the hash its quiz was locked with.

#### Scenario: The source text was edited after the lock
- **WHEN** `quiz run` or `verify --all` finds a different source hash
- **THEN** the module SHALL become `invalidated`
