---
name: harness-review
description: Use when dispatching or running code, diff, design, plan, or re-review passes, or tracking review finding dispositions across revisions.
---

# Harness Review

Coordinate read-only adversarial reviews and finding closure without parent
narrative anchoring or manual JSON receipts.

## Pull-Dispatch & Input Stripping

When dispatching `reviewer` (for code, design, plan, or `re-review`):

- Pass **pointers first**: bare `base..HEAD` range, target file/doc paths
  (e.g., `.changes/<id>/plan.md`), baseline branch (`origin/<default>`), and
  review mode (`code | design | re-review`).
- Include only traceable `USER_ADJUDICATED` constraints (direct user quotes,
  issue text, or active `frozen` `DR-*` paths—never `superseded` `DR-*`).
- Strip parent-agent reasoning, self-defense, prior-baseline anchors, and
  "already simplified / fixed / do not overturn" claims.
- Do not fabricate JSON read receipts or require a coverage-verifier subagent.

## Inline Execution (No Subagent)

When reviewing inline, load `.agents/roles/reviewer.md` (fallback
`~/.agents/roles/reviewer.md`). If uninstalled, run a read-only adversarial
check emitting `Verdict`, `Target & Baseline`, `Checks & Probes`, and
`Unverified Scope` (`READY | READY_WITH_NOTES | NOT_READY | NEEDS_USER_DECISION`).
Record persistent rounds in `.changes/<id>/reviews/R<nn>-<slug>.md` via
`harness-change-doc add-review`.

## Finding Lifecycle

Classify findings as `defect`, `project-style`, or `false` (disproved by source
evidence). Track four states—never collapse them into "done":
`replied` (thread reply posted), `modified` (diff updated), `verified` (declared
check ran on new revision), and `reviewer_resolved` (reviewer/owner confirmed).

- Carry unresolved findings across `amend`/`rebase`; sweep the full diff for
  sibling occurrences before `re-review`.
- **Stacked rebase Verdict inheritance**: after rebasing an upper stack branch,
  compare per-commit `git patch-id --stable` across `<old-base>..<old-head>` vs
  `<new-base>..<new-head>`; if every patch-id matches AND `base` has no
  semantic/ABI change touching the reviewed interfaces, carry forward the prior
  `READY` Verdict (still re-run tests on the rebased tree). Any changed patch-id
  or affected interface invalidates inheritance and triggers `re-review`.
- Before applying review fixes (including external checklists), check active
  `frozen` `DR-*`; on conflict or `NEEDS_USER_DECISION` (including
  `[PREMISE_BROKEN]` on `USER_ADJUDICATED` constraints), stop, escalate to the
  owner, and record any confirmed `DR-*` supersession before editing.
