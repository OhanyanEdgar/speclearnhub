# Spec Delta

## ADDED Requirements

### Requirement: Learning template set
Every supported adapter SHALL be able to generate the learning command set: `propose`, `ingest`, `pretest`, `start`, `explain`, `read`, `verify`, `collect`, `map` and `status`.

#### Scenario: A learning repository is initialized for an agent
- **WHEN** an adapter is applied with the learning template set
- **THEN** it SHALL write one file per learning command in the agent's native location and the learning guardrails in the agent's instruction file

#### Scenario: A code-course repository is initialized
- **WHEN** an adapter is applied without naming a template set
- **THEN** its output SHALL be unchanged
