# Spec Delta

## ADDED Requirements

### Requirement: Learning commands
The CLI SHALL provide `source add`, `read`, `annotate`, `quiz lock`, `quiz run`, `quiz retire`, `hub propose`, `hub accept`, `hub reject` and `hub map`.

#### Scenario: Help lists the learning commands
- **WHEN** the learner runs `speclearn --help`
- **THEN** the output SHALL list the learning commands beside the existing ones

### Requirement: Shared commands follow the repository kind
`start`, `status`, `skip`, `list`, `validate`, `lint` and `verify --all` SHALL work on learning paths and SHALL keep their behaviour for code courses.

#### Scenario: A module of a learning path is started
- **WHEN** the learner runs `speclearn start <module>` in a learning repository
- **THEN** the CLI SHALL set the module in progress and print the path of the reading copy

#### Scenario: Kinds are mixed
- **WHEN** a code course is started in a learning repository, or a learning command runs in a repository with code-course progress
- **THEN** the CLI SHALL refuse and SHALL change nothing
