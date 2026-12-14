# Spec Delta

## Purpose

Hub mode keeps one knowledge base of records the learner accepted, each traceable to a source and passage.

## ADDED Requirements

### Requirement: Proposals stay in the Source
`speclearn hub propose <module>` SHALL check the records in the Source's `proposed/` folder and SHALL write nothing to the Hub.

#### Scenario: Records are proposed before a pass
- **WHEN** the module has no passing quiz result
- **THEN** the CLI SHALL refuse

#### Scenario: Proposed records are checked
- **WHEN** the module has passed
- **THEN** the CLI SHALL report each record's type and id, and any record that lacks a subject, topic or passage or that duplicates a Hub record

### Requirement: Promotion is the only way in
`speclearn hub accept <id>` SHALL be the only command that writes a record to the Hub.

#### Scenario: A record is accepted
- **WHEN** the record is valid and its module has a passing quiz result
- **THEN** the CLI SHALL write it to its Hub folder with `accepted_at` and `status: active`, remove the proposal, and regenerate `INDEX.md` and the subject's map

#### Scenario: A record cannot be accepted
- **WHEN** the module has no passing quiz result, or the record has no subject, topic or passage
- **THEN** the CLI SHALL refuse and SHALL leave the Hub unchanged

#### Scenario: A fact gains a source
- **WHEN** an accepted fact with the same id exists and the proposal adds another source
- **THEN** the CLI SHALL add the source and passage and set `support: corroborated`

### Requirement: Rejection
`speclearn hub reject <id>` SHALL delete the proposed record and SHALL leave the Hub unchanged.

#### Scenario: A record is rejected
- **WHEN** the learner rejects a proposed record
- **THEN** the proposal file SHALL be removed

### Requirement: Generated index and maps
The CLI SHALL generate `hub/INDEX.md` and one Mermaid mind map per subject from the active records.

#### Scenario: A map is requested
- **WHEN** the learner runs `speclearn hub map <subject>`
- **THEN** the CLI SHALL write `hub/maps/<subject>.md` with the subject at the centre, topics as branches, terms, facts and takeaways under their topics, and authors and sources as their own branches

### Requirement: A source is learned
A module SHALL become `learned` only when its quiz is passed, at least one takeaway is accepted and no proposed record is waiting.

#### Scenario: The last proposal is resolved
- **WHEN** the learner accepts or rejects the last waiting record of a passed module that has an accepted takeaway
- **THEN** the module's step SHALL become `learned` and its status `completed`
