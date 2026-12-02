# Change Planner: Acceptance Evidence And Slice Template

Owner skill: `change-planner`.

## Acceptance Evidence

Own the acceptance block for each delta spec this change adds or modifies; write
it at design time, not after implementation. The shape is
`templates/changes/specs/capability-template.md`: front matter `acceptance: v1`,
the `ACC-<nnn>` id embedded in the Traceability requirement cell, and at least one
`#### Scenario: ACC-<nnn> <condition>` per accepted requirement with a
repository-relative `- Evidence: path[::case]` reference; a scenario may declare
several evidence lines.

Under the marker, the validator checks declarations only:

- every scenario heading carries an id matching
  `delta_spec.acceptance.id_pattern`, and every requirement has at least one
  accepted scenario;
- ids are unique across the change's delta specs;
- each accepted scenario has at least one `- Evidence:` reference;
- evidence paths are repository-relative, reject absolute paths, `..` segments,
  and symlinks that escape the repository root, and must exist from the
  repository root.

That does not prove the evidence demonstrates the behavior; relevance stays a
review judgment. A spec without the marker only warns, so legacy workspaces stay
valid. Documentation-only changes below the risk threshold may omit the block
and record that reason.

## Task Template

Use this structure for each task slice unless the repository has a stricter
template:

```markdown
## <slice-id>: <short behavior-oriented title>

- Source decision: <accepted requirement, design, or settled local solution>
- Goal: <observable behavior or artifact outcome>
- Non-goals: <excluded behavior, cleanup, or future work>
- Scope: <one behavior, contract, migration, test, documentation, or rollout concern>
- Subsystem: <capability/runtime boundary, or explicit single-subsystem note>
- Module: <code organization boundary>
- Changed surfaces: <files/classes/config/docs/tests and why>
- Prerequisites: <dependencies, migrations, decisions, or none>
- Execution-map row: <planned/claimed/active/blocked/ready/merged/superseded,
  topology, branch/worktree if assigned, Last Evidence if gated>
- Steps:
  1. <small implementation or document step>
  2. <next step>
- Validation: <commands, tests, review checks, or documented gap>
- Review packet: <what evidence the reviewer needs>
- Review owner: <role, reviewer type, or N/A reason>
- Rollback: <revert path, feature flag, migration rollback, or N/A reason>
- Open decisions: <none, or owner/user decision required>
```

For directory-based task workspaces, keep `tasks/README.md` as the index and
store each slice in `tasks/<slice-id>.md` using the same fields.

## Example Task Slice

```markdown
## slice-auth-timeout: enforce request timeout in protected operation

- Source design: design.md "Timeout contract"; specs/auth-timeout.md scenario 2
- Goal: protected operation fails with timeout error after the configured limit
- Non-goals: changing authentication policy or retry backoff
- Scope: one request-timeout behavior and its validation
- Subsystem: protected request execution
- Module: request handler and config reader
- Changed surfaces: request handler for timeout check; config reader for limit; timeout tests
- Prerequisites: timeout setting is already defined
- Steps:
  1. Read configured timeout at operation start.
  2. Thread deadline through the protected call path.
  3. Return the documented timeout error when deadline expires.
- Validation: unit test for expired deadline; integration smoke for successful path
- Review packet: config default, error mapping, timeout test output
- Review owner: reviewer for behavior and validation evidence
- Rollback: revert handler/config changes; no persisted migration
- Open decisions: none
```

Gate decision: `READY_WITH_NOTES` if the integration smoke depends on an
external service and the substitute evidence is documented.
