# Spec Delta

## Purpose

Source mode gives each source one enclosed folder where the learner reads, annotates and is tested, without affecting other sources or the Hub.

## ADDED Requirements

### Requirement: Source ingestion
The CLI SHALL create a Source from a URL or a local file and save a private Markdown copy split into numbered passages.

#### Scenario: A web article is ingested
- **WHEN** the learner runs `speclearn source add <url> --course <course-id>`
- **THEN** the CLI SHALL save `source.md` under `.speclearn/sources/<source-id>/` with a `[pN]` marker before each content block
- **AND** SHALL save `meta.yaml` with the id, title, URL, author, kind, ingest date and the SHA-256 of `source.md`
- **AND** SHALL add a module for the source to the course and record its step as `ingested`

#### Scenario: A source id or text already exists
- **WHEN** the id is already used or the same text was ingested under another id
- **THEN** the CLI SHALL refuse and SHALL write nothing

### Requirement: Enclosed writes
Source-mode commands SHALL write only inside the active Source folder and the CLI-owned state.

#### Scenario: A path leaves the Source
- **WHEN** a Source-mode write resolves outside the Source folder
- **THEN** the CLI SHALL refuse it

### Requirement: Reading and annotation
The CLI SHALL open the reading copy, save highlights with their passage, and record the learner's read confirmation.

#### Scenario: A highlight is saved
- **WHEN** the mentor runs `speclearn annotate <module> --quote "<words>"`
- **THEN** the CLI SHALL find the passage that contains the words and append the highlight to `annotations.yaml`
- **AND** SHALL refuse a quote that is not in the source

#### Scenario: The learner confirms reading
- **WHEN** the learner runs `speclearn read <module> --confirm`
- **THEN** the CLI SHALL record the time and set the step to `read`
