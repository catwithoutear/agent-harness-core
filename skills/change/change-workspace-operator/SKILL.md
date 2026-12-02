---
name: change-workspace-operator
description: Use when creating, locating, validating, or updating regulated .changes workspaces, terminology.md, task docs, reviews, timelines, or change indexes.
---

# Change Workspace Operator

Use `harness-change-doc` for regulated writes and discovery, and
`harness-change-validate` for policy checks, inventory, cleanup hints, and
memory checks. Prefer these tools over hand-created files so front matter, tags,
and index links stay consistent.

Resolve `--state-root <state-root>` (legacy alias `--repo-root <repo>`) for the
canonical `.changes` owner (`state_root`) before regulated writes; use
`--code-root <code-root>` when the implementation checkout (`code_root`)
differs. Regulated writes reject symlinks and linked worktrees as state root.
For linked worktrees, run
`harness-change-doc --state-root <state-root> --code-root <code-root> resolve --change <change> --json`
or record why the active change is unresolved; never pick a change solely from
dirty git status or `--all-active`.

## Write Authority

Tool availability and non-trivial scope do not authorize artifact writes. Keep
read-only investigation evidence in the response unless a deliverable or task
record authorizes writing.

## Commands

| Need | Command |
|---|---|
| Read policy | `harness-change-doc --state-root <state-root> policy --json` |
| Create structured workspace | `harness-change-doc --state-root <state-root> --code-root <code-root> init <change-id> --description "..." --json` |
| Resolve roots | `harness-change-doc --state-root <state-root> --code-root <code-root> resolve --change <change> --json` |
| Index / list / locate / read | `harness-change-doc --state-root <state-root> index\|list\|locate\|read <change-id> [--artifact <artifact>] [--json]` |
| Execution map | `harness-change-doc --state-root <state-root> execution-map <change> --json` |
| Assign slice | `harness-change-doc --state-root <state-root> assign-slice <change> --slice <slice> --status planned` |
| Add regulated artifact | `harness-change-doc --state-root <state-root> add-terminology\|add-implementation-design\|add-review\|add-decision\|add-timeline\|add-task-slice <change-id> ...` |
| Declare change relation | `harness-change-doc --state-root <state-root> relation <change-id> --target <change-id> --type depends-on --reason "..."` |
| Legacy migration | `harness-change-doc --state-root <state-root> migrate <change-id> --dry-run\|--apply` |
| Validate change / worktrees | `harness-change-validate --state-root <state-root> --change <change> --worktrees` / `--change <change-id> [--status --json]` |
| Inventory / cleanup / strict / memory | `harness-change-validate --state-root <state-root> --change <change-id> --inventory --json \| --suggest-cleanup --json \| --strict-layout` / `--memory --json` |

Use `--all-active` only for repository audits; resolve the active change before
injecting validator output into a prompt.

## Detailed Procedures

Load `references/workspace-details.md` when working with:

- **Legacy migration**: `--dry-run` / `--apply` archive-first rules;
- **Example flows**: scope packets (`confirmed, disputed, and unverifiable`
  claims and `scoping confidence`), solution design -> pack -> task order
  (and return to solution design when a decision changes), and `add-review` /
  `add-timeline` hygiene;
- **Execution map contract**: V1 shared-state scheduling (`Worktree` local
  coordinate, `Last Evidence` change-relative pointers, `parallel` vs `stacked`
  rules with `stacked-branch-workflow`; never `branch-local-state`).

## Review And Timeline Discipline

Read `README.md` first for current phase, authoritative review round, open
blockers, and superseded events. Keep `reviews/` and `timeline/` as
low-frequency evidence nodes for decision-changing events, not command logs.
Top-level `review-log.md` and `timeline.md` are legacy migration input only.

## Reading Output

`ERROR` fails validation; `WARN` requires a human or coordinator decision before
freeze; `NEXT_ACTION: ready` means no blocking issue for that mode; `GUIDE` and
cleanup suggestions are routing candidates—read files before moving or deleting.

## Regulated Writes

Use `harness-change-doc` to create `terminology.md`, `implementation-design/`,
`reviews/*.md`, `decisions/*.md`, `timeline/*.md`, and `tasks/*.md`; hand edits
afterward must keep front matter and README indexes synchronized.

## Common Mistakes

- Hand-creating review/timeline/task files without updating README indexes.
- Treating top-level `review-log.md` / `timeline.md` or `--all-active` as
  current active-change authority.
- Ignoring `terminology.md` or leaving warnings unresolved at freeze.
