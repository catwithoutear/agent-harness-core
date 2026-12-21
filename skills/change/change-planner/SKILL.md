---
name: change-planner
description: Use when turning settled requirements, proposals, designs, specs, or implementation-design artifacts into concrete .changes tasks, task slices, validation steps, and reviewable implementation plans.
---

# Change Planner

Convert a settled design into executable, reviewable task slices inside the
active `.changes` workspace. Use this skill after the direction is chosen and
before coding starts or resumes. When solution design is required, its review
must be ready. A settled local solution may use a short plan without separate
design artifacts or a justification for their absence; planning modes describe
actions, not review coverage.

Use `change-workspace-operator` for regulated file creation, lookup, reading,
and validation. This skill decides what the tasks should be; it does not replace
`harness-change-doc` or `harness-change-validate`.

## Boundaries

Use this skill for:

- deriving `tasks.md` or `tasks/*.md` slices from `requirements.md`,
  `proposal.md`, `design.md`, `specs/`, or `implementation-design/`;
- checking whether detailed implementation design covers subsystem/module
  topology, file/class mapping, runtime flow, error model, traceability, and
  coding constraints;
- refining a broad plan into implementation slices with validation gates, or
  replanning after review findings.

Do not use it for creating change documents (use `change-workspace-operator`),
unresolved discovery/design choices (clarify or design first), implementation
after tasks are frozen, or generic task lists outside a `.changes` workspace.

## Required Inputs

Start with a compact context packet:

- active change id/path and resolved `state_root` and `code_root` (when
  applicable), current phase, and freeze state;
- controlling source artifacts, `## Change Relations` rows, and current
  `execution-map.md` state when multi-worktree or slice assignment is active;
- evidence from `architecture-scout`, `diagnose`, `prototype-spike`, or
  `verification-first` when needed;
- selected solution, non-goals, sequencing constraints, and validation target.

Resolve missing inputs from current context and source; return
`NEEDS_USER_DECISION` if the selected behavior or contract remains ambiguous.

## Required Materials

- For local work with a settled solution, identify the goal, affected behavior,
  and validation in a short plan; the response can suffice. No separate
  no-design/no-pack justification, context document, or task set is required.
- When material behavior, ownership, compatibility, or dependency decisions
  remain unresolved, gather evidence and settle them before dependent
  implementation. Use design and task artifacts when they resolve those
  decisions or support coordination; follow explicit project artifact and
  approval requirements. Preserve existing frozen decisions and record material
  changes at their owner.

## Implementation-Design Trigger Rule

Use an implementation-design topology pack when it resolves material
cross-subsystem ownership, dependency order, lifecycle/failure behavior, or
execution handoff questions, or when applicable project policy explicitly
requires it. Settle upstream decisions before slicing dependent work. A local
settled plan needs no pack or no-design/no-pack justification. When a pack is
required, directory or file presence is not readiness evidence; return
`NOT_READY` until populated and reviewed ready.

## Planning Admission

Use `design-to-tasks` only when the proposal and solution design are settled,
the latest relevant solution-design review is ready, any required
implementation-design pack is populated and reviewed ready, and no open choice
would alter ownership, ordering, or validation. Record open solution choices
per `rules/loop-contract.md:Solution Decision Record` before admission.

If a downstream discovery changes the accepted solution, return to solution
design instead of settling architecture or compatibility inside task slices.

Use `plan-only` for compact work when the solution is clear and local and the
plan identifies affected behavior, validation and a proportionate rollback path.
It does not require a separate solution-design artifact or review.

## Presenting The Plan

Before sharing a plan with the user, read `design-doc-refiner`'s
`references/output-contract.md`, section `Reader-Facing Design And Plan`, when
that skill is available (locate through the manifest or installed skill
directory). Preserve dependency-ordered task slices, validation, rollback, and
the readiness gate.

## Planning Flow

1. When a change workspace is applicable, read controlling artifacts via
   `harness-change-doc` (`list`, `locate`, `read`) in precedence order:
   `requirements.md`, `proposal.md`, `terminology.md`, `design.md`, `specs/`,
   latest reviews, `implementation-design/`, `tasks/`, `execution-map.md`, and
   `## Change Relations`. Treat evidence-skill notes as inputs, not tasks.
2. Classify the planning mode: `design-to-tasks`, `plan-only`, `slice-refine`,
   or `review-replan`.
3. For `plan-only`, write one bounded lightweight plan with goal, affected
   source, validation, and rollback where relevant; review it only when
   risk warrants review. Do not create formal task slices or require a task-set review;
   return control to the coordinator if implementation is authorized.
4. For `design-to-tasks`, `slice-refine`, or `review-replan`, extract
   dependency-ordered behavior slices mapping each coherent concern to
   subsystem, module, concrete files/classes, steps, validation, and rollback.
   Record `parallel`, `stacked`, or `standalone` topology in `execution-map.md`
   when multi-worktree execution applies.
5. Write task slices via `harness-change-doc add-task-slice` before editing.
6. Review the complete task set for index coverage, acyclic dependencies,
   ownership, validation coverage, `rules/loop-contract.md:One Reviewable
   Outcome Per Change`, and declared relations (`spawned-from` when implementing
   an objective work item).
7. Run `harness-change-validate --state-root <state-root> --change <id>` (plus
   `--worktrees` when `execution-map.md` participates) and resolve or accept
   warnings before freeze.

## Outcome Boundary

Follow `rules/loop-contract.md:One Reviewable Outcome Per Change`. Split a
second outcome into a separate change workspace and declare `depends-on` via
`harness-change-doc relation` when ordering matters; leave git stack operations
to `stacked-branch-workflow`.

## Acceptance Evidence

For delta specs this change adds or modifies, write the `acceptance: v1` block
at design time (`templates/changes/specs/capability-template.md`). Detailed
declaration checks and validator rules live in
`references/slice-template-and-acceptance.md`.

## Slice Rules

- Slice by behavior and verification boundary, not directory ownership alone;
  keep prerequisites and pure test/doc/rollout slices distinct when needed.
- Every slice needs a validation target (or documented gap), source traceability,
  owning subsystem and module (explicit single-subsystem note when applicable),
  and evidence lineage.
- Revisit dependent packs and tasks when an accepted solution changes; do not
  patch around it.
- Keep scheduling (`Worktree` as a local execution coordinate, `Last Evidence`
  change-relative pointers) in `execution-map.md`, not task-slice front matter.
- V1 supports shared-state execution only (never plan `branch-local-state`);
  use `stacked-branch-workflow` for git stack operations.

## Task Template

Keep directory task indexes in `tasks/README.md` and slice files in
`tasks/<slice-id>.md`. For the full field template and an example slice, load
`references/slice-template-and-acceptance.md`.

## Readiness Gate

End with one gate decision (`READY`, `READY_WITH_NOTES`, `NOT_READY`, or
`NEEDS_USER_DECISION`), a short reason, and the next action. Do not mark
`READY` when tasks lack behavior/traceability/validation, lack required code
topology, break the outcome boundary, or merely repeat design headings.
