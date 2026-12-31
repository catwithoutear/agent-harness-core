---
title: Loop Contract
---

# Loop Contract

Use a small evidence loop for non-trivial agent work:

1. Observe current state and understand affected behavior and authority.
2. Keep the goal, constraints, and material evidence in context; a short
   response can suffice for settled local work.
3. Apply minimal-implementation discipline: reuse existing capabilities, avoid
   premature abstraction, and preserve safety and compatibility invariants.
4. Plan proportionately: settled local work needs no `.changes` workspace;
   settle unresolved behavior, ownership, or dependency choices in `plan.md` or
   `decisions/DR-*.md` before dependent implementation.
5. Implement only authorized scope; trim avoidable branching or core bloat.
6. Review against current source and project baselines without skipping paths on
   author assurances ("already hardened", "has fallback", "just check docs").
   Delegated subagents use the three static capability envelopes (`explorer`,
   `code-worker`, `reviewer`) paired with a dynamic 5-field Mission Packet.
7. Verify with the smallest credible check, record durable decisions in their
   owning `.changes` artifacts, and preserve exact next actions on handoff.

If a downstream discovery invalidates the accepted direction, update `plan.md`
and `decisions/DR-*.md` before continuing downstream edits.

## Subagent Envelopes & Mission Packet

Project three static capability envelopes rather than role proliferation:
- `explorer` (`writable: false`): source mapping, call chains, log distillation,
  and `$TMPDIR` read-only/falsification probes.
- `code-worker` (`writable: true`): bounded edits under `Mode: implement |
  prototype | bisect`; default `implement` does NOT commit, and `git commit --
  <authorized-paths>` is permitted only when `Commit: checkpoint` is explicit.
- `reviewer` (`writable: false`): adversarial code/design/re-review checks plus
  `$TMPDIR` reproduction/breakage probes with zero worktree mutations.

Every delegated dispatch carries a 5-field **Mission Packet**:
1. `Goal`: single outcome or question to resolve.
2. `Envelope & Mode`: `explorer | code-worker (implement|prototype|bisect) |
   reviewer (code|design|re-review)` and explicit `Commit: checkpoint` if any.
3. `Scope & Pointers`: exact files, `path:line` anchors, or `.changes` paths.
4. `Frozen Constraints`: invariants, rules, and active `frozen` `DR-*` paths.
5. `On-Demand Procedure Pointers & Done Predicate`: exact projected procedure
   guide paths when needed and objective pass/fail exit criteria.

## One Reviewable Outcome Per Change

A change workspace contains one reviewable outcome. Split independent outcomes
or risk tiers into separate changes; stack dependent changes in branch order
and record prerequisites in `plan.md`. Workspace layout (`plan.md`,
`decisions/DR-*.md`, `reviews/R<nn>-<slug>.md`) is owned by
`schemas/change-workspace.schema.json`.

## Solution Decision Record

When a meaningful design choice remains open before locking `plan.md`, record
a comparison before implementation or design review:
- at least two options (or one option with written justification);
- criteria from accepted requirements or constraints, with evidence per option;
- the selected option and the failing criterion/reason for each rejected option;
- underlying assumptions and the trigger that reopens the decision.

Low-risk settled work may record a one-line justification in `plan.md`. Run
`harness-change-doc add-decision <change-id>` to create
`decisions/DR-<nnn>-<kebab-slug>.md` (projected `.changes/templates/decisions/decision-record.md`;
source `templates/changes/decisions/decision-record.md`) and fill all fields.

### Active Decision Guardrails

In an active `.changes/<change-id>/` (resolved via `harness-change-doc` inside
authorized execution; never `review-only`/`plan-only` or unrequested workspaces),
record user-confirmed pivots, rejections, or rollbacks as `frozen` `DR-*` and
mark replaced `DR-*` `superseded` via `harness-change-doc set-status`. Re-read
active `frozen` `DR-*` after compaction or before subagent fixes; pause with
`NEEDS_USER_DECISION` on conflict.

## Continuous Convergence

Continue authorized execution until acceptance criteria pass; plan-only,
review-only, budget, and staged-stop limits remain binding boundaries.

- **2-Strike `Attack the Premise`**: when two fix attempts sharing an implicit
  premise fail the same gate, stop patching and independently verify or
  falsify that shared premise (via `explorer` or a `$TMPDIR` probe) before a
  third attempt.
- Prefer reverting to a proven baseline over layering locks or wrappers onto a
  zero-precedent patch; cap consecutive doc-only design/review rounds at 2
  before a source-grounded `reviewer` (`Mode: design`) deletion audit.
- Pause with `NEEDS_USER_DECISION` when an owner decision blocks progress.
  `READY_WITH_NOTES` completes only when acceptance criteria allow every note.
- If the same check or external blocker fails 2 consecutive times without a
  broken-premise pivot, stop and report the gap and exact next action.

The loop is generic. Project overlays add project-specific rules and validation
through their own front door and memory.
