---
name: review-packet-gate
description: Use when preparing a formal review packet or readiness gate, running review-run, or tracking MR finding dispositions.
---

# Review Packet Gate

Review from evidence. A finding is valid only when it cites the changed
artifact, source path, design source, or command output that proves the risk.

## Review Scope

Use `multi-lens-review` for ordinary code review and re-review, and
`multi-lens-design-review` for planning artifacts. They can report source-proven
findings without this packet procedure. Ordinary reports do not require
snapshots, read receipts, a coverage verifier or formal gates.

Select formal `protocol=review-run` only when explicitly requested or required
by applicable project policy. A structured report or fresh perspective alone
is not selection. For formal review, use `workflow-control:Review Coverage`
for assigned scope and acceptance (including `Capability Comparison Evidence`
for reuse/necessity relations); preserve all admitted coverage and owner gates.
Never silently downgrade a required formal gate.

## Packet

For a formal readiness decision, require:

- scope under review;
- intended behavior;
- relevant design or requirement;
- diff or artifact paths;
- validation already run;
- scope-alignment evidence for the accepted requirement or design;
- changed contracts, consumers, or adjacent surfaces that must be complete;
- validation gaps and whether each gap is a finding or accepted residual risk;
- known residual risks.

Reject the packet as `NOT_READY` when the scope, intended behavior, source
artifact, or validation expectation is missing. Do not review a vague summary as
if it were the diff.

## Source Navigation and Acceptance

For admitted native formal review (including its reviewer and simplification
assignments), load `references/source-navigation.md` and prepare source
navigation through `scripts/review-target-digest.mjs` before launching the
first pass. Source-check establishes byte identity only (`semantics_verified=false`);
coordinator acceptance still follows `workflow-control:Review Coverage`. For
explicitly isolated `review-run`, never pass local roots, snapshots, expected
comparisons, or returns into Phase A.

## Completeness Checks

For implementation review, distinguish:

- correctness findings: the changed behavior is wrong, unsafe, or regresses;
- scope-alignment findings: the implementation does not match the accepted
  requirement, design, or task slice;
- consumer completeness findings: shared contracts, importers, callers,
  projections, generated outputs, or paired documentation were not updated;
- validation-gap findings: required evidence is missing or weaker than the
  review gate claims;
- accepted residual risks: gaps explicitly carried forward with owner, reason,
  and follow-up path.

Acceptance declaration checks for `acceptance: v1` delta specs are owned by
`change-planner:Acceptance Evidence`; read that contract there. Whether the
declared evidence proves the accepted behavior remains this review's judgment.

## Decision

Use the shared gate vocabulary:

- `READY`: no blocking finding remains.
- `READY_WITH_NOTES`: no blocker remains, but named residual notes must travel
  forward.
- `NOT_READY`: missing evidence, missing validation, unresolved finding, or
  unsafe scope.
- `NEEDS_USER_DECISION`: correctness depends on product, ownership, or policy
  intent that cannot be inferred from source evidence.
- `NEEDS_COUNCIL`: only the coordinator should emit this for high-risk
  independent evidence conflicts.

Specialist reviewers should recommend council escalation when needed, but the
coordinator owns the final `NEEDS_COUNCIL` decision.

## Minimal Example

Packet: "Review `skills/entry/ask-harness/SKILL.md`; intent is to improve skill
routing examples; tests added in `tests/test-skills.js`; `npm test` passed."

Decision: `READY_WITH_NOTES` when examples improve routing and no blocker
remains, but note that forward-testing with a fresh agent was not run.

If the request says "review the skill changes", inspect the worktree and collect
available evidence first. Ask only if material target ambiguity remains. Missing
evidence can make formal approval `NOT_READY` without preventing a qualified
ordinary review report.

## Finding Rules

- Lead with bugs, regressions, safety risks, and missing validation.
- Order findings by severity.
- Include file path, line or section, observed evidence, and expected behavior.
- Separate confirmed defects, unverified risks, project-rule violations and optional improvements.
- Use `multi-lens-review:Finding Judgment` for defect evidence; missing ordinary
  paperwork does not establish a defect or authorize a fix.
- Do not include style preference unless it creates a concrete maintenance or
  behavior risk.
- If the review is clean, say so and state material limitations that actually remain.

## Re-review

The coordinator reconciles prior findings from the owning review records and
their dispositions, including relevant nonblocking opportunities and
owner-withdrawn fixes. Preserve their identity across amendments, rebases and
scope changes; omission from a later clean report is not a disposition. Match
the finding's trigger, affected behavior and resolution evidence to the current
target, not merely an earlier tested fix or a different failure path. Honor an
explicit deferral or withdrawal: carry its owner, reason and remaining risk
without treating it as repaired or silently authorizing the deferred edit. Keep
this reconciliation in the existing Review Packet; do not feed prior conclusions
into isolated discovery lanes.

For each prior finding, state `resolved with evidence`, `still open`,
`superseded by a different fix or requirement`, `deferred with owner and
reason`, or `false positive with evidence`, then review the new diff.

For MR findings, load `references/mr-finding-lifecycle.md` (`defect`,
`project-style`, `false`; independent `replied`, `modified`, `verified`,
`reviewer_resolved` states; complete-task-diff scan and retrospective screen).

## Common Mistakes

- Approving because tests passed while the design requirement was not checked.
- Blocking on a preference without concrete risk.
- Accepting a packet that omits the changed artifact.
- Losing deferred findings during re-review.

## Review-Run Protocol

This is the sole structured review protocol, selected only by the exact
unversioned `protocol=review-run` field. Requests that do not satisfy this
contract fail closed and are never reinterpreted as a legacy review.

- Routing and selection detail: `references/review-run-routing.md`.
- Full execution (`execution_profile=native` default / `isolated`), target
  identity, Phase-A neutral packet separation, `Relation Ledger`, `Durable
  Lifecycle`, and the five owner gates plus `overall_gate`: load
  `references/review-run-protocol.md` only when `protocol=review-run` is active.

## Output Packets

- Context packet: goal and non-goals; active change when applicable; relevant
  source files and current state; constraints, risks, and owner questions;
  planned validation.
- Review packet: scope reviewed; intended behavior and design source; owning
  subsystem/module when implementation-design exists; diff or artifact paths;
  validation already run; findings and residual risks.
- Handoff packet: current phase; changed files; exact commands and results;
  unresolved questions; next checkpoint.

## Council Handling

Council is not majority vote. Use one synthesizer over multiple independent
positions. Preserve evidence quality, minority concerns, and the final decision
owner. Do not use council for routine disagreement, style preference, or missing
basic context.
