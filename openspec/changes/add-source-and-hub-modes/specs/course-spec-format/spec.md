# Spec Delta

## ADDED Requirements

### Requirement: COURSE-SPEC 2.0 for learning paths
The parser SHALL accept `schema_version: "2.0"` courses with a `hub` path and, per module, a `source` path and quiz settings.

#### Scenario: A learning path is validated
- **WHEN** a course declares `schema_version: "2.0"`, `id`, `title` and modules with `id`, `title` and `source`
- **THEN** validation SHALL pass, with `hub` defaulting to `hub`, `pass_score` to 0.8 and `min_questions` to 8

#### Scenario: A code-course field is present
- **WHEN** a 2.0 course contains a field that only exists in 1.0, such as `mode`
- **THEN** validation SHALL fail and name the field

#### Scenario: A source path leaves the sources folder
- **WHEN** a module's `source` is not of the form `sources/<id>`
- **THEN** validation SHALL fail
