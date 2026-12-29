---
name: harness-review
description: Use when dispatching or running code, diff, design, plan, or re-review passes, or tracking review finding dispositions across revisions.
---

# Harness Review

Coordinate read-only adversarial reviews and finding closure without parent
narrative anchoring or manual JSON receipts.

## Pull-Dispatch & Input Stripping

When dispatching `reviewer` (for code, design, plan, or `re-review`):

- Pass **pointers first**: bare `base..HEAD` range, target file/doc paths,
  baseline branch (`origin/<default>`), and review mode (`code | design |
  re-review`). Raw inline text is allowed only for uncommitted in-chat drafts.
- Include only traceable `USER_ADJUDICATED` constraints (direct user quotes,
  issue text, or active `frozen` `DR-*` paths—never `superseded` `DR-*`).
- Strip parent-agent reasoning, self-defense, prior-baseline anchors, and
  "already simplified / fixed / do not overturn" claims.
- Do not fabricate JSON read receipts or require a coverage-verifier subagent.

## Inline Execution (No Subagent)

When reviewing inline in the primary session, load `.agents/roles/reviewer.md`
(fallback `~/.agents/roles/reviewer.md`) and follow it directly. If neither
file is installed (`--content skills`-only projection), run a read-only
adversarial source check and emit the 4-line header (`Verdict`,
`Target & Baseline`, `Checks & Probes`, `Unverified Scope`) with 4-state
verdict (`READY | READY_WITH_NOTES | NOT_READY | NEEDS_USER_DECISION`).

## Finding Lifecycle

Classify established findings as `defect`, `project-style`, or `false` (disproved
by source evidence). Track four independent states—never collapse them into
"done":

| State | Evidence Required |
|---|---|
| `replied` | Response posted in the original review thread/note. |
| `modified` | Named commit or diff contains the intended change. |
| `verified` | Declared check actually ran against the updated revision. |
| `reviewer_resolved` | Authorized reviewer or owner confirmed closure. |

- Carry unresolved findings across `amend` and `rebase`; a summary comment does
  not replace inline thread replies.
- For pattern-level fixes, sweep the complete task diff for sibling occurrences
  before requesting `re-review`.
- Before applying review fixes (including external checklists), check active
  `frozen` `DR-*`; on conflict or `NEEDS_USER_DECISION` (including
  `[PREMISE_BROKEN]` on `USER_ADJUDICATED` constraints), stop autonomous
  convergence, escalate to the owner, and record any confirmed `DR-*`
  supersession before editing.
