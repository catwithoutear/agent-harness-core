---
name: multi-lens-review
description: Use when reviewing code, a diff, commit, merge request, or current task against its intended behavior and applicable project rules.
---

# Multi-Lens Review

Use this for ordinary code review and re-review. Apply the project-native
baseline for domain facts and conventions. `workflow-control:Review Coverage`
owns scope; `review-packet-gate` owns formal readiness and review-run contracts.
Use `multi-lens-design-review` for planning artifacts and `grill-diff` for
interactive hunk review.

## Protocol

1. Resolve the requested target and intent from the request and current repo.
   Include committed task changes, staged/unstaged changes and in-scope new
   files for whole-task review. Ask only when target ambiguity would materially
   change the review.
2. Read applicable project instructions and inspect the changed behavior with
   necessary callers, consumers, contracts and failure paths. Existing code,
   old checks and design history inform the review; accepted requirements and
   applicable invariants determine expected behavior.
3. Use Lens Selection as investigation prompts. Select depth by risk and
   uncertainty; ordinary review needs no per-family N/A or coverage table.
   For persistence and lifecycle changes, trace externally visible state
   changes through material failure exits and the owner of cleanup or retry
   state, including relevant unchanged frameworks.
4. For material reuse or necessity questions, use
   `workflow-control/references/minimal-implementation.md`. Compare actual
   operations and required results under the same behavior constraints;
   record only comparisons affecting a conclusion or proposed change.
5. Check findings against current source or executed evidence, consider
   counter-evidence, deduplicate by root cause, and report by impact.
6. State scope, material limitations and validation reviewed or executed.
   Respect project restrictions on builds, tests, lint and CI.

### Proactive Cross-Surface Checks

Do not restrict inspection to edited lines. When the diff hits any trigger
below, perform the check proactively before concluding:

- **Newly consumed fields (producer lifecycle check):** If the diff newly
  reads, persists, or surfaces a field—or tightens consumer validation on an
  existing field—trace its upstream producers across success, pre-initialization
  failure, mid-operation failure, and skip exits, including unchanged producer
  lines where a previously unused field is activated, lacks fallback symmetry,
  or could degrade into silent record drops.
- **Shared invariants (all-writer and double-write sweep):** If the diff
  changes a shared state, persistence, or publication invariant, search the
  owning module for every writer to that target to catch both bypassed sibling
  paths (missing updates) and upstream call sites that still write the same
  key or side effect (stacked double writes).
- **Defensive comments (comment-to-contract check):** If the diff relies on
  prose comments to keep callers safe (for example, "single-threaded today",
  "caller must not mutate", or "reference stays valid outside the lock"),
  check whether a tighter signature, immutability qualifier, value copy, or
  narrower scope can enforce the invariant structurally.
- **Post-fix same-pattern sweep:** After fixing or reviewing any pattern-level
  issue (error diagnostics, unused imports/includes, null or error checks,
  helper consolidation, or duplicate writes), sweep the complete task diff for
  equivalent occurrences proactively rather than waiting for a reviewer to
  flag "same as above".
- **Core-file blast-radius & responsibility creep:** When a diff adds a
  self-contained sub-state-machine, independent lifecycle, or substantial net
  growth (~150-200 net lines as a review trigger, not a mechanical split rule)
  to a high-fan-in shared core file (central server, base handler, or shared
  library hub), evaluate extracting a cohesive collaborator mounted via thin
  hooks versus keeping it inline, judging by responsibility boundaries and
  maintenance cost rather than line count alone.
- **Cross-file structural duplication:** Compare modified files across the
  complete task diff; when two or more components mirror the same non-trivial
  state machine or control flow, evaluate extracting a shared component before
  declaring ready (or document the concrete reason sharing would couple
  unrelated lifecycles).
- **Surprise-diff / incidental change audit:** Audit every non-obvious
  incidental edit outside the primary goal (for example, macro/keyword swaps,
  concurrency-policy changes, or unrelated signature/header touches). Revert
  unnecessary edits, move separable cleanup to an independent prerequisite
  change/MR consistent with repository commit policy, or explicitly justify the
  concrete trigger in the commit/handoff summary.

**Triggered check notes:** Only when one of these triggers fires on the diff,
add a brief one-line verification note per triggered check in the review
summary (naming the searched symbol/target and outcome). Omit untriggered
items instead of adding `N/A` boilerplate.

Ordinary review uses current source and accurate locations without mandatory
snapshots, source-read receipts, coverage-verifier dispatch or formal gates.
A structured report, re-review, a fresh perspective or the word "deep" alone
selects none of these. Enter `protocol=review-run` only when explicitly selected
or required by applicable project policy; then follow `review-packet-gate`,
including its source navigation and assigned coverage duties.

## Lens Selection

Consider the concerns relevant to the affected behavior:

- behavior and correctness;
- compatibility and migration;
- data integrity and persistence;
- concurrency, lifecycle, and state transitions;
- security and trust boundaries;
- performance and scale;
- observability, operations, and rollback;
- documentation, tests, and user-facing contract;
- operation-level public capability reuse and block necessity;
- project idioms, naming, API clarity, and maintainability.

A focused review does not establish whole-task readiness. Formal or explicitly
exhaustive assignments retain their declared scope and coverage requirements.

## Finding Judgment

Distinguish confirmed defects, unverified risks, project-rule violations and
optional improvements. A confirmed defect needs a supported contract or
invariant, trigger, reachable execution path and adverse outcome. These are
reasoning criteria, not a mandatory four-field form. Source reasoning can
establish the causal chain without runtime reproduction.

Seeing a changed check, a suspicious construct or a failing injected example
alone does not establish a production defect. Check upstream normalization,
ownership, supported inputs and actual consumers. An old implementation is
not automatically the standard to restore. Withdraw unsupported findings.

Give actionable findings a location, concise reasoning, concrete impact and
supporting evidence. Assign severity from impact and exposure. Calibrate
confidence to the whole claim; no numeric confidence score is required.
Keep uncertainties visible rather than promoting them because their imagined
impact is severe. A behavior-preserving simplification may be a nonblocking
opportunity without being a runtime defect.

## Fresh Perspectives

Use bounded reviewer or specialist passes only when needed. One pass may cover
several concerns; ordinary review requires no fixed role count or coverage
verifier. The coordinator synthesizes evidence rather than votes.
For non-trivial multi-file or swarm changes, do not restrict review to design
conformance and functional correctness alone; ensure the review or a bounded
`simplify` pass covers the mergeability triggers in `Proactive Cross-Surface Checks`.

For a fresh outside perspective provide neutral background, goal, exact target,
constraints and relevant context. Do not supply expected findings, suspected
bugs or a desired fix. A fresh context (`fork_turns=none` where supported)
helps avoid repeating prior conclusions; it does not prove strong isolation.
An optional code-only pass may omit pre-written plans and prior findings;
synthesize it with intent-aware review rather than infer requirement compliance.

## Re-review

Recheck previous findings against the current target and their actual trigger.
State whether each material finding is resolved, open, superseded, deferred or
withdrawn, then inspect risks introduced by the fix. For any pattern-level fix
applied in this round, run a proactive same-pattern sweep across the complete
task diff (not only the file named in the prior comment) and record the sweep
outcome concisely. Preserve explicit owner withdrawals and deferrals. Use the
existing report or authorized record; ordinary re-review requires no new packet
or formal protocol.
For formal gates or MR disposition state, follow `review-packet-gate`.

### Verifying And Applying External Review Comments

When asked to verify or apply findings from human reviewers or another AI
(including inline `suggestion` blocks):

- **Check premise, scope, and prior decisions:** Verify factual claims against
  current source, distinguish new regressions from pre-existing behavior, and
  check earlier MR discussions so adopting a new suggestion does not silently
  regress a previously accepted requirement or diagnostic contract.
- **Audit local `suggestion` scope and sibling symmetry:** Do not copy a narrow
  condition or single-line guard blindly; inspect sibling fields and dereferences
  of the same handle in the surrounding block to keep guards and fallbacks
  symmetric and verify that other modes or branches do not lose valid values.

## Example Synthesis

A removed null check is a clue. If the caller's verified contract guarantees
initialization, withdraw that concern. If untrusted input can reach a write
outside its authorized root, report the supported defect and smallest repair.
Keep a worthwhile wrapper removal separate as an optional improvement.
