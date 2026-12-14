# Spec Delta

## ADDED Requirements

### Requirement: Learning repository setup
`speclearn init --learning` SHALL prepare a repository for source-based learning.

#### Scenario: A learning repository is initialized
- **WHEN** the learner runs `speclearn init --learning`
- **THEN** the CLI SHALL create `.speclearn/specs/`, `.speclearn/sources/`, `.speclearn/state/` and `hub/`
- **AND** SHALL copy `course-spec.v2.schema.json` into `.speclearn/`
- **AND** SHALL add `.speclearn/sources/` and `.speclearn/state/` to `.gitignore` and leave `hub/` tracked
