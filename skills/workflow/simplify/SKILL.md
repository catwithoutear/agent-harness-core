---
name: simplify
description: Use when the user requests simplification or authorized code changes contain complexity worth a behavior-preserving review.
---

# Simplify

Use when simplification is requested or changed code has complexity worth
revisiting. Routine edits need no separate pass or explanation for skipping
one. Keep the original goal and behavior invariants fixed.

## Authorization And Scope

Resolve scope from the request, current changes and task commits; an empty
current diff does not make a committed task empty. Use the MR target, explicit
base or repository state to select the base. Ask when candidate bases would
change ownership, scope or edit authority. Preserve unrelated changes, including externally authored changes outside edit
authority.

Review-only work returns opportunities. For delegation, pass a compact Scope Packet with the resolved target, included task range and material exclusions;
`edit_authorized`, `requested_mode=apply` or `requested_mode=opportunities`,
`behavior_invariants`, `validation_target` or no-command reason, and relevant
source, existing decisions and gaps. Apply mode requires `edit_authorized=true`.
Direct role dispatch has the same boundary. Use `code-simplifier` when useful;
an inline pass needs no packet document.

## Pass

1. Understand affected behavior, ownership and necessary callers before editing.
   Resolve behavior failures before optional clarity cleanup.
2. Inspect complex parts that matter: unnecessary state, wrappers, branching,
   duplication, unclear ownership or error handling.
3. Apply `workflow-control/references/minimal-implementation.md`: prefer no
   additional implementation, suitable existing capability or a clear local
   expression before custom machinery. Compare semantics, proposed call sites,
   lifetime and side effects when a replacement is material.
4. Make only worthwhile behavior-preserving edits within current authorization.
   Keeping a clear implementation is valid. Avoid new abstractions without a
   real complexity reduction or style churn unrelated to the task.
5. Run the smallest relevant validation permitted by the task and project, or
   state what was not run and the resulting limits.

Ordinary passes require no complete Unit Inventory, per-unit classifications,
per-dimension N/A table or proof that every retained block is irreducible.
Record comparisons deciding an actual proposed change or material keep claim.

## Exhaustive And Formal Assignments

For explicitly requested unit-by-unit analysis, build a Unit Inventory and
account for every class, function, method, and key block in the assigned scope,
grouping identical trivial units. Keep material comparisons inspectable using
`Capability Comparison Evidence` in the canonical reference. This duty does
not apply to ordinary passes.

For an admitted native formal assignment, use
`review-packet-gate:Source Navigation and Acceptance`, source-bound outputs and
`workflow-control:Review Coverage` acceptance. Preserve prior evidence after
edits. Explicit isolated execution keeps its admitted target view. Ordinary
passes do not automatically create snapshots or source-read receipts.

## Output

Report changes or opportunities, preserved behavior, material decisions and
validation limits. If nothing worthwhile was found, say so within the inspected
scope without claiming that no simplification exists. Use
`NO_SAFE_SIMPLIFICATION` only when an explicitly exhaustive assignment's
coverage and required comparisons support that stronger claim.

## Example Pass

A retry change adds nested branches. Simplify only those branches while
preserving retry count, final error and metrics. Reuse the focused retry check;
no whole-task inventory is needed unless explicitly requested.
