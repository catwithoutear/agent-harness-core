---
name: multi-lens-design-review
description: Use when reviewing requirements, proposals, design docs, implementation plans, task sets, or artifact chains through multiple design-risk lenses before readiness or freeze.
---

# Multi-Lens Design Review

Use this as a design-readiness orchestrator. It reviews planning artifacts
through focused lenses, then synthesizes one readiness decision with evidence.
It does not rewrite artifacts unless the user explicitly asks for edits.

## Inputs

Accept any design target:

- requirements, proposal, design, implementation plan, or task document,
- a directory of related planning artifacts,
- issue notes, architecture drafts, specs, or pasted design text,
- a full repository-owned change workspace when the target repo has one.

If the target is ambiguous, inspect the current repository state and ask only
when multiple plausible targets would change the review.

## Design Quality Baseline

For a target that defines code structure, module architecture, runtime behavior,
data ownership, or operational behavior, read
[`references/design-principles-baseline.md`](references/design-principles-baseline.md)
before selecting detailed lenses. Use it as the single canonical baseline for
code and architecture quality. Do not replace it with a shorter remembered list
or copy its detailed rubric into another skill or role.

Use the baseline families as investigation prompts. Investigate the principles
material to the target and record tradeoffs or limitations affecting the
conclusion. Ordinary design review needs no per-family N/A or coverage table.
Explicit formal assignments retain their declared coverage and evidence duties.

## Protocol

1. Preserve review-only boundaries unless edits are requested.
2. Read upstream artifacts before downstream artifacts when an artifact chain
   exists.
3. Identify frozen decisions, open questions, explicit deferrals, validation
   evidence, and owner assumptions.
4. For code or architecture design, apply the design-principles baseline and
   identify the material principle families before choosing detailed lenses.
5. Use Design Lenses and the project baseline to investigate material risks
   across the requested scope. Preserve explicit formal coverage requirements.
6. Dispatch independent passes only for separable design risks.
7. Synthesize one readiness report with blockers, should-fix notes, accepted
   deferrals, validation gaps, and residual unknowns.
8. Do not declare a design ready while blocking ambiguity, contradiction, or
   missing implementation contract remains.

## Intake Check

Before reviewing solution design, check requirement intake in the upstream
requirements artifact: the original request, why the work is needed now, the
affected user or workflow, and at least one success signal observable outside
the change. Report missing motivation or success signals as a finding before
accepting the solution design. Require inferred motivation to be labeled as
inferred and carried into open questions instead of presented as a stated
requirement. This is a review judgment, not a validator field check.

## Solution Decision Check

Before accepting a solution design, check the comparison that
`rules/loop-contract.md:Solution Decision Record` requires for each open design
choice. Report a finding when the design has no recorded comparison, when the
criteria or per-option evidence are missing, when a rejected option names no
criterion or no reason, when the assumptions are missing, or when the record has
no revisit trigger. Apply the rule's own single-option justification and compact
exception; do not restate or re-decide either. Judge whether the comparison is
present and substantiated. This is a review judgment, not a validator field
check.

## Design Lenses

Design-review investigation prompts; select depth by relevance and risk:

- `design_quality`: responsibility, cohesion, information hiding, contracts,
  dependency and composition choices, ownership, state, resource safety,
  simplicity, local reasoning, capability boundaries, consistency, resilience,
  resource budgets, security, operability, and evolution, using the canonical
  baseline.
- `over_engineering`: independently test whether proposed custom code,
  dependencies, abstractions, state, files, or extension points are necessary.
  Apply CQ-09/CQ-10 from the design baseline and the ordered gate in
  `workflow-control/references/minimal-implementation.md`.
- `boundary_contracts`: module ownership, APIs, data contracts, dependency
  direction, compatibility, and non-goals.
- `topology_readiness`: subsystem boundaries, module boundaries, directory/file
  mapping, class responsibility tables, lifecycle diagrams, sequence diagrams,
  dependency constraints, and whether new sub-state-machines or mirrored
  control flow across sibling components should live in a focused collaborator
  behind thin hooks instead of bloating a high-fan-in core file.
- `control_lifecycle`: state transitions, lifecycle ownership, retry,
  idempotency, concurrency, cleanup, and feedback loops.
- `failure_recovery`: failure modes, rollback, partial failure, migration,
  recovery semantics, and fallback behavior.
- `verification_observability`: testability, validation matrix, logs, metrics,
  audit points, troubleshooting, and evidence gaps.
- `implementation_readiness`: file/module anchors, sequencing, handoff clarity,
  task slicing, and missing developer guidance.
- `artifact_chain`: consistency between upstream goals, design decisions,
  implementation tasks, review notes, and timeline/status evidence; declared
  `## Change Relations` rows must match the coupling visible in the artifacts,
  and the one-reviewable-outcome boundary follows `rules/loop-contract.md`.

Check all families before readiness. Preserve source-backed N/A and gaps in
existing review evidence; risk and agent allocation change investigation depth,
not dimension coverage. `workflow-control:Review Coverage` owns the common
scope/disposition duty. Missing evidence is not a completed check.

`over_engineering` is independently selectable when avoidable implementation
cost is the material risk. It may run alone for that question or alongside other
lenses, but it does not prove correctness, safety, completeness, or readiness by
itself. The minimal-implementation reference is a decision procedure, not a
second design-quality baseline; do not copy either rubric into this skill.

## Evidence Rules

- Quote or cite the artifact text that motivates each finding.
- Cross-check upstream decisions before claiming contradiction.
- Mark inferred concerns as `Needs Confirmation` unless source or artifact
  evidence proves the risk.
- Separate "missing from design" from "intentionally deferred."
- Preserve accepted deferrals and validation gaps in the final verdict so they
  travel into implementation tasks and review packets.
- When code already exists, cite code only to confirm design feasibility or
  implementation mismatch; the primary review target remains the design.

## Decision

Use the shared readiness vocabulary:

- `READY`: no blocking design issue remains.
- `READY_WITH_NOTES`: implementation may proceed, but named residual risks or
  deferrals must travel forward.
- `NOT_READY`: blocking ambiguity, contradiction, missing contract, or missing
  validation prevents implementation/freeze.
- `NEEDS_USER_DECISION`: product, policy, ownership, or scope intent cannot be
  inferred from artifacts.
- `NEEDS_COUNCIL`: coordinator-only escalation for high-risk independent
  evidence conflict.

## Example Gate

Target: a design proposes a new import retry path and task list.

All families checked; deeper investigation:

- `boundary_contracts` because the retry policy is shared with the CLI.
- `failure_recovery` because partial import can leave persisted state.
- `verification_observability` because the test plan only covers success.

Decision: `NOT_READY` if the design never states who owns retry exhaustion and
rollback. Decision: `READY_WITH_NOTES` if rollback is explicitly deferred with
owner, risk, and a validation follow-up.

Target: an implementation-design pack required by the workflow trigger rule.

All families checked; deeper investigation:

- `topology_readiness` because implementation agents need subsystem/module
  boundaries, file/class mappings, and coding constraints.
- `control_lifecycle` because the design has long-lived objects and state
  transitions.

Decision: `NOT_READY` if the design has a class diagram but no responsibility
table, no runtime/failure flow, or no requirement-to-file/test traceability.
Decision: `READY_WITH_NOTES` if one subsystem intentionally collapses into one
module and that simplification is explicit.

## Common Mistakes

- Accepting a solution design whose requirements never state why the work is
  needed or what observable success looks like.
- Freezing a design that inlines a large sub-state-machine into a high-fan-in
  core class or duplicates the same control flow across sibling components
  without evaluating collaborator extraction against CQ-01/CQ-10.
- Freezing a design because it is well written but not implementable.
- Treating missing code anchors as a prose-quality issue rather than a
  readiness issue.
- Treating a class diagram as sufficient detailed design when it cannot map to
  files, tests, implementation steps, and dependency constraints.
- Treating a remembered slogan list as the design-principles baseline, or
  reporting every baseline item without an applicability and materiality check.
- Claiming readiness beyond the inspected scope, or burying blockers in checklists.
- Rewriting the design during a review-only pass.
- Losing accepted deferrals during synthesis.
