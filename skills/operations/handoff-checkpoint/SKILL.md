---
name: handoff-checkpoint
description: Use when continuing work later, compacting context, handing work to another agent, or recording current state before stopping.
---

# Handoff Checkpoint

Prefer writing a compact handoff at natural phase boundaries (research -> design
-> implementation -> review) and starting a fresh session—or forking a separate
session for parallel tracks—rather than waiting for lossy mid-task compaction.
The next agent should be able to resume from pinned file paths, verified
decisions, and current filesystem state without trusting stale conversation
history.

## Include

- objective and current phase,
- repositories, branches, worktrees, resolved `state_root`, and `code_root`,
- active change workspace (`plan.md` slice checkboxes and `reviews/`), or
  explicit no-change/root-unresolved reason,
- active `frozen` `DR-*` paths (with one-line boundaries) and `superseded`
  `DR-*` IDs,
- branch/worktree coordinates when stacked or multi-worktree work is active
  (`Worktree` path, branch, dependencies, and `Last Evidence` pointer),
- files changed and files intentionally untouched,
- commands run and exact results,
- validation still missing,
- blockers, risks, and user decisions needed,
- assumptions that came from memory or previous conversation,
- next concrete checkpoint.

## Evidence Rules

- Prefer current `git status`, validator output, test output, and file paths.
- Mark stale or unverified facts clearly.
- Include absolute paths when multiple worktrees or repositories are involved.
- Mark every local `Worktree` coordinate as machine- and checkout-local; if the
  receiver is in another checkout or worktree, resolve `state_root` with
  `harness-change-doc resolve` and flag the stale `Worktree` path risk.
- Keep `Last Evidence` references change-relative and point to the owning
  `plan.md`, `reviews/R<nn>-<slug>.md`, `decisions/DR-*.md`, or handoff note
  instead of copying large logs into the checkpoint.
- Preserve failed command output when it explains the next action.
- Do not summarize away unresolved findings from prior reviews.
- On resume or post-compaction continuation, re-read pinned active `frozen`
  `DR-*` files from `state_root/.changes/<task-id>/decisions/` before editing
  and never carry `superseded` `DR-*` forward as active authority.

## Shape

Use short sections:

- Goal
- Current State
- Changed Files
- Evidence
- Open Risks
- Next Step

Keep the handoff compact. It is a continuation contract, not a full report.

## Good vs Bad

Good: "`npm test` passed at `/repo`, 16 tests; validator failed once on unknown
tag `skills`, then passed after adding it to the change index."

Bad: "Tests are good now." This hides command, location, result count, earlier
failure, and the fix that made the evidence trustworthy.

## Never

- Claim work is complete unless verification was run or explicitly impossible.
- Omit a dirty worktree because the changes are "obvious".
- Treat dirty `.changes/<change>` paths or `--all-active` output as active
  change proof without explicit `harness-change-doc resolve` / `status`.
- Convert uncertain memory into confirmed current state.
- Include secrets, tokens, private credentials, or unnecessary large logs.
