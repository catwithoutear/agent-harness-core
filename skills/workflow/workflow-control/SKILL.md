---
name: workflow-control
description: Use when agent work needs an evidence-gated workflow, continuous convergence, active change coordination, implementation slicing, council escalation, or handoff discipline.
---

# Workflow Control

Use the repository's current files and commands as authority. The loop exists to
prevent agents from planning from stale memory, implementing more than the
agreed slice, or closing work without reviewable evidence.

## Risk Tiers

Scale investigation and coordination to actual uncertainty and impact. Local,
settled work can use a short plan and direct verification. Write design and
handoff materials when unresolved decisions, dependency order or coordination
make them useful, or when project policy requires them. High risk may justify
independent review; ordinary disagreement does not require a council.

## Loop

Follow the canonical loop and its return-to-design rule in
`rules/loop-contract.md` (projected as `.rules/loop-contract.md`). This skill
supplies the risk tiers, required materials, review coverage, gate vocabulary,
and packets used at each step.

## Continuous Convergence

For execution requests, continue authorized work until the overall objective
satisfies its acceptance criteria. No workflow keyword or fixed phrase is
required. Respect explicit plan-only, review-only, budget, and staged-stop
requests; completion never grants additional action authority or scheduling.

| Instruction | Result |
|---|---|
| `按照 workflow 收敛` | Continue authorized work to the overall objective. |
| `continue until complete` | Continue authorized work to the overall objective. |
| `use the workflow to inspect the current state` | Complete the inspection only; no implementation authority. |
| `plan first and wait for approval` | Deliver the plan and stop before implementation. |

Keep the overall objective and applicable acceptance criteria in current context,
then continue without asking the user to send another "continue" message.

After each implementation, review, correction, or verification iteration:

1. Evaluate the overall objective against the user request and acceptance criteria;
   do not substitute a phase, slice, review, or command gate for completion.
2. If incomplete, select the smallest safe in-scope next action and re-enter the
   appropriate phase. Findings, failed checks, `NOT_READY`, and missing evidence
   feed the next iteration instead of returning a progress-only handoff.
3. If downstream evidence changes an accepted decision, return to its owning
   design artifact before continuing dependent work.
4. Repeat until every applicable acceptance criterion passes or an owner decision
   is needed.

`READY` advances only the current phase; `READY_WITH_NOTES` completes the
objective only when the acceptance criteria allow every residual note. Preserve
the objective, evidence, remaining gaps, and exact next action across handoffs
and compaction checkpoints. Pause dependent work with `NEEDS_USER_DECISION` when
owner authority is required. If an external blocker persists after reasonable
safe attempts, report partial status and next action without claiming completion.

## Role Contracts

Role text is not loaded by default. When delegation is useful or explicitly required, open the role
contract and pass it to the host's native subagent or teammate facility. The
contract carries objective, inputs, evidence duties, authority boundaries, output
contract and completion criteria; it grants no extra authority and does not
override the review or gate rules owned elsewhere. Projection renders the static
client agent files from these same contracts.

| Role | Load when |
|---|---|
| [`harness-orchestrator`](references/role-contracts/harness-orchestrator.md) | multi-phase artifact-driven work |
| [`repo-mapper`](references/role-contracts/repo-mapper.md) | map ownership, entry points, flows before planning |
| [`design-alternatives`](references/role-contracts/design-alternatives.md) | three orthogonal design options with tradeoffs |
| [`solution-designer`](references/role-contracts/solution-designer.md) | repository-grounded design after a direction is chosen |
| [`planning-reviewer`](references/role-contracts/planning-reviewer.md) | read-only review of planning or design artifacts |
| [`implementation-planner`](references/role-contracts/implementation-planner.md) | ordered reviewable slices with validation gates |
| [`code-worker`](references/role-contracts/code-worker.md) | one bounded, approved implementation slice |
| [`reviewer`](references/role-contracts/reviewer.md) | read-only evidence-first review of a diff or behavior change |
| [`review-verifier`](references/role-contracts/review-verifier.md) | independent review-coverage inventory |
| [`council-synthesizer`](references/role-contracts/council-synthesizer.md) | evidence-weighted synthesis of several positions |
| [`code-simplifier`](references/role-contracts/code-simplifier.md) | behaviour-preserving simplification pass |

## Required Materials

For local work with a settled solution, identify the goal, affected behavior
and validation in a short plan; the response can suffice. No separate
no-design/no-pack justification, context document or task set is required.

When material behavior, ownership, compatibility or dependency decisions remain
unresolved, gather evidence and settle them before dependent implementation.
Use design and task artifacts when they resolve those decisions or support
coordination; follow explicit project artifact and approval requirements.
Preserve existing frozen decisions and record material changes at their owner.
For material solution choices, use
`rules/loop-contract.md:Solution Decision Record` rather than duplicating it.

## Requirement Intake And Change Relations

When an authorized change workspace uses solution design, fill `requirements.md`
with the request, problem/workaround, observable success signal, non-goals, and
open questions (marking guesses as inferred; low-risk work may use a compact
form). Intake completeness is a review judgment.

Declare change coupling in `## Change Relations` with `harness-change-doc relation`
before task-set review closes (`schemas/change-workspace.schema.json`; standalone
changes leave it empty). Apply `rules/loop-contract.md:One Reviewable Outcome
Per Change` rather than restating it.

## Objective Work Ledger

Long-running objectives record derived work (`W-01`, `derived_work: v1`,
`templates/changes/objective-requirements.md`) in `requirements.md` under
`## Derived Work` via `harness-change-doc work add|update|list <objective>`.
Active rows need owner, next action, and `updated` date; `done` needs evidence
or a change, with bidirectional `spawned-from <objective>` links validated by
`harness-change-validate`.

## Review Coverage

Resolve the requested scope, including staged/unstaged changes, in-scope new
files and committed task changes. Inspect necessary callers, contracts,
consumers, generated surfaces and tests; an empty latest diff is not an empty
task. Preserve unrelated work. A focused answer does not approve the whole task.

Use `multi-lens-review` for ordinary code review and re-review,
`multi-lens-design-review` for planning artifacts, and the applicable native
baseline for project facts. Their dimensions are investigation prompts; select
depth by risk and uncertainty. Ordinary work requires no per-dimension N/A,
complete Unit Inventory or proof that every kept block is irreducible. State
material limitations without inventing coverage assurance.

Enter formal `protocol=review-run` only when explicitly selected or required by
project policy. Ordinary review, re-review and simplification require no source
snapshot, read receipt, verifier dispatch or gate decision. Source evidence can
support a confirmed defect; unsupported applicability or failure premises stay
unverified. A brief argument can establish a claim without a fixed form.

For admitted formal coverage or explicitly exhaustive simplification, load
`references/formal-coverage-acceptance.md` (which owns `Capability Comparison
Evidence` acceptance, bounded return reconciliation, and formal `review-run`
DimensionRef/false activation closure checks). The
runtime verifies declared identities and closure, not an intrinsic semantic checklist.

## Evidence Skills

Use focused evidence skills inside the loop instead of stretching the coordinator
role:

- `architecture-scout`: unclear ownership, entry points, call flow, or precedent.
- `diagnose`: unclear bug, failed test, regression, symptom, or root cause.
- `prototype-spike`: bounded feasibility/design-risk experiment during draft.
- `verification-first`: smallest credible validation loop and reporting discipline.

Record non-trivial findings in `.changes` only when writes are authorized;
otherwise return evidence in the response.

## Minimal Implementation Gate

When a design, plan, task slice, or implementation would add custom code, read
[`references/minimal-implementation.md`](references/minimal-implementation.md).
Apply its ordered decision ladder after understanding behavior, callers,
ownership, invariants, and failure boundaries. Carry the compact
minimal-implementation disposition into the plan or slice when material.
Reuse `diagnose` for unproven root cause and `verification-first` for the
narrowest credible runnable check.

## Harness Behavior Evaluation

For a claimed controlled behavior comparison, use
`references/minimality-behavior-evaluation.md`. Ordinary instruction edits may
use repository checks and source-backed cases (labeled as
lightweight consistency evidence, not a measured reduction in defects or cost).
Do not create an evaluation framework or require live A/B for wording changes.

## Implementation-Design Trigger Rule

Use an implementation-design topology pack when it resolves material cross-
subsystem ownership, dependency order, lifecycle/failure behavior or execution
handoff questions, or when applicable policy explicitly requires it. Settle
upstream decisions before slicing dependent work. A local settled change needs
no pack or justification for its absence. Directory presence is not readiness.

## Packets

Resolve `state_root`, `code_root`, and `active_change` before regulated writes.
For context, review, handoff, and example material templates, see
`references/packet-templates.md` when needed; ordinary settled work needs no
separate packet document.

## Gate Decisions

For explicit workflow gates, use `READY`, `READY_WITH_NOTES`, `NOT_READY`,
`NEEDS_USER_DECISION`, or `NEEDS_COUNCIL` (coordinator-only; specialists may
recommend escalation). During continuous convergence, `NOT_READY` feeds the next
iteration when no owner decision is required.

## Review-Run Routing

Load `review-packet-gate/references/review-run-routing.md` only when a formal
`protocol=review-run` review is selected; ordinary review does not load it.

## Council Handling

Council is not majority vote. Use one synthesizer over multiple independent
positions, preserving evidence quality, minority concerns, and the decision
owner. Never use council for routine disagreement or missing basic context.

## Common Mistakes

- Planning from remembered files or choosing custom code before Minimal Implementation Gate.
- Expanding slices mid-implementation or triggering a separate simplify pass for routine edits.
- Stopping after review without planned verification, or stopping at `NOT_READY` during continuous convergence.
- Treating warnings as harmless, or coding from prose designs lacking topology/lifecycle/order when required.
