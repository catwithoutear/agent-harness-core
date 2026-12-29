---
title: Loop Contract
---

# Loop Contract

Use a small evidence loop for non-trivial agent work:

1. Observe current state and understand the affected behavior and authority.
2. Keep the goal, constraints and material evidence in current context; a short
   response can suffice for settled local work.
3. Before choosing the approach for custom code, apply minimal-implementation
   discipline: reuse existing capabilities, keep changes minimal, avoid
   premature abstraction, and preserve safety and compatibility invariants.
4. Plan proportionately: settled local work needs no separate design or task
   artifacts; settle unresolved behavior, ownership, compatibility, or
   dependency choices in owning artifacts before dependent implementation.
5. Implement only the authorized scope. Revisit complexity when changed code
   accumulates avoidable branching, wrappers, or core-file bloat.
6. Review the requested scope against current source and project baselines.
   Ordinary review selects investigation depth by risk; never narrow review
   scope or skip code paths based on author/parent assurances ("already
   hardened", "has fallback", "just check docs"). Delegated subagents use the
   host's projected `reviewer` (read-only) or `code-worker` (bounded write)
   role definition rather than ad-hoc roles.
7. Verify the outcome with the smallest credible permitted check and keep
   useful decisions/evidence at their existing owner. Preserve remaining work
   and exact next actions when handing off.

If a downstream discovery changes the accepted solution, return to solution
design and revisit dependent implementation design and tasks. Do not repair a
changed design inside a downstream artifact.

## One Reviewable Outcome Per Change

A change workspace contains one reviewable outcome. Split independent outcomes,
or outcomes with different risk tiers, into separate changes; do not hide a
second outcome behind a later task slice. When a change can only land after
another change, declare a `depends-on` relation in its change index and deliver
the work as a stack.

Independence and risk-tier judgment belongs to task-set review; validator
tooling does not decide it. Allowed relation types and their validation are
owned by `schemas/change-workspace.schema.json`.

## Solution Decision Record

When a meaningful design choice remains open after the proposal is challenged,
record the comparison before the solution-design review:

- at least two options, or one option with a written justification;
- the criteria drawn from the accepted requirements or design constraints;
- the evidence for each option;
- the selected option and, for each rejected option, the criterion and the
  reason it was rejected;
- the assumptions the choice depends on, and the trigger that reopens the decision.

Low-risk work with a settled direction may record a one-line justification
instead. `add-decision` writes only the section skeleton; fill every comparison
field above before the solution-design review. Write the record in the change
workspace as `decisions/DR-<nnn>-<kebab-slug>.md`, using the projected
decision-record template (`.changes/templates/decisions/decision-record.md`;
source `templates/changes/decisions/decision-record.md`). This is a review
judgment: no validator infers that a choice was meaningful.

### Active Decision Guardrails

In an active `.changes/<task-id>/` (resolved `state_root`, authorized execution;
never `review-only`/`plan-only` or new workspaces), record user-confirmed pivots,
rejections, or rollbacks as `frozen` `DR-*` and mark replaced `DR-*` `superseded`
(no parallel guardrail section). Re-read active `frozen` `DR-*` after compaction
or before external/subagent fixes; pause with `NEEDS_USER_DECISION` on conflict.

## Continuous Convergence

For execution requests, continue authorized work until the overall objective
satisfies its acceptance criteria; no workflow keyword or fixed phrase is
required. Explicit plan-only, review-only, budget, and staged-stop requests
remain boundaries. A phase, slice, review, or command is not overall completion.

If the objective is incomplete, take the smallest safe in-scope next action and
repeat correction, review, and verification without asking the user to say
"continue". Findings, failed checks, `NOT_READY`, incomplete work, missing
evidence, and ordinary technical uncertainty feed the next iteration; a handoff
or compaction checkpoint preserves the exact next action and continues the loop.

Before acting on a multi-item fix plan, check whether findings stem from a
zero-precedent mechanism or earlier patch; prefer reverting to a proven baseline
that removes the hazard class over layering extra locks, pools, or barriers.
Likewise, cap consecutive document-only design revision or review rounds at 2
before a source-grounded `reviewer` (`Mode: design`) deletion audit; when
cutting a heavy mechanism, re-evaluate the whole indirection chain from the goal
instead of anchoring on "lighter than v1" or keeping a smaller wrapper/registry.

Finish only when every applicable acceptance criterion passes. Pause dependent
work with `NEEDS_USER_DECISION` when an owner decision cannot be resolved from
accepted requirements and current evidence. `READY_WITH_NOTES` completes only
when acceptance criteria explicitly allow every residual note.

If the same check or an external blocker fails 2 consecutive times, stop and
record the gap and exact next action instead of widening edits blindly or
retrying indefinitely; do not call the objective complete. This loop grants no
new write, publish, deploy, or background scheduling authority.

The loop is generic. Project overlays add project-specific evidence, rules, and
validation commands through their own front door and memory.
