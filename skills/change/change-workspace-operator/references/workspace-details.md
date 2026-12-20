# Change Workspace Operator: Migration, Flows, And Execution Map

Owner skill: `change-workspace-operator`.

## Legacy Migration

Use migration only when a legacy proposal workspace needs structured-only
artifacts such as directory task slices, structured reviews or decisions, or an
implementation-design pack. First run `migrate <change-id> --dry-run` and review
the listed sources, archive destinations, and generated paths. Then run
`migrate <change-id> --apply` with one writer for the change workspace.

The operation archives exact bytes of top-level `review-log.md`, `timeline.md`,
and `tasks.md` under `.changes/archive/<change-id>/legacy/`, writes indexes and
one provenance decision, and never fabricates review rounds, task slices, or an
implementation-design pack. Archive or generated-file conflicts stop before
source removal. Writes are archive-first and monotonic, so an interrupted run
is completed by running apply again. Once no top-level legacy source remains,
repeat apply is a no-op and preserves subsequent edits. Validate the migrated
change before creating the next structured artifact.

## Example Flows

- New task term: run `add-terminology`, fill the table, then validate the change.
- Scope packet before design: record confirmed, disputed, and unverifiable
  claims in `requirements.md`, `research.md`, `proposal.md`, or `design.md`
  with source references, outcome expectations, constraints, code landscape,
  risk areas, and scoping confidence. Do not create a new template unless the
  existing owning artifact cannot hold the evidence.
- When solution design is required: record each still-open choice's comparison
  per `rules/loop-contract.md:Solution Decision Record`, wait until the
  solution-design review is ready, then assess the implementation-design
  trigger. When the trigger applies, populate and review the pack before using
  `change-planner` to create task slices. Review the complete task set before
  implementation. Writers create structure and validators check repository
  policy; neither makes a semantic readiness decision.
- Multi-worktree assignment: create the task slice first, then use
  `assign-slice` to write or update `execution-map.md`. The map owns scheduling
  fields; task slices own implementation details and evidence.
- Claimed or active work: include `--branch` and `--worktree`. Relative
  `Worktree` values are normalized locally, and the persisted value is a local
  execution coordinate, not portable branch truth.
- Gated status update: `blocked`, `ready`, `merged`, and `superseded` require
  `--last-evidence <change-relative.md#heading>`. Keep `Last Evidence`
  change-relative; do not put URLs, commit hashes, or free-text logs in the map.
- Stacked topology: use `--topology stacked` only with `--depends-on` or
  `--base`, and use `stacked-branch-workflow` for git stack operations.
- New implementation design pack: run `add-implementation-design`, then fill the
  required topology documents. Keep `Subsystem` as the capability/runtime
  boundary and `Module` as the code organization boundary. The tool creates all
  standard paths for stable indexing, but the pack README's minimum/N/A rule
  still applies: core documents are `01`, `02`, and `06`; fill `03`, `04`, `05`,
  and `07` when their risk surfaces exist, otherwise mark sections `N/A` with a
  reason. For small localized work below the trigger threshold, keep a no-design
  reason in the plan instead of creating the pack.
- If a solution decision changes after the pack or task set exists, return to
  solution design and revisit dependent artifacts. Do not hide the change in a
  task slice.
- New review round: only for a readiness review, re-review, freeze decision, or
  other review event that changes the decision state. Run `add-review`, write
  concise findings and the decision, then ensure `reviews/README.md` makes the
  current authoritative round obvious.
- New timeline event: only for a user decision, design pivot, superseding event,
  validation state reversal, handoff, or other chronology that changes how later
  agents should interpret the workspace. Run `add-timeline`, write the event
  and evidence pointer, then keep the detailed evidence in the owning document.
- Unexpected file warning: run `--inventory --json`, read the file, choose move,
  allowlist, consolidate, or remove, then rerun with `--strict-layout` only after
  the semantic decision is clear.

## Execution Map Contract

`execution-map.md` is the scheduling authority for multi-worktree execution in
the V1 shared-state model. V1 does not implement branch-local-state. The
canonical state lives under one `.changes/<change>` state_root, while code edits
may happen from one or more code_root worktrees.

The map columns are `Slice`, `Topology`, `Status`, `Branch`, `Worktree`, `Base`,
`Depends On`, `Owner`, and `Last Evidence`.

- `planned` may omit `Branch` and `Worktree`.
- `claimed`, `active`, `blocked`, and `ready` require `Branch` and `Worktree`.
- `blocked`, `ready`, `merged`, and `superseded` require `Last Evidence`.
- `parallel` rows must not depend on other rows.
- `stacked` rows need `Depends On` or `Base`; ready stacked dependencies should
  be `ready` or `merged`, and merged stacked dependencies should be `merged`.
- `Worktree` is local and advisory during handoff. Reassign stale local paths
  through `assign-slice`; keep portable evidence in task slices, reviews, or
  decisions and reference it from `Last Evidence`.
