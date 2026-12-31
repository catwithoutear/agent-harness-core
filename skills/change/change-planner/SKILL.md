---
name: change-planner
description: Use when turning settled goals, technical notes, or draft plans into v4 .changes plan.md slices, decision records, ambiguity checks, and validation steps.
---

# Change Planner

Convert a settled direction or rough technical input into a reviewable v4
`.changes/<change-id>/plan.md` (with `decisions/DR-*.md` when open choices exist)
before coding starts or resumes. A settled local change needs no `.changes`
workspace; a compact response with goal, affected source, validation, and
rollback suffices.

## Boundaries & Authority

Use this skill for structuring `plan.md` (`## Goal`, `## Approach`, `## Slices`,
`## Validation`), surfacing ambiguities, recording `DR-*` decisions, and
replanning after review findings. Tool availability never authorizes creating a
new `.changes/` workspace during `review-only`, `plan-only`, or read-only tasks.
Pre-authorized `decisions/DR-*.md` updates in an active workspace follow
`rules/loop-contract.md:Active Decision Guardrails`.

## Required Inputs & Ambiguity Handling

Resolve active `state_root` / `code_root`, current `plan.md` and `DR-*` state,
and evidence from `architecture-scout`, `diagnose`, `prototype-spike`, or
`verification-first`. Separate claims before slicing:

| Claim status | Handling |
|---|---|
| Confirmed | Anchor to source paths, symbols, or command output. |
| Disputed / Unverifiable | Keep visible in an ambiguity table (`Question`, `Impact`, `Owner`); never invent APIs, files, or states. |

Return `NEEDS_USER_DECISION` if material behavior, ownership, or compatibility
remains unresolved. Apply `rules/loop-contract.md:Solution Decision Record` for
open choices and `rules/loop-contract.md:One Reviewable Outcome Per Change` to
keep each change workspace scoped to one reviewable outcome.

## v4 `.changes` Workspace Commands

`harness-change-doc` defaults to worktree-local `.changes` on `init` and falls
back to `<common-root>/.changes` for reads when absent locally (override with
`--state-root <path>` / `--repo-root <path>`):

| Need | Command |
|---|---|
| Read schema policy | `harness-change-doc policy --json` |
| Resolve roots | `harness-change-doc resolve [--change <id>] --json` |
| Create v4 workspace | `harness-change-doc init <change-id> [--description "..."] --json` |
| Inspect status / read | `harness-change-doc status [<change-id>] --json` / `read <change-id> [--artifact <type>] [--status <status>] --json` |
| Record / freeze DR | `harness-change-doc add-decision <change-id> --slug <slug> [--status draft\|frozen] [--supersedes DR-nnn]` |
| Transition artifact status | `harness-change-doc set-status <change-id> --path <relpath> --status <status> [--supersedes DR-nnn]` |
| Add review round | `harness-change-doc add-review <change-id> --slug <slug> [--round <n>] [--status draft\|ready]` |
| Validate v4 workspace | `harness-change-validate (--change <id> \| --all-active) [--status] [--json]` |

`plan.md` allows `draft | active | ready | done`; `decisions/DR-*.md` allows
`draft | frozen | superseded`; `reviews/R<nn>-<slug>.md` allows `draft | ready`.
No `README.md` indexes are maintained in v4.

## Planning Flow

1. **Read current state**: run `harness-change-doc status` / `read` when a
   workspace exists; check active `frozen` `DR-*` records first.
2. **Select mode**: `plan-only` (local settled change—no `.changes` workspace or
   formal review required unless risk warrants it) or `plan-and-track` /
   `slice-refine` / `review-replan` (write/update `plan.md` and `decisions/DR-*.md`).
3. **Slice by behavior**: write dependency-ordered `- [ ] ` checkboxes under
   `## Slices`, each naming the affected behavior, source files/modules,
   validation target (or gap), and rollback margin. Keep `## Goal`, `## Approach`,
   `## Slices`, and `## Validation` accurate and visible (never hide risks or
   open decisions when presenting a plan).
4. **Validate & gate**: run `harness-change-validate --change <id> --json` and
   close with one gate verdict (`READY`, `READY_WITH_NOTES`, `NOT_READY`, or
   `NEEDS_USER_DECISION`), reason, and next action.
